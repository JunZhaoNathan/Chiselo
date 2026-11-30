import Foundation

@main
struct DocumentFidelityTest {
    static func main() throws {
        func check(_ value: Bool, _ message: String) throws {
            if !value { throw NSError(domain: "DocumentFidelity", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
        }
        let chinese = "<meta charset=gbk><p>中文报表</p>"
        let gb = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
        try check(try decodeTextFileData(chinese.data(using: gb)!) == chinese, "GB18030 misdecoded")
        let western = "<meta http-equiv=\"Content-Type\" content=\"text/html; charset=windows-1252\"><p>€ café</p>"
        try check(try decodeTextFileData(western.data(using: .windowsCP1252)!) == western, "Windows-1252 misdecoded")
        let utf = "<html><head></head><body>你好 café</body></html>"
        for encoding in [String.Encoding.utf8, .utf16, .utf32] {
            try check(try decodeTextFileData(utf.data(using: encoding)!) == utf, "Unicode/BOM decode failed")
        }
        try check(normalizeHTMLUTF8Declaration(chinese).contains("charset=utf-8"), "Legacy charset was not updated")
        try check(normalizeHTMLUTF8Declaration(western).contains("charset=utf-8"), "Content-Type charset was not updated")
        try check(normalizeHTMLUTF8Declaration(utf).contains("<meta charset=\"utf-8\">"), "Missing UTF-8 declaration")
        let examples = #"<meta name="description" content="包含 > charset=gb2312 encoding='gbk' 的教程"><meta content='text/html; charset=gbk'><script>const example = '<meta charset=gbk>';</script><!-- <meta charset=gbk> --><template><meta charset=gbk></template><textarea><meta charset=gbk></textarea><p data-example="<meta charset=gbk>">charset=gbk</p>"#
        let exampleHTML = "<html><head data-example='>'>\(examples)</head><body>教程</body></html>"
        let normalizedExamples = normalizeHTMLUTF8Declaration(exampleHTML)
        try check(normalizedExamples == exampleHTML.replacingOccurrences(of: "<head data-example='>'>", with: "<head data-example='>'><meta charset=\"utf-8\">"), "Metadata, comments, templates or text examples were rewritten")
        let declarations = #"<?xml version="1.0" encoding='gbk'?><html><head><META CHARSET = 'gb2312'><meta content='text/html; charset = "windows-1252"; extra=keep' HTTP-EQUIV = 'Content-Type'></head></html>"#
        let expectedDeclarations = declarations.replacingOccurrences(of: "encoding='gbk'", with: "encoding='utf-8'")
            .replacingOccurrences(of: "'gb2312'", with: "'utf-8'")
            .replacingOccurrences(of: "\"windows-1252\"", with: "\"utf-8\"")
        try check(normalizeHTMLUTF8Declaration(declarations) == expectedDeclarations, "Actual mixed-case declarations were not normalized precisely")
        try check(normalizeHTMLUTF8Declaration(normalizedExamples) == normalizedExamples, "Normalization is not idempotent")
        try check(normalizeHTMLUTF8Declaration("<p>charset=gbk</p>") == "\u{FEFF}<p>charset=gbk</p>", "Headless example prevented UTF-8 BOM")
        let misleading = examples + chinese
        try check(try decodeTextFileData(misleading.data(using: gb)!) == misleading, "Text examples affected encoding detection")
        let misleadingWestern = #"<meta name="description" content="charset=gbk"><meta http-equiv="Content-Type" content="text/html; charset=windows-1252"><p>éé</p>"#
        try check(try decodeTextFileData(misleadingWestern.data(using: .windowsCP1252)!) == misleadingWestern, "Description charset overrode real declaration")
        let legacyCSS = #"@charset "windows-1252"; .title::after { content: "éé"; }"#
        try check(try decodeTextFileData(legacyCSS.data(using: .windowsCP1252)!) == legacyCSS, "CSS charset declaration was ignored")
        let expectedCSS = legacyCSS.replacingOccurrences(of: "windows-1252", with: "utf-8")
        try check(normalizeCSSUTF8Declaration(legacyCSS) == expectedCSS, "Saved CSS retains legacy charset")
        let cssExample = #"/* @charset "gbk"; */ .title { content: '@charset "gbk";'; }"#
        try check(normalizeCSSUTF8Declaration(cssExample) == cssExample, "CSS charset text examples were rewritten")
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("chiselo-encoding-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let savedHTML = directory.appendingPathComponent("index.html"), savedCSS = directory.appendingPathComponent("site.css")
        try legacyCSS.data(using: .windowsCP1252)!.write(to: savedCSS)
        let editedCSS = legacyCSS.replacingOccurrences(of: "éé", with: "éé edited")
        let payload = HTMLDocumentSavePayload(html: "<head><meta charset=utf-8><link rel=stylesheet href=site.css></head>", localStylesheets: [HTMLLocalStylesheetSavePayload(fileURL: savedCSS.absoluteString, href: "site.css", cssText: editedCSS)])
        let saved = try persistHTMLDocumentSavePayload(payload, to: savedHTML, safeFileHistory: SafeFileHistory())
        try check(saved.stylesheetWritebacks.count == 1 && String(data: try Data(contentsOf: savedCSS), encoding: .utf8) == normalizeCSSUTF8Declaration(editedCSS), "CSS persistence did not migrate bytes and declaration together")
        try check(!htmlDocumentSavePayloadHasChanges(payload, originalHTML: payload.html), "Normalized CSS was falsely marked dirty after saving")
        let repeated = try persistHTMLDocumentSavePayload(payload, to: savedHTML, safeFileHistory: SafeFileHistory())
        try check(repeated.stylesheetWritebacks.isEmpty, "Second save rewrote already normalized CSS")
        let css = "/* url('../untouched.png') */\n@import 'nested/more.css';\n.a { background: url('../img/logo.png'); src: url(./font.woff2); content: \"url(fake.png)\"; mask: url(#mask); }"
        let cssURL = URL(fileURLWithPath: "/tmp/chiselo-fixture/assets/css/main.css")
        let rebased = rebasedStylesheetURLs(css, relativeTo: cssURL)
        try check(rebased.css.contains("file:///tmp/chiselo-fixture/assets/img/logo.png"), "Nested image URL did not resolve from CSS directory")
        try check(rebased.css.contains("file:///tmp/chiselo-fixture/assets/css/font.woff2"), "Font URL did not resolve from CSS directory")
        try check(rebased.css.contains("file:///tmp/chiselo-fixture/assets/css/nested/more.css"), "Import URL was not rebased")
        try check(rebased.css.contains("/* url('../untouched.png') */") && rebased.css.contains("\"url(fake.png)\"") && rebased.css.contains("url(#mask)"), "Comments, strings, or fragment URLs changed")
        print("Document encoding and CSS URL fidelity OK")
    }
}
