import Foundation
import Testing
@testable import Chiselo

struct TextFileEncodingTests {
    private let gb18030 = String.Encoding(
        rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))
    )

    @Test
    func gbkDeclarationPrecedesUTF8ForAmbiguousBytes() throws {
        let html = "<meta charset=\"gbk\"><p>隆</p>"
        let data = try #require(html.data(using: gb18030))
        let utf8Misdecode = try #require(String(data: data, encoding: .utf8))

        #expect(utf8Misdecode.contains("¡"))
        #expect(textFileEncodingCandidates(for: data).first == gb18030)
        #expect(try decodeTextFileData(data) == html)
    }

    @Test
    func utf8BOMPrecedesConflictingHTMLDeclaration() throws {
        let html = "<meta charset=\"gbk\"><p>你好</p>"
        let data = try #require("\u{FEFF}\(html)".data(using: .utf8))

        #expect(textFileEncodingCandidates(for: data).first == .utf8)
        #expect(try decodeTextFileData(data) == html)
    }

    @Test
    func cssDeclarationAcceptsCaseTabAndSingleQuotes() throws {
        let css = "@CHARSET\t'gbk'; .title::after { content: \"隆\"; }"
        let data = try #require(css.data(using: gb18030))

        #expect(textFileEncodingCandidates(for: data).first == gb18030)
        #expect(try decodeTextFileData(data) == css)
        #expect(normalizeCSSUTF8Declaration(css) == "@CHARSET\t'utf-8'; .title::after { content: \"隆\"; }")
    }

    @Test
    func utf8BOMPrecedesSpacedUppercaseCSSDeclaration() throws {
        let css = "@CHARSET \t  \"GBK\"; .title { content: \"你好\"; }"
        let data = try #require("\u{FEFF}\(css)".data(using: .utf8))

        #expect(textFileEncodingCandidates(for: data).first == .utf8)
        #expect(try decodeTextFileData(data) == css)
        #expect(normalizeCSSUTF8Declaration("\u{FEFF}\(css)") == "\u{FEFF}@CHARSET \t  \"utf-8\"; .title { content: \"你好\"; }")
    }

    @Test
    func unsupportedOrConflictingDeclarationsAreNotTrusted() throws {
        let documents = [
            "<meta charset=\"x-unknown\"><p>你好</p>",
            "<meta charset=\"gbk\"><meta charset=\"windows-1252\"><p>你好</p>"
        ]

        for html in documents {
            let data = try #require(html.data(using: .utf8))
            #expect(textFileEncodingCandidates(for: data).first == .utf8)
            #expect(try decodeTextFileData(data) == html)
        }
    }

    @Test
    func cssCharsetHintIsIgnoredForHTMLContent() throws {
        let html = "@charset \"gbk\"; <p>隆</p>"
        let data = try #require(html.data(using: gb18030))
        let utf8Misdecode = try #require(String(data: data, encoding: .utf8))

        #expect(textFileEncodingCandidates(for: data, allowsCSSCharset: false).first == .utf8)
        #expect(try decodeTextFileData(data, allowsCSSCharset: false) == utf8Misdecode)
        #expect(textFileEncodingCandidates(for: data, allowsCSSCharset: true).first == gb18030)
        #expect(try decodeTextFileData(data, allowsCSSCharset: true) == html)
    }

    @Test
    func malformedCSSDeclarationIsNotRewritten() {
        let css = "@charset 'gbk' .title { content: \"隆\"; }"

        #expect(normalizeCSSUTF8Declaration(css) == css)
    }
}
