# Chiselo 0.1.29

Chiselo 0.1.29 (build 29) is for Apple Silicon Macs running macOS 13 or later.

- If an HTML runtime mode switch fails, you can keep working or retry with your unsaved edits intact.
- HTML pages can keep using shared stylesheets outside their document directory. Inspector changes to objects styled by those files are saved in the HTML as inline styles, leaving the shared files untouched.
- HTML editing preserves tab history and visual comparison state, and applies stricter validation to messages from the editor. Save rollback protects concurrent changes made during the transaction.
- PDF export preserves searchable text and links where WebKit can represent them. Editable PPTX export handles more text and image input without making every element editable.

Update from 0.1.28 or an earlier build with `检查更新…`, or install the signed DMG from the [latest GitHub release](https://github.com/JunZhaoNathan/Chiselo/releases/latest).
