# Usage Guide

## Open HTML

Use the Open button or drag a `.html`, `.htm`, or `.xhtml` file into the Chiselo window. You can also drag a file onto `Chiselo.app` in Finder.

Each document opens in a browser-style tab.

## Ordinary And Advanced Modes

Chiselo starts in `普通` mode. This is the intended light-Dreamweaver workflow: select the rendered object, then edit its content, appearance, or position. DOM structure, source controls, layer tools, dynamic runtime controls, and PPTX-specific options stay hidden.

Switch to `高级` when you need the object tree, HTML/CSS source writeback, layer ordering, trusted dynamic-page execution, background controls, editable HTML, or PPTX export. Switching modes does not modify the document.

## Responsive Preview

Use the four viewport buttons in the toolbar to choose the page's original width, desktop (`1440px`), tablet (`768px`), or phone (`390px`). These are real iframe viewport widths, so CSS media and container behavior can reflow. Preview changes do not enter undo history and are never written into HTML.

Check all three device sizes after changing a responsive page, especially around navigation, grids, tables, fixed elements, and long text.

## Static Safety And Dynamic Compatibility

HTML opens in `静态安全` mode by default. The page's scripts and forms cannot run, while its rendered static HTML, CSS, images, and fonts remain available for editing.

In `高级` mode, `动态兼容` can be enabled for a trusted file that needs JavaScript to construct its page. Chiselo asks for confirmation first. Do not enable it for unknown HTML: dynamic compatibility intentionally grants the page script and form capabilities inside its editing iframe.

## Select And Edit

- Click rendered HTML content to select an element.
- Double-click text-like elements to edit text in place.
- Use the left object structure only when nested objects are hard to click. Chiselo labels common HTML parts as page, title, image, table, card, module, and cell so you can work from the rendered document instead of reading underlying tags.
- Use Shift/Cmd-click for multi-select.
- Press arrow keys to nudge selected objects.
- Hold Shift with arrow keys for larger nudges.
- Use Command + mouse wheel to zoom.

## Layout Modes

`Free` mode writes absolute positioning for objects that are already outside document flow. Existing flow, Flex, and Grid items retain their original slot and use visual transforms when moved or resized, including in Free mode.

`Transform` mode moves and scales the selected object without rewriting its layout width, height, or box sizing. Existing stylesheet transforms and transform origins are retained.

Text, font, border, and padding edits protect the current block's outer dimensions. Direct Grid items also pin their parent's current track sizes; this preserves the current arrangement but should be reviewed at other responsive widths. Excess text is clipped and reported in preflight, and the inspector identifies protected frames. Undo restores the original layout and content together.

Inline text such as `span`, `strong`, and `a` keeps native line wrapping, including while typing. The surrounding paragraph is protected when possible. To move or resize these fragments, select the containing paragraph using **父级**; geometry controls are disabled on non-replaced inline fragments. Selection and entering text editing alone do not add permanent layout locks.

Typing and ordinary style/geometry edits retain the cached canvas dimensions and origin. Deliberate structural changes and responsive preview changes can refresh the canvas. Explicit margin, display, positioning, source/CSS rule, and parent layout edits still change document flow; the editor does not promise that every CSS operation leaves all other elements unchanged.

Chiselo shows detected page or canvas boundaries with center reference lines and ruler ticks. Dragging or resizing objects can snap to the detected page edges and center lines for more precise page-level adjustment.

For repeated HTML objects, use `子对象` or `同类` in the `精修` panel to select multiple objects, then use `同宽`, `同高`, `横等距`, or `纵等距` in `对齐` to make card, image, metric, and module groups consistent.

When an object is selected, the `几何` panel shows its distance to the current page/canvas edges and its center offset. Use `复制几何` to copy position, size, margins, and center offset for before/after review.

## Visual Style

Use the `样式` panel to adjust selected objects without editing CSS. Text objects expose font size, weight, line height, color swatches, exact color values, and left/center/right alignment.

Use `外观` for fill, border color, border width, corner radius, and shadow presets. These controls apply to direct HTML selections and to objects created by `转为可编辑版`.

When local text, typography, line-height, or padding changes would normally reflow the page, Chiselo preserves the selected object's current frame so sibling modules and later sections stay still. Content that no longer fits is reported as overflow for review instead of silently pushing unrelated objects.

When an image is selected, use `显示方式` to choose `裁切`, `完整`, or `拉伸`, then replace the image if needed. Chiselo writes these choices back into the exported HTML instead of keeping them as editor-only state.

## Safe Saving

When opening a real local HTML or Chiselo project file, Chiselo creates a one-time sibling backup named like `filename.chiselo-backup.html` or `filename.chiselo-backup.aislide`. If that backup already exists, Chiselo keeps it instead of replacing it.

When saving over an existing HTML or Chiselo project file, Chiselo first copies the previous version into a sibling `.chiselo-history/` folder with a timestamped filename. Use the `备份` toolbar button to reveal that folder from the current document.

For HTML linked to local CSS files, Chiselo stages the changed CSS files and HTML before committing any of them. If one commit fails, already-written files are restored automatically. Merely opening, previewing, or saving an untouched HTML document preserves the original HTML bytes exactly.

Closing a modified tab asks whether to save, cancel, or discard it. Quitting with modified documents offers Save All, Cancel, or Don't Save, including when the last window is closed.

Static-safe mode disables page scripts and forms and blocks remote HTTP/HTTPS page resources at the native WebKit layer. Use dynamic compatibility only for HTML you trust; enabling it permits the page's scripts, forms, and remote resources after confirmation.

Use the `恢复` toolbar button to open the version history browser. Select any snapshot to see its timestamp, filename, and file size, then restore that specific version. Chiselo asks for confirmation and saves the current file into `.chiselo-history/` before restoring.

## Images

Select an image and use the replace image action. Chiselo embeds the replacement as a data URL so exported HTML remains portable.

## Tables

Select a table, row, or cell to reveal row/column actions. Chiselo handles simple tables and includes extra protection for merged cells.

## Delivery Check

The left sidebar flags delivery risks such as broken resources, temporary editor markers, complex tables, SVG usage, text overflow, out-of-bounds elements, and obvious overlaps. When a risk points to a real HTML element, click it to select that element on the canvas.

Some HTML pages are script-rendered rather than plain static documents. Chiselo flags these as dynamic-content risks when it sees script-built content, embedded pages, canvas regions, external runtime files, or transparent layers that block selection. If the page is difficult to edit as separate objects, use `转为可编辑版` to turn the current rendering into a stable object version before final adjustment.

Use `导出` > `导出预检` before final delivery. The preflight panel scores HTML readiness, PDF fidelity, and PPTX editability, then lists the issues that should be fixed before export or reviewed after PPTX export.

Chiselo also shows an object-level visual diff against the file as it looked when opened. It tracks changed text, images, position, size, and key visual styles so you can review what actually changed before delivery. When changes are detected, `视觉变更复核` lets you step through the changed objects with `上一处` / `下一处` before exporting.

For PPTX, the preflight panel shows a `PPTX 可编辑对象` report. It estimates how many visible objects can remain as editable text, images, and simple shapes, and separates objects that need manual review or may have to stay as whole-object fallbacks. Click a non-zero count to jump to the first matching object before export, then use `上一处` / `下一处` in `逐项定位` to review matching objects one by one.

When PPTX risks are detected, `建议操作` offers direct next steps such as locating tables, SVG/vector objects, complex visual effects, and layered objects, converting difficult script-rendered content into an editable version, or exporting PDF when visual fidelity matters more than PowerPoint editability.

For PPTX, Chiselo also flags complex visual effects such as background images, radial or repeating gradients, filters, masks, clipping paths, blend modes, and 3D transforms. These effects can still look correct in HTML/PDF, but they need extra review when the goal is an editable PowerPoint file.

## Editable Version

`转为可编辑版` converts the current rendered HTML into a fixed-canvas Chiselo tab backed by a deterministic Layout IR. Text becomes editable text objects, images become replaceable image objects, and computed visual boxes become adjustable shapes. Embedded pages, canvas regions, and other content that cannot be safely decomposed are kept as whole-object fallbacks with clear editability notes.

After conversion, the left sidebar and export preflight show an editable-version quality summary with direct-editable object counts, fallback counts, and PPTX editability. Captured cards, sections, tables, and visual modules also keep module membership metadata so related objects can be reviewed together.

When you select an object that belongs to a captured module, use `选择模块` in the Inspector to select the whole module. The module can then be moved, nudged with arrow keys, aligned, snapped, duplicated, deleted, or locked as one unit while its internal text, image, and shape objects remain editable.

With the module selected, use `同宽`, `同高`, `横等距`, and `纵等距` to clean up internal card, metric, button, or image spacing without editing code.

## Export

- HTML: clean edited document with Chiselo temporary attributes removed.
- PDF: native WebKit PDF with selectable/searchable text and clickable links. Individual visual effects may still be rasterized by WebKit.
- PPTX: best-effort object-editable delivery file.

PPTX preflight highlights merged tables, SVG/vector graphics, object overlap, overflow, and missing resources because those areas most often need manual review in PowerPoint.

PDF is the fidelity fallback when a delivery format cannot represent a CSS effect as editable objects.

In 0.1.28, switching tabs preserves undo/redo and HTML comparison baselines. First-edit backup information appears without a modal dialog. Saving an HTML-only change leaves local CSS files untouched; editing a unique CSS rule updates that rule while preserving the rest of the stylesheet source.
