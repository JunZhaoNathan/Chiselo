# Chiselo 0.1.28

Build 28 focuses on preserving source files, editing context, and searchable PDF delivery.

## Changes

- Native tests now use Swift Testing on Swift 6+ Command Line Tools and Xcode. All 16 existing cases retain their coverage, including actual WebKit rule compilation and save/restore failure paths.
- Public uploads require valid app/DMG signatures, a stapled notarization ticket, and Gatekeeper acceptance. Packaging reports missing notarization configuration before building.
- When the installed build is newer than the online release, update checks show both versions and explain that no installable update is available.
- Retain Sparkle application updates through `检查更新…`. Development bundles without complete update configuration no longer start the updater. Packaging and publishing validate the signed archive and matching version metadata before upload; version/build remain 0.1.28 / 28.
- Geometry edits preserve the original flow slot and box sizing, including for flow elements in Free mode. Existing stylesheet transforms, transform origins, scaled parents, and fractional dimensions are retained during movement and scaling.
- Text and style edits stabilize Flex/Grid item frames. Inline text retains native wrapping; its containing paragraph is protected when possible, and geometry controls guide users to select that container. Excess text is reported in preflight.
- Routine typing, style changes, and gestures keep the canvas size and origin stable. Explicit structural changes and responsive preview changes can still refresh the canvas.
- Saving an HTML-only edit leaves linked CSS files untouched. CSS rule edits replace the matching rule body in the original source; unrelated comments, formatting, and unknown at-rules remain intact. Inline styles after linked stylesheet mirrors no longer receive the wrong CSS.
- CSS source mapping distinguishes duplicate selectors by their grouping context and sibling order. Inspector edits fall back to inline style when a rule cannot be safely mapped. Saved stylesheet edits survive later exports and undo snapshots.
- Local stylesheet mirrors resolve image, font, and import URLs against the stylesheet directory. Saved CSS retains its original relative URLs.
- Text decoding recognizes Unicode BOMs and declared legacy HTML encodings before fallback decoding. UTF-8 saves update legacy charset declarations.
- Charset normalization preserves metadata descriptions, comments, scripts, templates, and text examples containing `charset=`.
- Changed external CSS files update a leading legacy `@charset` declaration together with their UTF-8 bytes; repeated saves leave already normalized CSS alone.
- First-edit backup information uses the existing status/banner instead of interrupting a drag with a modal alert.
- HTML and deck tabs retain undo/redo history. HTML tabs retain the object comparison baseline, pending stylesheet edits, and captured visual comparison. Closing or quitting with edited HTML uses the same save-review policy, including background tabs.
- Long-page screenshot review captures contiguous segments. Oversized pages decline pixel review explicitly, and retained snapshot images are downsampled to bound memory.
- PDF export uses WebKit's native PDF output and preserves text and links; pages are merged without converting them to PNG. Editable PPTX retains its existing behavior.
- PDF export hides viewport and nested scrollbars and captures the actual page bounds after resizing, preserving bottom-edge content on pages shifted by collapsed margins.
- Editing and export share the static HTML sanitizer, including embedded objects, SVG animation targets, obfuscated JavaScript URLs, and visible noscript fallback content.
- Local scratch material under `tmp/` is excluded from Git.

## Verification and release status

Published on 2026-10-15 for macOS arm64 as version 0.1.28 / build 28. The complete release preflight passed. The package is Developer ID signed, Apple-notarized, and stapled; the public Sparkle feed and both download checksums match the verified local artifacts. In-app update checks show 0.1.28 as the latest release.

See [the upgrade review](../dev/REVIEW_0.1.28.md) for verification coverage and limitations. The local release receipt and final validation logs are retained in `outputs/`.

The editor still serializes the changed HTML DOM. Editing a CSS rule may normalize that rule's declaration body; unrelated rules and untouched files are preserved. WebKit may rasterize individual CSS effects inside an otherwise searchable PDF. A maximum of 512 contiguous screenshot segments is supported; larger pages retain object-level review.

Frame protection can pin Grid tracks at the current preview width, so other widths need review. Explicit spacing, display, positioning, source/rule edits, and edits to a parent container can still affect document flow or descendants. This release does not insert placeholder clones or claim universal isolation for arbitrary HTML/CSS.
