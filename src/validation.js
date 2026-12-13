import { log } from './format.js';

/**
 * Walk the block tree and collect any blocks where isValid === false, plus any
 * block a deprecation silently migrated.
 *
 * When a block fails validation, the parser tries the block type's
 * deprecations; if one accepts the markup, the block is migrated and reported
 * as isValid: true with no issues, yet its attributes have changed and it will
 * save different markup. The editor then shows the block as broken on the next
 * load. Example: core/paragraph with aria-hidden="true" is taken by an old
 * paragraph deprecation that drops fontFamily and keeps the whole <p> as the
 * block's text, so the first save writes a <p> nested inside another <p>.
 * Re-running validateBlock() on the parsed block compares what it will save
 * against the original markup, which catches this.
 */
export async function checkBlockValidation(page, verbose = false) {
  const start = Date.now();
  if (verbose) log('    → Checking block validation...', 'gray');
  try {
    const errors = await page.evaluate(() => {
      const formatIssues = issues => (issues ?? []).map(issue => {
        try {
          return (issue.args ?? [])
            .map(a => (typeof a === 'string' ? a : JSON.stringify(a)))
            .join(' ');
        } catch { return 'unknown issue'; }
      });
      const validateBlock = window.wp.blocks.validateBlock;
      const migratedIssues = block => {
        // core/html holds raw markup by design; re-running its save() on parsed
        // block-level HTML (divs, lists, svg) always reports a false mismatch.
        if (!validateBlock || block.isValid !== true || block.name === 'core/missing' || block.name === 'core/html') return null;
        const [isValid, issues] = validateBlock(block);
        return isValid ? null : issues;
      };
      const walk = blocks => blocks.flatMap(block => {
        const migrated = migratedIssues(block);
        return [
          ...(block.isValid === false
            ? [{
                blockId:          block.clientId,
                blockName:        block.name,
                error:            'Block validation failed',
                validationIssues: formatIssues(block.validationIssues),
              }]
            : []),
          ...(migrated
            ? [{
                blockId:          block.clientId,
                blockName:        block.name,
                error:            'Block was migrated by a deprecation and will save different markup',
                validationIssues: formatIssues(migrated),
              }]
            : []),
          ...walk(block.innerBlocks ?? []),
        ];
      });
      return walk(window.wp.data.select('core/block-editor').getBlocks());
    });
    if (verbose) log(`    → Block validation complete (${Date.now() - start}ms)`, 'gray');
    return errors;
  } catch (error) {
    log(`Block validation check error: ${error.message}`, 'yellow');
    return [];
  }
}

/**
 * Strip the `ref` key WordPress injects into wp:navigation block comments when
 * a pattern is first loaded in the editor. All FSE themes ship navigation
 * patterns without a ref; WordPress assigns one automatically and it must not
 * be treated as a content mismatch.
 */
const stripNavRef = str =>
  str.replace(/(<!-- wp:navigation \{)"ref":\d+,\s*/g, '$1');

/**
 * Sort CSS property declarations within every style="..." attribute
 * alphabetically so WordPress's CSS property reordering does not produce
 * false content_mismatch failures.
 */
const normalizeCssProps = str =>
  str.replace(/style="([^"]+)"/g, (_, props) => {
    const sorted = props.split(';').map(p => p.trim()).filter(Boolean).sort().join(';');
    return `style="${sorted}"`;
  });

/**
 * Deep-sort JSON object keys alphabetically so WordPress's block-attribute
 * serialization order (which varies by block type) does not produce false
 * content_mismatch failures.
 */
const deepSortKeys = obj => {
  if (Array.isArray(obj)) return obj.map(deepSortKeys);
  if (obj !== null && typeof obj === 'object') {
    return Object.fromEntries(Object.keys(obj).sort().map(k => [k, deepSortKeys(obj[k])]));
  }
  return obj;
};

const normalizeBlockAttrJson = str => {
  const BLOCK_COMMENT = /<!-- wp:[^\s]+ ({[\s\S]*?}) (?:\/-->|-->)/g;
  return str.replace(BLOCK_COMMENT, (match, json) => {
    try {
      const sorted = JSON.stringify(deepSortKeys(JSON.parse(json)));
      return match.replace(json, sorted);
    } catch {
      return match;
    }
  });
};

/**
 * Collapse whitespace (including newlines) between adjacent tags/comments to
 * nothing. Custom blocks that render their wrapper markup via JSX (e.g.
 * `<div><div className="inner">...`) serialize with zero whitespace between
 * elements, while hand-authored pattern PHP conventionally puts each nested
 * element on its own line for readability. That's insignificant whitespace —
 * browsers treat it identically — so it must not produce a content_mismatch.
 */
const collapseInterTagWhitespace = str => str.replace(/>\s+</g, '><');

/** Apply all WordPress serializer normalizations to both sides before diffing. */
const normalizeForComparison = str =>
  collapseInterTagWhitespace(normalizeBlockAttrJson(normalizeCssProps(stripNavRef(str))));

/**
 * Matches a nested pattern reference: `<!-- wp:pattern {"slug":"theme/x"} /-->`.
 * A reference is a link to another pattern, not content of this one: the
 * referenced pattern is validated by its own run, so here we only check that
 * the slug resolves and validate whatever markup the pattern adds itself.
 */
const PATTERN_REF = /<!-- wp:pattern (\{[\s\S]*?\}) \/-->/g;

/**
 * Split block content into the slugs it references and its own markup with
 * those references removed. `ownContent` is '' for a pattern that only
 * composes other patterns. A reference with unparseable JSON is left in
 * place, so the editor flags it like any other invalid block.
 */
export function splitPatternRefs(content) {
  const slugs = [];
  const ownContent = content.replace(PATTERN_REF, (match, json) => {
    try {
      const { slug } = JSON.parse(json);
      if (typeof slug !== 'string') return match;
      slugs.push(slug);
      return '';
    } catch {
      return match;
    }
  }).trim();
  return { slugs, ownContent };
}

/**
 * Check every referenced slug is a registered pattern on the site. An
 * unregistered slug (a typo, or a pattern missing from the synced theme)
 * renders nothing on the page, so it is an error, not a warning.
 */
export async function checkPatternRefs(page, slugs, verbose = false) {
  if (slugs.length === 0) return [];
  if (verbose) log('    → Checking nested pattern references...', 'gray');
  try {
    const registered = await page.evaluate(async () => {
      const patterns = await window.wp.apiFetch({ path: '/wp/v2/block-patterns/patterns' });
      return patterns.map(p => p.name);
    });
    return [...new Set(slugs)]
      .filter(slug => !registered.includes(slug))
      .map(slug => ({
        type:    'pattern_ref_missing',
        message: `Referenced pattern "${slug}" is not registered on the site`,
      }));
  } catch (error) {
    return [{
      type:    'pattern_ref_error',
      message: `Could not check nested pattern references: ${error.message}`,
    }];
  }
}

/**
 * Compare the editor's serialized output against the original source.
 * Whitespace-normalizes both sides before diffing to avoid false positives
 * from indentation changes, then surfaces up to 5 added/removed lines.
 */
export async function compareContent(page, originalContent, verbose = false) {
  const result = { matches: true, errors: [], warnings: [], savedContent: null };
  const start  = Date.now();

  try {
    if (verbose) log('    → Comparing content...', 'gray');
    const savedContent = await page.evaluate(() =>
      window.wp.data.select('core/editor').getEditedPostContent()
    );
    result.savedContent = savedContent;

    const normalize = str => str.replace(/\s+/g, ' ').trim();
    if (normalize(normalizeForComparison(savedContent)) === normalize(normalizeForComparison(originalContent))) {
      if (verbose) log(`    → Content matches (${Date.now() - start}ms)`, 'gray');
      return result;
    }

    result.matches = false;

    const origLines  = normalizeForComparison(originalContent).split('\n').map(l => l.trim()).filter(Boolean);
    const savedLines = normalizeForComparison(savedContent).split('\n').map(l => l.trim()).filter(Boolean);

    const removed = origLines.filter(l => !savedLines.includes(l)).slice(0, 5);
    const added   = savedLines.filter(l => !origLines.includes(l)).slice(0, 5);

    if (removed.length > 0) {
      result.errors.push({
        type: 'content_mismatch',
        message: `Content removed by editor:\n    ${removed.join('\n    ')}`,
      });
    }
    if (added.length > 0) {
      result.warnings.push({
        type: 'content_injected',
        message: `Content injected by editor:\n    ${added.join('\n    ')}`,
      });
    }
    if (verbose) log(`    → Content comparison complete (${Date.now() - start}ms)`, 'gray');
  } catch (error) {
    result.errors.push({ type: 'comparison_error', message: error.message });
  }

  return result;
}
