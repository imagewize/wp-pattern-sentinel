# Changelog

## [1.2.3] - 2026-12-13

### Fixed
- **`core/html` blocks no longer fail as "migrated by a deprecation"** (#30, part of #28). On WordPress 7.1 the block's `content` attribute has no `source`, so re-running `validateBlock()` compared an empty save with the original markup and every `wp:html` block failed, including JSON-LD scripts and inline SVG icons. These blocks hold raw markup by design, so the migration check now skips them. Other blocks are still checked. The 7.1 `textAlign` and button `width` migrations from #28 are not changed here.

## [1.2.2] - 2026-10-25

### Fixed
- **PHP in block comment attributes no longer causes false validation failures** (#26). Sentinel resolved only `esc_html_e`, `esc_html__`, `esc_attr_e`, `esc_attr__` and `esc_url`, and removed every other `<?php ... ?>` block. Inside a block comment's JSON that deleted the attribute, so the block fell back to its defaults and failed with errors like `Expected text '0', saw '3 steps'`, although the pattern renders correctly. It now also resolves `echo esc_attr( __( 'Text', 'domain' ) )`, the same with `esc_html`, and `echo esc_attr( trim( wp_json_encode( __( 'Text', 'domain' ) ), '"' ) )`, which is JSON-escaped.
- A warning is logged when other PHP is removed from inside a block comment, so a resulting failure can be traced to it.
- Unit tests for the new forms in `test/extract.test.js`.

## [1.2.1] - 2026-10-05

### Fixed
- **`--user` and `--pass` now work together with `--trellis`.** Sentinel always logged in to a Trellis site as `admin`, the user Trellis provisions, and ignored `--user`. A local site whose database was pulled from production often has no `admin` user, so login failed with "The username admin is not registered on this site". The username and password from `--user` and `--pass` now override the Trellis values. Without them nothing changes. An empty value, such as `--pass="$WP_PASS"` with the variable unset, keeps the vault value.
- Unit tests for the override in `test/credentials.test.js`.

## [1.2.0] - 2026-10-05

### Added
- **`.html` files are validated as raw block markup.** Folder scans now pick up `.html` alongside `.php`. An `.html` file holds serialized blocks as stored in `post_content`, with no PHP header. Sentinel strips only a leading header of plain HTML comments (`<!-- SUGGESTED TITLE: … -->`) and Blade comments (`{{-- … --}}`), then inserts the rest. This covers blocks that never appear in a registered pattern, such as a theme's post-content CTA. Before this, those had to be wrapped in a fake pattern header to be tested. It also covers post and page drafts written as block markup. A file whose content after the header doesn't start with a block comment fails with `extraction_error`.
- **Folder scans skip `node_modules`, `vendor` and dot-folders** (`.git`, `.cache`). With `.html` now collected, a scan of a theme root would otherwise pick up dependency demo pages and stray PHP files. A skipped folder passed explicitly on the command line is still scanned.
- Unit tests for block extraction and folder scanning, run with `npm test` (Node's built-in test runner, no new dependencies).
- README: a new "What it validates" section on choosing `.php` or `.html`, the rules for `.html` files, and why a fixture for a block with a locked template fails after the template changes.

## [1.1.5] - 2026-09-22

### Fixed
- **Blocks silently migrated by a deprecation now fail validation** — when a block's markup fails validation, Gutenberg retries it against the block type's deprecations. If one accepts it, the block is migrated and reported as `isValid: true` with no issues, so Sentinel passed it. But its attributes have changed, it saves different markup, and the editor shows it as invalid the next time the page loads. Found with `core/paragraph` blocks carrying `aria-hidden="true"`: an old paragraph deprecation dropped `fontFamily` and kept the whole `<p>` as the block's text, so the first save wrote a `<p>` nested inside another `<p>`. `checkBlockValidation` now re-runs `wp.blocks.validateBlock()` on every block that reports as valid and fails the pattern with "Block was migrated by a deprecation and will save different markup".
- **`--cache` entries are tied to the Sentinel version** — a cached pass is only reused when it was recorded by the same Sentinel version, so a release that adds a check (like the one above) re-validates patterns that passed before it.

### Known limitation
- The content comparison reads `getEditedPostContent()`, which after `editPost({ content })` returns the inserted string as is, unless a block changes its own attributes on mount. So `content_mismatch` does not reliably catch serializer differences. Comparing a fresh serialization of the blocks instead reports harmless differences (HTML attribute order, default attributes such as a heading's `"level":2`) and needs more normalization first. The deprecation check above covers the case that broke real pages.

## [1.1.4] - 2026-09-18

### Fixed
- **Every pattern no longer takes a fixed ~60s** ([#21](https://github.com/imagewize/wp-pattern-sentinel/issues/21)) — `page.waitForFunction(fn, arg, options)` takes its options third, but Sentinel passed `{ timeout }` second, where it was treated as the page-function argument and ignored. The "wait for save to start" check then always ran to the 60s page default, because `savePost()` had already finished by the time it began. The save step now takes ~0.5s instead of ~60s. On a 25-pattern block theme at `--concurrency=4`, the run time dropped from several minutes to ~16s.
- **Editor-load failures under concurrency are detected immediately and retried** ([#21](https://github.com/imagewize/wp-pattern-sentinel/issues/21)) — when all workers open `post-new.php` at once, ~150 script requests each can overflow a small PHP-FPM pool (Laravel Valet routes even static files through PHP), and dozens of editor scripts return 502. The editor then never boots, and Sentinel used to wait out the full timeout before reporting a `page_creation_error`. `createDraftPage` now fails as soon as any editor script returns a 5xx, and retries up to three times after a randomized backoff (3s, 8s, 15s, each plus up to 100% jitter), so workers don't collide again. The hard-coded 30s timeouts are gone as well; the page default (60s) remains as a backstop.
- **Infrastructure failures are reported separately** — the summary now shows how many failures were `page_creation_error` (the editor never loaded, so the pattern was not tested), with a hint to re-run or lower `--concurrency`. The exit code stays `1` for these, since the pattern was not validated.

### Changed
- **`--verbose` shows elapsed time per step** — each step (editor load, insert, save, block validation, content comparison, delete) reports how long it took, so slow steps can be pinned down.

## [1.1.3] - 2026-09-18

### Changed
- **Nested `wp:pattern` references are now treated as links, not content** — 1.1.2 expanded each `<!-- wp:pattern {"slug":"..."} /-->` into the referenced pattern's content before diffing, which re-validated every section inside every page that uses it. That was redundant, since each referenced pattern gets its own Sentinel run, and fragile: when the editor expands a reference it adds `metadata.{patternName,name,categories}` to the pattern's top-level block, which the source never has, so composed pages still failed with `content_mismatch`. Sentinel now removes the references from the markup it inserts into the editor and round-trips only the pattern's own blocks. Each referenced slug must be registered on the site; an unregistered one (a typo, or a pattern missing from the synced theme) fails with `pattern_ref_missing`. A pattern made up only of references skips the editor round-trip entirely.

## [1.1.2] - 2026-09-18

### Fixed
- **Nested `core/pattern` references no longer trigger false `content_mismatch`** ([#18](https://github.com/imagewize/wp-pattern-sentinel/issues/18)) — a pattern that composes other patterns via `<!-- wp:pattern {"slug":"..."} /-->` gets expanded by the editor into the referenced pattern's blocks, while the source still held the one-line placeholder, so everything after it was reported as "removed by editor". `compareContent` now fetches the registered patterns (`/wp/v2/block-patterns/patterns`) and recursively substitutes each reference with its content before normalizing and diffing. Unregistered slugs and self-references are left unexpanded, as the editor leaves them. `insertPatternIntoEditor` also waits (up to 10s, non-fatal) for the editor to finish expanding `core/pattern` blocks before saving.

## [1.1.1] - 2026-09-03

### Security
- **Bumped `js-yaml` to `^4.3.1`** — fixes [GHSA-5p4m-2wfm-xmqj](https://github.com/imagewize/wp-pattern-sentinel/security/dependabot/3), a high-severity quadratic CPU consumption (DoS) bug in `!!omap` resolution present in `js-yaml` 4.0.0–4.3.0. `js-yaml` is used to parse Trellis's `wordpress_sites.yml` during `--trellis` auto-discovery; a crafted YAML file could otherwise stall the process for seconds on a small input.

## [1.1.0] - 2026-07-28

### Added
- **`--verbose` flag** — Shows detailed step-by-step progress for each pattern validation, including: creating draft page, inserting pattern into editor, saving page, checking block validation, comparing content, and deleting draft page. Useful for debugging which step is taking time during long validation runs.

## [1.0.4] - 2026-07-19

### Fixed
- **Insignificant inter-tag whitespace no longer triggers false `content_mismatch`** — custom blocks that render wrapper markup via JSX (e.g. `<div><div className="inner">...`) serialize with zero whitespace between adjacent elements, while hand-authored pattern PHP conventionally puts nested elements on their own line for readability. Browsers treat that whitespace as insignificant, but `compareContent` was diffing it literally. `normalizeForComparison` now collapses whitespace between adjacent tags/comments (`.replace(/>\s+</g, '><')`) on both sides before comparing, alongside the existing CSS-property and JSON-key normalization.

## [1.0.3] - 2026-07-19

### Fixed
- **Patterns with a direct-access guard between the docblock and the closing PHP tag now extract correctly** — `extractBlockContent` previously stripped the opening `<?php` tag, the docblock, and the closing `?>` as three separate regex passes, each anchored to the start of the (progressively shortened) string. That only worked when the header was docblock-then-`?>` with nothing else in between. Plugins like Aludra require an `if ( ! defined( 'ABSPATH' ) ) { exit; }` guard in every pattern file (so Plugin Check doesn't flag `missing_direct_file_access_protection`), which sits between the docblock and `?>` — the old three-pass strip left that guard's code in place and failed the `startsWith('<!--')` check, reporting a false `extraction_error`. The header is now stripped in one pass — everything up to and including the *first* `?>` — which handles both the docblock-only shape (Elayne) and the docblock-plus-guard shape (Aludra) identically.

## [1.0.2] - 2026-05-17

### Added
- **MIT License** — `LICENSE` file added to the repository.

### Fixed
- **CSS property reordering no longer triggers false `content_mismatch`** — WordPress canonicalises the declaration order of CSS properties inside `style="..."` HTML attributes when a block is saved. `compareContent` now sorts all CSS property declarations within `style` attributes alphabetically on both sides before diffing, so patterns with a different-but-equivalent property order pass cleanly.
- **Block attribute JSON key reordering no longer triggers false `content_mismatch`** — WordPress serialises block-comment JSON attributes in a block-type-specific canonical order that differs from the authoring order. `compareContent` now deep-sorts all JSON object keys alphabetically in both the pattern source and the editor output before diffing, eliminating false positives caused by attribute key order alone.
- **`esc_html_e()` strings with `&` no longer trigger false `content_mismatch`** — `stripPhpForValidation` previously extracted raw PHP string literals without HTML-encoding, so `'Licensed & Insured'` became the literal ampersand `&` in the block content sent to the editor. WordPress saves the correct HTML-encoded form `&amp;`; the two sides therefore diffed. The extractor now mirrors what PHP's `esc_html` functions produce, encoding `&`, `<`, `>`, and `"` before the content is sent to the browser.

## [1.0.1] - 2026-05-17

### Fixed
- **Navigation block `ref` injection no longer triggers false `content_mismatch`** — WordPress automatically assigns a `ref` (nav menu post ID) to `wp:navigation` blocks when a pattern is first opened in the editor. All FSE themes (Ollie, Twenty Twenty-Five, Elayne) ship navigation patterns without a `ref`; it is expected editor behaviour, not a pattern defect. `compareContent` now strips `"ref":<id>` from `wp:navigation` block comments on both sides before diffing.

## [1.0.0] - 2026-05-17

### Fixed
- **`block_validation` errors now include Gutenberg's human-readable issue messages** — `checkBlockValidation` extracts `block.validationIssues` from the Gutenberg store and surfaces each issue's `args` string in the terminal output. Previously the log only showed `"Block validation failed"` with no indication of which attribute or class was wrong; now you see e.g. `"Expected attribute 'class' of value '…' but got '…'"` without needing to open the browser console.
- **`savedContent` written to log for failing patterns** — `writeLogFile` now includes the `savedContent` field (the editor's serialized output) for every pattern that did not pass. This lets you diff the log against the source file directly to identify what the editor changed:
  ```bash
  node -e "
    const log = JSON.parse(require('fs').readFileSync('sentinel-*.log.json'));
    const r = log.results.find(r => !r.passed);
    console.log(r.savedContent);
  " | diff - patterns/my-pattern.php
  ```

## [0.3.0] - 2026-05-16

### Added
- **`--cache` flag** — hash-based pass cache stored in `.sentinel-cache.json` in the working directory. On subsequent runs, patterns whose file content has not changed since they last passed are skipped entirely. The summary now shows a `Skipped (cached)` count alongside Passed/Failed. Cache entries are keyed by path relative to cwd and store a 12-character SHA-256 content hash so stale entries are never replayed after edits.
- **`--clear-cache` flag** — deletes `.sentinel-cache.json`. Can be combined with a pattern path to clear-then-validate in one command, or used standalone to reset without running a validation.
- **`--log` flag** — forces the `sentinel-<timestamp>.log.json` file to be written even when all patterns pass (previously it was written only on failure). Useful for building an audit trail of completed runs.
- **Skipped count in summary** — `printSummary` now accepts an optional `skipped` argument and displays `Skipped : N (cached)` when `--cache` is active and at least one pattern was skipped.

## [0.2.6] - 2026-05-16

### Added
- **Exponential backoff login retry** — on timeout, sentinel now waits 5s and retries; 15s on second timeout; 30s on third before giving up. Credential rejections (wrong password) are not retried — only network/timeout errors trigger the backoff loop.
- **Real-time per-pattern output** — each pattern result is printed to the terminal as soon as it finishes, rather than buffering all results until the full batch completes. Makes long concurrent runs much easier to follow.
- **Automatic failure log** — when any pattern fails, a `sentinel-<timestamp>.log.json` file is written to the current working directory and the path is printed after the summary. This preserves error/warning details for later inspection without needing to re-run.

## [0.2.5] - 2026-05-16

### Fixed
- **PHP expression stripping in block content** — inline PHP expressions (`<?php echo esc_url(...); ?>`, `<?php esc_html_e(...); ?>`, `<?php esc_attr_e(...); ?>`, etc.) inside block markup were passed as-is to the WordPress editor, which HTML-entity-encoded `<` and `>` to `<`/`>`, causing false-positive `content_mismatch` and `block_validation` errors. `extractBlockContent` now runs `stripPhpForValidation` on the block markup before it is handed to the editor — PHP expressions are replaced with their static equivalents (text values or `http://example.com` for URLs) before the round-trip.

### Added
- **Progress logging** — terminal now shows "Logging in to WordPress...", "Authenticated — sharing session across N worker(s)", and "  Validating: pattern.php" for each pattern as it starts, so long validation runs are no longer silent.

## [0.2.4] - 2026-05-16

### Fixed
- **Concurrent login → `reauth=1` loop** — WordPress returns `reauth=1` when multiple browser contexts hit `wp-admin` simultaneously, even with correct credentials. Root cause: concurrent login attempts (the previous `Promise.all` over N contexts) caused WordPress to reject all but one session. Fix: login once with a single context, then copy the authenticated session cookies to all remaining worker contexts (`context.addCookies()`). Workers now share one authenticated session and validate patterns in parallel without any extra login round-trips.

## [0.2.3] - 2026-05-16

### Fixed
- **Login rewrite** — adopted the proven strategy from the reference implementation:
  - Navigate to `wp-admin/post-new.php` first instead of `wp-login.php`; WordPress redirects to the login page with `redirect_to` preserving the editor URL (critical for multisite subsite context)
  - Wait for `#user_login` to be visible before filling the form
  - Use `Promise.all([waitForNavigation, click])` to start listening for navigation before clicking submit — prevents missing the redirect
  - Verify login by checking `url().includes('/wp-admin/')` rather than URL pattern matching
  - Increase navigation timeout to 60s
  - Read and surface `#login_error` message when login fails

## [0.2.2] - 2026-05-16

### Fixed
- Login `waitForURL` now uses `waitUntil: 'domcontentloaded'` with a 30s timeout. The default `'load'` waited for all wp-admin assets to finish loading before resolving, causing timeouts on slower local environments.

## [0.2.1] - 2026-05-16

### Fixed
- Login `waitForURL` now uses a regex (`/\/wp-admin\//`) instead of a glob. Playwright's `**` glob does not match a trailing empty segment, so `wp-admin/**` failed to match the `wp-admin/` redirect URL.

## [0.2.0] - 2026-05-16

### Added
- **Bedrock/WP subdir support** — `--trellis` now auto-detects the WordPress core URL by reading `WP_SITEURL` from the site's `.env` file. Bedrock installs put WP core at `/wp/`, so login and editor operations were targeting `/wp-admin/` instead of `/wp/wp-admin/`. This is now handled automatically.
- **`--wp-subdir` flag** — manual override for non-Trellis setups. Pass `--wp-subdir=wp` when your WP core lives at a subpath (e.g. `http://site.test/wp`). Equivalent to what Trellis auto-detects for Bedrock.

### Changed
- `adminUrl` is now a first-class concept, separate from the site `url`. All login and editor operations use `adminUrl`; the site `url` remains the public-facing URL.
- `login.js` and `editor.js` now accept `adminUrl` instead of `url` for wp-admin operations.

## [0.1.0] - 2026-05-16

### Added
- Initial release — browser-based WordPress block pattern validator via Playwright
- Roots Trellis integration (`--trellis`, `--site`, `--env`, `--subsite`)
- Credential sources: Trellis vault → CLI flags → env vars → `.env` file → interactive prompt
- Parallel validation with configurable concurrency
- JSON output mode
- `--keep-page` flag to retain draft pages after validation
