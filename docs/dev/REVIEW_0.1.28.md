# 0.1.28 upgrade review

Reviewed on 2026-10-14 and 2026-10-15 against the local 0.1.27 source and both supplied audits. The 0.1.28 / build 28 arm64 package was notarized and published on 2026-10-15; the earlier review stages below retain their original validation context.

## Findings and disposition

| Finding | Verification and change |
| --- | --- |
| Untouched external CSS rewritten on HTML save | Confirmed. Track edited stylesheet keys, preserve source outside edited rule bodies, and retain pending CSS in undo/session snapshots. |
| Inline style indexes shift after removing mirrors | Confirmed. Both source and clone lists exclude mirror styles; only edited inline sheets are synchronized. |
| Bitmap-only PDF | Confirmed. Native WebKit PDF pages are merged with PDFKit. Searchable text, links, dimensions, and page order have dedicated regression coverage. The audit's Retina media-box doubling claim did not match this checkout: its old writer already used logical page dimensions. |
| Legacy text misread as UTF-16 | Confirmed. Unicode BOM detection, declared encoding handling, GB18030/Windows-1252 fallback, and UTF-8 declaration normalization are centralized in TextFileEncoding.swift. |
| Nested stylesheet resource paths resolve from HTML | Confirmed. Mirror URL rebasing records the original references for source writeback. |
| First drag interrupted by modal backup alert | Confirmed. First-edit notification uses the existing nonmodal status and backup banner. |
| Gaps in long-page visual review | Confirmed. Contiguous segments replace six-position sampling; memory and segment count are bounded. |
| Tab switching clears history and review baseline | Confirmed. Session state carries undo/redo, the object baseline, and pending CSS. Native visual pairs are retained per tab. Snapshot failures abort switching. |
| Background close/save differs from normal save | Confirmed for review policy. Snapshot CSS was written before being cleared, so clearing alone did not lose successfully saved CSS. Background save now uses captured diagnostics and the same review decision. |
| Static-safety filtering and document.write | Confirmed. The exporter shares runtime-safety.js and imports a sanitized document; nested frames stay sandboxed, embeds and SVG animation mutation are inert, and noscript uses a reversible runtime wrapper. |
| Scratch files and deleted documentation media | tmp/ is ignored without deleting personal material. Both documentation screenshots now match their tracked HEAD objects; the temporary unverified inspector image was replaced with the exact tracked bytes. |

## Second review

| Finding | Verification and change |
| --- | --- |
| Duplicate CSS selectors can block saving | Confirmed for a top-level selector also present inside a group. Multiple matching top-level rules already used inline fallback. Source mapping now compares normalized sibling sequences within each group and pairs occurrences in that context; unknown at-rules cannot shift the target. The scanner also handles sibling blocks, quotes, comments, and bracket/parenthesis nesting. |
| Unmappable CSS rule offered for writeback | Confirmed. The inspector checks mapping availability before changing CSSOM; unavailable source, nested declaration bodies, or structural mismatches use inline style. The dedicated rule editor only offers safely mapped rules. Unexpected post-edit structural changes still fail explicitly rather than silently dropping edits. |
| CSS URL restoration modifies strings or URL prefixes | Confirmed by inspection. Restoration now targets exact `url()` operands and leaves ordinary strings and longer URLs alone. |
| Save followed by later HTML edits or undo restores stale CSS | Confirmed. Session mirrors and inline style exports now read live CSSOM changes through the source-preserving writer even after dirty flags are cleared. Regression covers linked and inline CSS, undo across a save, and retained tab history. |
| Invalid retained history suppresses the visual baseline | Confirmed for malformed or missing baseline state. Loading captures a fresh baseline when valid retained data is unavailable. |
| Charset examples inside metadata are rewritten | Confirmed. A tag/attribute scanner scopes updates and decoding hints to actual charset, Content-Type, or initial XML declarations. Comments, raw-text elements, templates, quoted attributes, and descriptions are excluded. Missing declarations are inserted based on parsed metadata, not a whole-document substring search. |
| External CSS retains a legacy charset after UTF-8 save | Confirmed. Leading CSS `@charset` declarations now inform legacy decoding and are updated when changed CSS is written as UTF-8. Unchanged files stay untouched, and comparisons accept the normalized saved declaration so repeated saves do not rewrite the same file. |
| Scrollbar artifacts in PDF | Viewport overflow was already hidden, so the audit did not establish that specific failure. Explicit scrollbar hiding now also covers nested scrolling elements. A colored-scrollbar fixture checks rendered PDF pixels. |
| Native PDF clips pages shifted from the origin | Found during pixel verification. Collapsed child margins can offset the page while the previous crop began at `(0, 0)`. PDF export now measures the page after resizing and uses its actual bounds. The regression checks bottom-edge text, a full-height edge stripe, searchable text, and links. Background printing/color preservation is explicitly configured. |

The supplied audit's claims of complete security, total vector fidelity, and production readiness exceed the available evidence. At this review stage the full release gate remained pending; later release verification does not remove the limitations below.

## Flow editing follow-up (same 0.1.28 / build 28)

The supplied flow-layout audit mixed existing protection with actual defects. Transform resizing already preserved flow size, border width was already in the frame-lock keys, and canvas dimensions were cached. Six new regression scenarios nevertheless reproduced concrete failures: content-box drag shrank a 286px box to 240px; Flex border changes grew a protected frame; auto Grid tracks redistributed; inline text became inline-block; stylesheet transforms were lost; and Free mode removed a flow item and moved its sibling into the gap.

Changes preserve the box model during transforms, keep the existing transform and origin, compensate in parent coordinates, and use fractional dimensions for scaling. Flow items keep their slot in both layout modes. Text frame protection uses untransformed layout dimensions, fixes Flex constraints, and pins used Grid tracks. Inline text stays native, including the runtime contenteditable styles; geometry controls now direct users to the paragraph container. Overflow remains visible in diagnostics. Ordinary mutations update overlays without rewriting the stage; active text-edit mutations no longer invalidate the canvas. Explicit structural operations and responsive previews still refresh it.

Eight dedicated WKWebView scenarios pass, including native inline focus/input/blur, negative movement under a scaled parent, clean export/reopen, overflow detection, and undo. Existing isolation checks also pass on the sample page, operations dashboard, editorial brief, and delivery form. Stylesheet writeback, rule editor, linked-CSS save/history, shell stability, and table geometry-lock regressions pass. High-zoom canvas interaction checks validate cross-frame pointer release and stable neighbor geometry. Application compilation passes with the updated inspector.

No placeholder clones are inserted. Selection alone does not lock source dimensions. Pinning Grid tracks trades responsive flexibility for current-width stability; deliberate margin/display/position/source edits and changes to a parent can still affect its layout. The result is targeted protection with measured coverage, not a universal guarantee for arbitrary CSS.

## Sparkle update follow-up

Version/build remain `0.1.28` / `28`. The application still starts Sparkle for configured release bundles and retains the update menu. A development `.app` without release version, feed, or public-key metadata no longer starts the updater. Release configuration requires an HTTPS feed and a valid Ed25519 public key.

Packaging and publishing now perform local signature and metadata validation before an upload is possible. The verifier checks the single generated item/enclosure, their matching versions, the Sparkle XML namespace, URL, size, and archive signature. Online checks compare the already validated appcast bytes and both DMG hashes, avoiding raw XML URL comparisons that fail on escaped query parameters.

`swift build`, shell syntax checks, and offline update regressions pass. Tests use ephemeral keys and temporary fixtures, exercise altered metadata and same-length archive tampering, and prove the publisher stops before an upload. At this prepublication stage, the existing 0.1.27 package passed both local and read-only online verification: feed bytes and versioned/latest DMG hashes matched. These checks do not establish installation/relaunch acceptance for a new 0.1.28 package. The feed then advertised 0.1.27; subsequent publication is recorded below.

## Architecture and limits

CSS source writeback and text encoding now have dedicated modules. The CSS module uses conservative source spans plus WebKit header normalization; it is not a complete CSS AST. Changed declaration bodies may be normalized. Unsupported nested rule edits use inline style; escaped CSS resource references are not fully rebased. HTML DOM serialization and individual rasterized PDF effects remain possible. The large editor and SwiftUI files remain; broad refactoring is deferred.

## Validation

Passed in the second review on 2026-10-15:

- `swift build`; JavaScript syntax checks; `git diff --check`.
- `document-fidelity-test`: BOM/legacy decoding, real declaration normalization, metadata/text exclusions, idempotence, CSS charset migration through persistence, repeated-save checks, and CSS URL rebasing.
- `direct-html-local-stylesheet-save-test` (including `css-source-writeback-test.js` in WKWebView): duplicate/grouped selectors, normalized selectors, unknown rules, URL operands, safe fallback, source preservation, transactional file save, post-save exports, undo/redo, and retained tab state.
- Existing stylesheet writeback, rule editor, source cleanliness, source sync, HTML runtime safety, HTML visual snapshot, and save transaction rollback regressions.
- `export-vector-pdf-test`: two ordered 640×360 pages, searchable English/Chinese and bottom-edge text, clickable link, static fallback text, script inactivity, no colored scrollbar pixels, and a complete edge stripe. The generated PDF preview was also visually inspected.
- `export-runtime-safety-test`: safe bitmap export still passes after shared render-style changes.

The earlier preflight stopped at `swift test` with `no such module 'XCTest'` on Command Line Tools. The release follow-up resolves that tooling issue as described below; it does not waive native tests.

## Release preparation (2026-10-15)

All six native suites (16 tests) now use Swift Testing with Swift 6+ tooling, retaining the existing assertions, actual WebKit content-rule compilation, and save/restore failure injection. The application retains Swift 5 language mode and its macOS 13 minimum. Complete `scripts/release-preflight.sh` now passes locally, including all native tests, real HTML interactions, visual QA, searchable PDF, and editable PPTX. Its log is written to `outputs/preflight-0.1.28-final.log`.

The Developer ID release bundle launches with its packaged editor resources and connects to the real Sparkle feed. A live check exposed misleading upstream wording when local build 28 is newer than online build 27. A narrow standard-user-driver override now presents the two versions and states that no installable update is available; Sparkle continues to handle progress, acknowledgement, download, and installation.

Packaging checks notarization configuration before building. Public uploads now require valid app/DMG signatures, a stapled ticket, and Gatekeeper acceptance. Offline regressions verify that unsigned artifacts cannot reach the upload command. Notarization and publication are authorized for this release and are verified separately from test success.

## Publication and cleanup (2026-10-15)

Apple accepted submission `6b69aaf6-36eb-4660-b8aa-994b60bbce1c`. The final DMG ticket was stapled and validated; the app and DMG passed Gatekeeper assessment. R2 publication completed with exact appcast-byte and download-checksum verification. The final application showed the corrected newer-local-build message before publication, then correctly reported 0.1.28 as the latest release afterward. A complete 0.1.27 installation/relaunch upgrade was not exercised.

The working tree now keeps only the current release notes and current signed release artifacts. Build caches, test exports, obsolete installers, and Chiselo test/runtime caches were removed. Source files, tests, personal scratch materials, Git history, the changelog, and final release logs remain. Release evidence is recorded in `outputs/RELEASE_RECEIPT_0.1.28.md`; the cleanup inventory is in `outputs/CLEANUP_2026-10-15.json`.
