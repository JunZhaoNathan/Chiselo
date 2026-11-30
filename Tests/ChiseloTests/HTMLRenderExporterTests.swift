import Foundation
import ImageIO
import Testing
@testable import Chiselo

@MainActor
struct HTMLRenderExporterTests {
    @Test
    func xmlEscapeReplacesCharactersForbiddenByXML10() {
        var input = "Allowed\tline\nreturn\r"
        for value in [0, 1, 8, 11, 12, 14, 31, 0xFFFE, 0xFFFF] {
            input.unicodeScalars.append(Unicode.Scalar(value)!)
        }
        input += "<&>\"'"

        let output = HTMLRenderExporter.xmlEscape(input)

        #expect(output == "Allowed\tline\nreturn\r\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}\u{FFFD}&lt;&amp;&gt;&quot;&apos;")
    }

    @Test
    func xmlEscapePreservesValidSupplementaryCharacters() {
        let input = "Math \(Unicode.Scalar(0x1F600)!) \(Unicode.Scalar(0x10000)!)"

        #expect(HTMLRenderExporter.xmlEscape(input) == input)
    }

    @Test
    func svgPayloadRejectsActiveAndExternalContent() {
        let unsafeSVG = """
        <svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
          <script>alert(1)</script>
          <image href="https://example.com/remote.png"/>
          <animate attributeName="href" values="javascript:alert(1)"/>
          <rect width="100" height="100" style="fill: url(https://example.com/fill.png)"/>
        </svg>
        """

        #expect(HTMLRenderExporter.safeSVGImagePayload(Data(unsafeSVG.utf8)) == nil)
    }

    @Test
    func safeSVGPayloadRasterizesWithoutDistortingAspectRatio() throws {
        let svg = """
        <svg xmlns="http://www.w3.org/2000/svg" width="3000" height="100" viewBox="0 0 3000 100">
          <rect width="3000" height="100" fill="#336699"/>
        </svg>
        """
        let payload = try #require(HTMLRenderExporter.safeSVGImagePayload(Data(svg.utf8)))
        let source = try #require(CGImageSourceCreateWithData(payload.data as CFData, nil))
        let properties = try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])

        #expect(payload.fileExtension == "png")
        #expect(properties[kCGImagePropertyPixelWidth] as? Int == 2400)
        #expect(properties[kCGImagePropertyPixelHeight] as? Int == 80)
    }

    @Test
    func percentEncodedSVGDataURLProducesPNGPayload() throws {
        let svg = """
        <svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">
          <rect width="120" height="80" fill="#336699"/>
        </svg>
        """
        let encoded = try #require(svg.addingPercentEncoding(withAllowedCharacters: .alphanumerics))
        let payload = try #require(HTMLRenderExporter.dataURLImagePayload("data:image/svg+xml,\(encoded)"))
        let source = try #require(CGImageSourceCreateWithData(payload.data as CFData, nil))
        let properties = try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])

        #expect(payload.fileExtension == "png")
        #expect(properties[kCGImagePropertyPixelWidth] as? Int == 240)
        #expect(properties[kCGImagePropertyPixelHeight] as? Int == 160)
    }

    @Test
    func safeExportResourceMappingRejectsEscapesAndSymlinks() throws {
        let fileManager = FileManager.default
        let root = fileManager.temporaryDirectory.appendingPathComponent("ChiseloResourceTests-\(UUID().uuidString)", isDirectory: true)
        let documentRoot = root.appendingPathComponent("document", isDirectory: true)
        let outsideRoot = root.appendingPathComponent("document-private", isDirectory: true)
        try fileManager.createDirectory(at: documentRoot, withIntermediateDirectories: true)
        try fileManager.createDirectory(at: outsideRoot, withIntermediateDirectories: false)
        defer { try? fileManager.removeItem(at: root) }

        let localURL = documentRoot.appendingPathComponent("local image.png")
        let outsideURL = outsideRoot.appendingPathComponent("private.png")
        try Data().write(to: localURL)
        try Data().write(to: outsideURL)
        let symlinkURL = documentRoot.appendingPathComponent("escape.png")
        try fileManager.createSymbolicLink(at: symlinkURL, withDestinationURL: outsideURL)

        let handler = SafeExportResourceHandler(baseDirectory: documentRoot)
        let mappedURL = try #require(URL(string: "chiselo-resource://export/local%20image.png"))

        #expect(handler.fileURL(for: mappedURL) == localURL.resolvingSymlinksInPath())
        #expect(handler.fileURL(for: URL(string: "chiselo-resource://export/../document-private/private.png")!) == nil)
        #expect(handler.fileURL(for: URL(string: "chiselo-resource://export/escape.png")!) == nil)
        #expect(handler.fileURL(for: URL(string: "file:///tmp/private.png")!) == nil)
        #expect(handler.fileURL(for: URL(string: "chiselo-resource://other/local%20image.png")!) == nil)
        #expect(handler.fileURL(for: SafeExportResourceHandler.documentURL) == nil)
    }
}
