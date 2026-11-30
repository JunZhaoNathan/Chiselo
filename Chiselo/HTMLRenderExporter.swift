import AppKit
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers
import WebKit

final class SafeExportResourceHandler: NSObject, WKURLSchemeHandler {
    static let documentPath = "/.chiselo-export-document"
    static let documentURL = URL(string: "chiselo-resource://export\(documentPath)")!

    private let baseDirectory: URL?
    var documentHTML: String?

    init(baseDirectory: URL?) {
        self.baseDirectory = baseDirectory?.standardizedFileURL.resolvingSymlinksInPath()
    }

    func fileURL(for requestURL: URL) -> URL? {
        guard requestURL.scheme?.lowercased() == "chiselo-resource",
              requestURL.host?.lowercased() == "export",
              requestURL.path != Self.documentPath,
              let baseDirectory,
              !requestURL.path.contains("\0") else {
            return nil
        }
        let relativePath = String(requestURL.path.dropFirst())
        guard !relativePath.isEmpty, !relativePath.hasPrefix("/") else { return nil }
        let candidate = baseDirectory.appendingPathComponent(relativePath)
            .standardizedFileURL
            .resolvingSymlinksInPath()
        let basePath = baseDirectory.path
        guard basePath == "/" || candidate.path.hasPrefix(basePath + "/") else { return nil }
        return candidate
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let requestURL = urlSchemeTask.request.url,
              requestURL.scheme?.lowercased() == "chiselo-resource",
              requestURL.host?.lowercased() == "export" else {
            urlSchemeTask.didFailWithError(URLError(.unsupportedURL))
            return
        }

        let data: Data
        let mimeType: String
        if requestURL.path == Self.documentPath {
            guard let documentHTML else {
                urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
                return
            }
            data = Data(documentHTML.utf8)
            mimeType = "text/html; charset=utf-8"
        } else {
            guard let fileURL = fileURL(for: requestURL),
                  let values = try? fileURL.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                  values.isRegularFile == true,
                  let size = values.fileSize, size <= 50_000_000,
                  let fileData = try? Data(contentsOf: fileURL) else {
                urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
                return
            }
            data = fileData
            mimeType = fileURL.pathExtension.isEmpty
                ? "application/octet-stream"
                : (UTType(filenameExtension: fileURL.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
        }
        let response = HTTPURLResponse(
            url: requestURL,
            statusCode: 200,
            httpVersion: nil,
            headerFields: ["Content-Type": mimeType, "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*"]
        )!
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

@MainActor
final class HTMLRenderExporter: NSObject, WKNavigationDelegate {
    struct RenderedPage {
        var index: Int
        var width: CGFloat
        var height: CGFloat
        var pngData: Data
    }

    struct EditablePage: Decodable {
        var index: Int
        var width: Double
        var height: Double
        var backgroundColor: String?
        var backgroundAlpha: Double
        var backgroundGradient: EditableGradient?
        var objects: [EditableObject]
    }

    struct EditableObject: Decodable {
        var id: Int
        var kind: String
        var tag: String
        var name: String?
        var x: Double
        var y: Double
        var width: Double
        var height: Double
        var rotate: Double
        var opacity: Double
        var text: String?
        var imageSource: String?
        var fillColor: String?
        var fillAlpha: Double
        var fillGradient: EditableGradient?
        var borderColor: String?
        var borderAlpha: Double
        var borderWidth: Double
        var radius: Double
        var shadowColor: String?
        var shadowAlpha: Double
        var shadowBlur: Double
        var shadowDistance: Double
        var shadowAngle: Double
        var paddingLeft: Double
        var paddingTop: Double
        var paddingRight: Double
        var paddingBottom: Double
        var fontFamily: String?
        var fontSize: Double
        var fontWeight: String?
        var fontStyle: String?
        var textColor: String?
        var textAlpha: Double
        var textAlign: String?
        var lineHeight: Double
    }

    struct EditableGradient: Decodable {
        var angle: Double
        var stops: [EditableGradientStop]
    }

    struct EditableGradientStop: Decodable {
        var color: String
        var alpha: Double
        var position: Double
    }

    private let html: String
    private let baseURL: URL?
    private let trustedContent: Bool
    private let webView: WKWebView
    private var resourceHandler: SafeExportResourceHandler?
    private var renderCompletion: ((Result<[RenderedPage], Error>) -> Void)?
    private var pdfCompletion: ((Result<[Data], Error>) -> Void)?
    private var editableCompletion: ((Result<[EditablePage], Error>) -> Void)?
    private var renderMode: RenderMode = .rendered

    private enum RenderMode {
        case rendered
        case editable
        case pdf
    }

    init(html: String, baseURL: URL?, trustedContent: Bool = false) {
        self.html = html
        self.baseURL = baseURL
        self.trustedContent = trustedContent
        let configuration = WKWebViewConfiguration()
        let handler = SafeExportResourceHandler(baseDirectory: baseURL)
        configuration.setURLSchemeHandler(handler, forURLScheme: "chiselo-resource")
        self.resourceHandler = handler
        self.webView = WKWebView(
            frame: NSRect(x: 0, y: 0, width: 1280, height: 720),
            configuration: configuration
        )
        super.init()
        webView.navigationDelegate = self
        if #available(macOS 13.3, *) {
            webView.configuration.preferences.shouldPrintBackgrounds = true
        }
    }

    func renderPages(completion: @escaping (Result<[RenderedPage], Error>) -> Void) {
        renderMode = .rendered
        renderCompletion = completion
        loadDocument()
    }

    func renderPDFPages(completion: @escaping (Result<[Data], Error>) -> Void) {
        renderMode = .pdf
        pdfCompletion = completion
        loadDocument()
    }

    func renderEditablePages(completion: @escaping (Result<[EditablePage], Error>) -> Void) {
        renderMode = .editable
        editableCompletion = completion
        loadDocument()
    }

    private func loadDocument() {
        guard !trustedContent else {
            webView.loadHTMLString(html, baseURL: baseURL)
            return
        }

        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "Chiselo.SafeExport.v1",
            encodedContentRuleList: Self.safeExportRemoteResourceRules
        ) { [weak self] ruleList, error in
            DispatchQueue.main.async {
                guard let self else { return }
                if let error {
                    self.finishCurrentExport(with: error)
                    return
                }
                guard let ruleList else {
                    self.finishCurrentExport(with: ExportError.safeRenderPolicyUnavailable)
                    return
                }

                self.webView.configuration.userContentController.add(ruleList)
                do {
                    let shell = try Self.safeRenderShell(for: self.html)
                    self.resourceHandler?.documentHTML = shell
                    self.webView.load(URLRequest(url: SafeExportResourceHandler.documentURL))
                } catch {
                    self.finishCurrentExport(with: error)
                }
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        Task { @MainActor in
            do {
                _ = try await webView.evaluateJavaScript(Self.exportStabilityScript)
                _ = try await webView.callAsyncJavaScript(Self.exportReadinessScript, contentWorld: .page)
                switch renderMode {
                case .rendered, .pdf:
                    collectAndCapturePages()
                case .editable:
                    collectEditablePages()
                }
            } catch {
                finishCurrentExport(with: error)
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finishCurrentExport(with: error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finishCurrentExport(with: error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finishCurrentExport(with: ExportError.noPages)
    }

    private func collectAndCapturePages() {
        webView.evaluateJavaScript(Self.collectScript) { [weak self] result, error in
            guard let self else { return }

            if let error {
                self.finishCurrentExport(with: error)
                return
            }

            let count = result as? Int ?? 0
            guard count > 0 else {
                self.finishCurrentExport(with: ExportError.noPages)
                return
            }

            if self.renderMode == .pdf {
                self.capturePDFPage(index: 0, count: count, pages: [])
            } else {
                self.capturePage(index: 0, count: count, pages: [])
            }
        }
    }

    private func capturePDFPage(index: Int, count: Int, pages: [Data]) {
        guard index < count else {
            let callback = pdfCompletion
            pdfCompletion = nil
            callback?(.success(pages))
            return
        }
        Task { @MainActor in
            do {
                let geometry = try await preparedPageGeometry(index: index)
                let config = WKPDFConfiguration()
                config.rect = CGRect(
                    x: max(0, geometry.x),
                    y: max(0, geometry.y),
                    width: geometry.width,
                    height: geometry.height
                )
                let data = try await webView.pdf(configuration: config)
                capturePDFPage(index: index + 1, count: count, pages: pages + [data])
            } catch {
                finishCurrentExport(with: error)
            }
        }
    }

    static func writeVectorPDF(pages: [Data], to url: URL) throws {
        let output = PDFDocument()
        for data in pages {
            guard let document = PDFDocument(data: data), document.pageCount > 0 else {
                throw ExportError.pdfCreationFailed
            }
            for index in 0..<document.pageCount {
                guard let page = document.page(at: index) else { throw ExportError.pdfCreationFailed }
                output.insert(page, at: output.pageCount)
            }
        }
        guard output.pageCount > 0, let data = output.dataRepresentation() else { throw ExportError.pdfCreationFailed }
        try data.write(to: url, options: .atomic)
    }

    private func capturePage(index: Int, count: Int, pages: [RenderedPage]) {
        guard index < count else {
            finishRendered(.success(pages))
            return
        }

        Task { @MainActor in
            do {
                let geometry = try await preparedPageGeometry(index: index)
                let config = WKSnapshotConfiguration()
                config.rect = NSRect(
                    x: max(0, geometry.x),
                    y: max(0, geometry.y),
                    width: geometry.width,
                    height: geometry.height
                )
                let image: NSImage = try await withCheckedThrowingContinuation { continuation in
                    webView.takeSnapshot(with: config) { image, error in
                        if let error {
                            continuation.resume(throwing: error)
                        } else if let image {
                            continuation.resume(returning: image)
                        } else {
                            continuation.resume(throwing: ExportError.pngEncodingFailed)
                        }
                    }
                }
                guard let tiff = image.tiffRepresentation,
                      let rep = NSBitmapImageRep(data: tiff),
                      let pngData = rep.representation(using: .png, properties: [:]) else {
                    throw ExportError.pngEncodingFailed
                }

                var nextPages = pages
                nextPages.append(RenderedPage(
                    index: index + 1,
                    width: geometry.width,
                    height: geometry.height,
                    pngData: pngData
                ))
                capturePage(index: index + 1, count: count, pages: nextPages)
            } catch {
                finishRendered(.failure(error))
            }
        }
    }

    private func preparedPageGeometry(index: Int) async throws -> PageGeometry {
        var geometry = try await evaluatePageGeometry(index: index)
        for _ in 0..<3 {
            webView.setFrameSize(NSSize(width: geometry.width, height: geometry.height))
            let resized = try await evaluatePageGeometry(index: index)
            let isStable = abs(resized.width - geometry.width) <= 1
                && abs(resized.height - geometry.height) <= 1
                && abs(resized.x - geometry.x) <= 1
                && abs(resized.y - geometry.y) <= 1
            geometry = resized
            if isStable { return geometry }
        }
        webView.setFrameSize(NSSize(width: geometry.width, height: geometry.height))
        return geometry
    }

    private func evaluatePageGeometry(index: Int) async throws -> PageGeometry {
        let result = try await webView.callAsyncJavaScript(Self.preparePageScript(index: index), contentWorld: .page)
        guard let info = result as? [String: Any],
              let x = info["x"] as? Double, x.isFinite,
              let y = info["y"] as? Double, y.isFinite,
              let width = info["width"] as? Double, width.isFinite, width > 0,
              let height = info["height"] as? Double, height.isFinite, height > 0 else {
            throw ExportError.invalidPageDimensions
        }
        return PageGeometry(x: CGFloat(x), y: CGFloat(y), width: CGFloat(width), height: CGFloat(height))
    }

    private struct PageGeometry {
        var x: CGFloat
        var y: CGFloat
        var width: CGFloat
        var height: CGFloat
    }

    private func collectEditablePages() {
        webView.evaluateJavaScript(Self.collectEditableScript) { [weak self] result, error in
            guard let self else { return }

            if let error {
                let nsError = error as NSError
                self.finishEditable(.failure(ExportError.editableExtractionFailedWithMessage("\(error.localizedDescription)\n\(nsError.userInfo)")))
                return
            }

            guard let json = result as? String,
                  let data = json.data(using: .utf8) else {
                self.finishEditable(.failure(ExportError.editableExtractionFailed))
                return
            }

            do {
                if let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                   payload["ok"] as? Bool == false {
                    let message = payload["message"] as? String ?? "Unknown editable extraction error."
                    let stack = payload["stack"] as? String ?? ""
                    self.finishEditable(.failure(ExportError.editableExtractionFailedWithMessage([message, stack].filter { !$0.isEmpty }.joined(separator: "\n"))))
                    return
                }

                let pagesData: Data
                if let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let pagesValue = payload["pages"] {
                    pagesData = try JSONSerialization.data(withJSONObject: pagesValue)
                } else {
                    pagesData = data
                }

                let pages = try JSONDecoder().decode([EditablePage].self, from: pagesData)
                guard !pages.isEmpty else {
                    self.finishEditable(.failure(ExportError.noPages))
                    return
                }
                self.finishEditable(.success(pages))
            } catch {
                self.finishEditable(.failure(error))
            }
        }
    }

    private func finishRendered(_ result: Result<[RenderedPage], Error>) {
        let callback = renderCompletion
        renderCompletion = nil
        callback?(result)
    }

    private func finishEditable(_ result: Result<[EditablePage], Error>) {
        let callback = editableCompletion
        editableCompletion = nil
        callback?(result)
    }

    private func finishCurrentExport(with error: Error) {
        switch renderMode {
        case .rendered:
            finishRendered(.failure(error))
        case .editable:
            finishEditable(.failure(error))
        case .pdf:
            let callback = pdfCompletion
            pdfCompletion = nil
            callback?(.failure(error))
        }
    }

    static func writePDF(pages: [RenderedPage], to url: URL) throws {
        guard !pages.isEmpty else { throw ExportError.noPages }
        guard let consumer = CGDataConsumer(url: url as CFURL) else { throw ExportError.pdfCreationFailed }
        guard let context = CGContext(consumer: consumer, mediaBox: nil, nil) else { throw ExportError.pdfCreationFailed }
        context.interpolationQuality = .high

        for page in pages {
            let pageRect = CGRect(x: 0, y: 0, width: page.width, height: page.height)
            var mediaBox = pageRect
            context.beginPage(mediaBox: &mediaBox)

            guard let bitmap = NSBitmapImageRep(data: page.pngData),
                  let image = bitmap.cgImage else {
                throw ExportError.imageDecodeFailed
            }
            context.draw(image, in: pageRect)
            context.endPage()
        }

        context.closePDF()
    }

    static func writePPTX(pages: [RenderedPage], to url: URL) throws {
        guard let first = pages.first else { throw ExportError.noPages }
        let tempRoot = FileManager.default.temporaryDirectory
            .appendingPathComponent("ChiseloPPTX-\(UUID().uuidString)", isDirectory: true)

        try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempRoot) }

        let ppt = tempRoot.appendingPathComponent("ppt", isDirectory: true)
        let rels = tempRoot.appendingPathComponent("_rels", isDirectory: true)
        let pptRels = ppt.appendingPathComponent("_rels", isDirectory: true)
        let slides = ppt.appendingPathComponent("slides", isDirectory: true)
        let slideRels = slides.appendingPathComponent("_rels", isDirectory: true)
        let slideMasters = ppt.appendingPathComponent("slideMasters", isDirectory: true)
        let slideMasterRels = slideMasters.appendingPathComponent("_rels", isDirectory: true)
        let slideLayouts = ppt.appendingPathComponent("slideLayouts", isDirectory: true)
        let slideLayoutRels = slideLayouts.appendingPathComponent("_rels", isDirectory: true)
        let theme = ppt.appendingPathComponent("theme", isDirectory: true)
        let media = ppt.appendingPathComponent("media", isDirectory: true)
        let docProps = tempRoot.appendingPathComponent("docProps", isDirectory: true)

        for directory in [ppt, rels, pptRels, slides, slideRels, slideMasters, slideMasterRels, slideLayouts, slideLayoutRels, theme, media, docProps] {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        }

        for page in pages {
            try page.pngData.write(to: media.appendingPathComponent("slide\(page.index).png"))
        }

        try xml(contentTypesXML(slideCount: pages.count), to: tempRoot.appendingPathComponent("[Content_Types].xml"))
        try xml(packageRelsXML(), to: rels.appendingPathComponent(".rels"))
        try xml(corePropsXML(), to: docProps.appendingPathComponent("core.xml"))
        try xml(appPropsXML(slideCount: pages.count), to: docProps.appendingPathComponent("app.xml"))
        let slideWidthEMU = dimensionEMU(Double(first.width))
        let slideHeightEMU = dimensionEMU(Double(first.height))
        try xml(presentationXML(slideCount: pages.count, widthEMU: slideWidthEMU, heightEMU: slideHeightEMU), to: ppt.appendingPathComponent("presentation.xml"))
        try xml(presentationRelsXML(slideCount: pages.count), to: pptRels.appendingPathComponent("presentation.xml.rels"))
        try xml(themeXML(), to: theme.appendingPathComponent("theme1.xml"))
        try xml(slideMasterXML(), to: slideMasters.appendingPathComponent("slideMaster1.xml"))
        try xml(slideMasterRelsXML(), to: slideMasterRels.appendingPathComponent("slideMaster1.xml.rels"))
        try xml(slideLayoutXML(), to: slideLayouts.appendingPathComponent("slideLayout1.xml"))
        try xml(slideLayoutRelsXML(), to: slideLayoutRels.appendingPathComponent("slideLayout1.xml.rels"))

        for page in pages {
            try xml(slideXML(index: page.index, widthEMU: slideWidthEMU, heightEMU: slideHeightEMU), to: slides.appendingPathComponent("slide\(page.index).xml"))
            try xml(slideRelsXML(index: page.index), to: slideRels.appendingPathComponent("slide\(page.index).xml.rels"))
        }

        try writeZipAtomically(in: tempRoot, output: url)
    }

    static func writeEditablePPTX(pages inputPages: [EditablePage], to url: URL, baseURL: URL? = nil) throws {
        let pages = sanitizedPages(inputPages)
        guard let first = pages.first else { throw ExportError.noPages }
        let tempRoot = FileManager.default.temporaryDirectory
            .appendingPathComponent("ChiseloEditablePPTX-\(UUID().uuidString)", isDirectory: true)

        try FileManager.default.createDirectory(at: tempRoot, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempRoot) }

        let ppt = tempRoot.appendingPathComponent("ppt", isDirectory: true)
        let rels = tempRoot.appendingPathComponent("_rels", isDirectory: true)
        let pptRels = ppt.appendingPathComponent("_rels", isDirectory: true)
        let slides = ppt.appendingPathComponent("slides", isDirectory: true)
        let slideRels = slides.appendingPathComponent("_rels", isDirectory: true)
        let slideMasters = ppt.appendingPathComponent("slideMasters", isDirectory: true)
        let slideMasterRels = slideMasters.appendingPathComponent("_rels", isDirectory: true)
        let slideLayouts = ppt.appendingPathComponent("slideLayouts", isDirectory: true)
        let slideLayoutRels = slideLayouts.appendingPathComponent("_rels", isDirectory: true)
        let theme = ppt.appendingPathComponent("theme", isDirectory: true)
        let media = ppt.appendingPathComponent("media", isDirectory: true)
        let docProps = tempRoot.appendingPathComponent("docProps", isDirectory: true)

        for directory in [ppt, rels, pptRels, slides, slideRels, slideMasters, slideMasterRels, slideLayouts, slideLayoutRels, theme, media, docProps] {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        }

        var imageRelationshipsBySlide: [Int: [EditableImageRelationship]] = [:]
        var imagePayloadsBySource: [String: ImagePayload] = [:]
        var mediaFileNamesBySource: [String: String] = [:]
        for page in pages {
            var relationships: [EditableImageRelationship] = []
            var nextRelationshipIndex = 2

            for object in page.objects where object.kind == "image" {
                guard let source = object.imageSource else { continue }

                let fileName: String
                if let existingFileName = mediaFileNamesBySource[source] {
                    fileName = existingFileName
                } else {
                    guard let payload = imagePayloadsBySource[source] ?? imagePayload(for: source, baseURL: baseURL) else {
                        continue
                    }
                    fileName = "slide\(page.index)-image\(object.id).\(payload.fileExtension)"
                    try payload.data.write(to: media.appendingPathComponent(fileName))
                    imagePayloadsBySource[source] = payload
                    mediaFileNamesBySource[source] = fileName
                }

                relationships.append(
                    EditableImageRelationship(
                        objectID: object.id,
                        relationshipID: "rId\(nextRelationshipIndex)",
                        target: "../media/\(fileName)"
                    )
                )
                nextRelationshipIndex += 1
            }

            imageRelationshipsBySlide[page.index] = relationships
        }

        try xml(contentTypesXML(slideCount: pages.count), to: tempRoot.appendingPathComponent("[Content_Types].xml"))
        try xml(packageRelsXML(), to: rels.appendingPathComponent(".rels"))
        try xml(corePropsXML(), to: docProps.appendingPathComponent("core.xml"))
        try xml(appPropsXML(slideCount: pages.count), to: docProps.appendingPathComponent("app.xml"))
        let slideWidthEMU = dimensionEMU(first.width)
        let slideHeightEMU = dimensionEMU(first.height)
        try xml(presentationXML(slideCount: pages.count, widthEMU: slideWidthEMU, heightEMU: slideHeightEMU), to: ppt.appendingPathComponent("presentation.xml"))
        try xml(presentationRelsXML(slideCount: pages.count), to: pptRels.appendingPathComponent("presentation.xml.rels"))
        try xml(themeXML(), to: theme.appendingPathComponent("theme1.xml"))
        try xml(slideMasterXML(), to: slideMasters.appendingPathComponent("slideMaster1.xml"))
        try xml(slideMasterRelsXML(), to: slideMasterRels.appendingPathComponent("slideMaster1.xml.rels"))
        try xml(slideLayoutXML(), to: slideLayouts.appendingPathComponent("slideLayout1.xml"))
        try xml(slideLayoutRelsXML(), to: slideLayoutRels.appendingPathComponent("slideLayout1.xml.rels"))

        for page in pages {
            let relationships = imageRelationshipsBySlide[page.index] ?? []
            try xml(
                editableSlideXML(page: page, widthEMU: slideWidthEMU, heightEMU: slideHeightEMU, imageRelationships: relationships),
                to: slides.appendingPathComponent("slide\(page.index).xml")
            )
            try xml(editableSlideRelsXML(imageRelationships: relationships), to: slideRels.appendingPathComponent("slide\(page.index).xml.rels"))
        }

        try writeZipAtomically(in: tempRoot, output: url)
    }

    struct ImagePayload {
        var data: Data
        var fileExtension: String
    }

    private final class SVGPayloadValidator: NSObject, XMLParserDelegate {
        private static let forbiddenElements: Set<String> = [
            "script", "foreignobject", "iframe", "object", "embed", "audio", "video",
            "animate", "animatemotion", "animatetransform", "set", "discard"
        ]
        private static let allowedDataImagePrefixes = [
            "data:image/png;base64,", "data:image/jpeg;base64,", "data:image/jpg;base64,",
            "data:image/gif;base64,", "data:image/webp;base64,"
        ]

        private(set) var isValid = true
        private var elementNames: [String] = []
        private var styleText = ""

        func parser(
            _ parser: XMLParser,
            didStartElement elementName: String,
            namespaceURI: String?,
            qualifiedName qName: String?,
            attributes attributeDict: [String: String]
        ) {
            let name = localName(qName ?? elementName)
            if elementNames.isEmpty && name != "svg" { isValid = false }
            if Self.forbiddenElements.contains(name) { isValid = false }
            if name == "style" { styleText = "" }
            elementNames.append(name)

            for (key, value) in attributeDict {
                let attributeName = localName(key)
                let lowerValue = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                if attributeName.hasPrefix("on") { isValid = false }
                if attributeName == "href" || attributeName == "src" {
                    let isFragment = lowerValue.hasPrefix("#")
                    let isRasterData = Self.allowedDataImagePrefixes.contains(where: lowerValue.hasPrefix)
                    if !isFragment && !isRasterData { isValid = false }
                }
                if lowerValue.contains("url(") && isUnsafeCSS(lowerValue) { isValid = false }
                if (attributeName == "style" || elementNames.last == "style") && isUnsafeCSS(lowerValue) {
                    isValid = false
                }
            }
        }

        func parser(_ parser: XMLParser, foundCharacters string: String) {
            if elementNames.last == "style" {
                styleText += string
                if isUnsafeCSS(string.lowercased()) { isValid = false }
            }
        }

        func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
            let name = localName(qName ?? elementName)
            if name == "style" && isUnsafeCSS(styleText.lowercased()) { isValid = false }
            styleText = ""
            if !elementNames.isEmpty { elementNames.removeLast() }
        }

        func parser(_ parser: XMLParser, foundDOCTYPEWithName name: String, publicID: String?, systemID: String?) {
            isValid = false
        }

        func parser(_ parser: XMLParser, foundProcessingInstructionWithTarget target: String, data: String?) {
            isValid = false
        }

        private func localName(_ value: String) -> String {
            value.split(separator: ":").last?.lowercased() ?? value.lowercased()
        }

        private func isUnsafeCSS(_ value: String) -> Bool {
            if value.contains("\\")
                || value.contains("@import")
                || value.contains("expression(")
                || value.contains("behavior:")
                || value.contains("-moz-binding")
                || value.contains("javascript:")
                || value.contains("data:") {
                return true
            }

            var remaining = value
            while let range = remaining.range(of: "url(") {
                let valueStart = range.upperBound
                guard let closeRange = remaining.range(of: ")", range: valueStart..<remaining.endIndex) else {
                    return true
                }
                let target = remaining[valueStart..<closeRange.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
                if !target.hasPrefix("#") { return true }
                remaining = String(remaining[closeRange.upperBound...])
            }
            return false
        }
    }

    private static func sanitizedPages(_ pages: [EditablePage]) -> [EditablePage] {
        var usedIndices = Set<Int>()
        return pages.enumerated().map { offset, inputPage in
            var page = inputPage
            page.width = finiteClamp(page.width, 1...100_000, fallback: 1280)
            page.height = finiteClamp(page.height, 1...100_000, fallback: 720)
            page.backgroundAlpha = finiteClamp(page.backgroundAlpha, 0...1, fallback: 1)
            page.backgroundGradient = sanitizedGradient(page.backgroundGradient)
            let requestedIndex = min(max(inputPage.index, 1), 1_000_000_000)
            if usedIndices.contains(requestedIndex) {
                var candidate = offset + 1
                while usedIndices.contains(candidate) { candidate += 1 }
                page.index = candidate
            } else {
                page.index = requestedIndex
            }
            usedIndices.insert(page.index)

            var usedObjectIDs = Set<Int>()
            page.objects = page.objects.enumerated().map { objectOffset, inputObject in
                var object = sanitizedObject(inputObject)
                if usedObjectIDs.contains(object.id) {
                    object.id = -objectOffset - 1
                    while usedObjectIDs.contains(object.id) { object.id -= 1 }
                }
                usedObjectIDs.insert(object.id)
                return object
            }
            return page
        }
    }

    private static func sanitizedObject(_ input: EditableObject) -> EditableObject {
        var object = input
        object.id = Int(finiteClamp(Double(input.id), -1_000_000_000...1_000_000_000, fallback: 0))
        object.x = finiteClamp(input.x, -1_000_000...1_000_000, fallback: 0)
        object.y = finiteClamp(input.y, -1_000_000...1_000_000, fallback: 0)
        object.width = finiteClamp(input.width, 0...1_000_000, fallback: 0)
        object.height = finiteClamp(input.height, 0...1_000_000, fallback: 0)
        object.rotate = finiteClamp(input.rotate, -3_600...3_600, fallback: 0)
        object.opacity = finiteClamp(input.opacity, 0...1, fallback: 1)
        object.fillAlpha = finiteClamp(input.fillAlpha, 0...1, fallback: 1)
        object.fillGradient = sanitizedGradient(input.fillGradient)
        object.borderAlpha = finiteClamp(input.borderAlpha, 0...1, fallback: 1)
        object.borderWidth = finiteClamp(input.borderWidth, 0...1_000_000, fallback: 0)
        object.radius = finiteClamp(input.radius, 0...1_000_000, fallback: 0)
        object.shadowAlpha = finiteClamp(input.shadowAlpha, 0...1, fallback: 0)
        object.shadowBlur = finiteClamp(input.shadowBlur, 0...1_000_000, fallback: 0)
        object.shadowDistance = finiteClamp(input.shadowDistance, 0...1_000_000, fallback: 0)
        object.shadowAngle = finiteClamp(input.shadowAngle, -3_600...3_600, fallback: 0)
        object.paddingLeft = finiteClamp(input.paddingLeft, 0...1_000_000, fallback: 0)
        object.paddingTop = finiteClamp(input.paddingTop, 0...1_000_000, fallback: 0)
        object.paddingRight = finiteClamp(input.paddingRight, 0...1_000_000, fallback: 0)
        object.paddingBottom = finiteClamp(input.paddingBottom, 0...1_000_000, fallback: 0)
        object.fontSize = finiteClamp(input.fontSize, 1...2_000, fallback: 16)
        object.lineHeight = finiteClamp(input.lineHeight, 0...10_000, fallback: 19.2)
        object.textAlpha = finiteClamp(input.textAlpha, 0...1, fallback: 1)
        return object
    }

    private static func sanitizedGradient(_ input: EditableGradient?) -> EditableGradient? {
        guard let input else { return nil }
        var gradient = input
        gradient.angle = finiteClamp(input.angle, -36_000...36_000, fallback: 0)
        gradient.stops = input.stops.map { stop in
            var stop = stop
            stop.alpha = finiteClamp(stop.alpha, 0...1, fallback: 1)
            stop.position = finiteClamp(stop.position, 0...1, fallback: 0)
            return stop
        }
        return gradient
    }

    private static func finiteClamp(_ value: Double, _ range: ClosedRange<Double>, fallback: Double) -> Double {
        let safeValue = value.isFinite ? value : min(range.upperBound, max(range.lowerBound, fallback))
        return min(range.upperBound, max(range.lowerBound, safeValue))
    }

    private static func dimensionEMU(_ value: Double) -> Int64 {
        let pixels = finiteClamp(Double(value), 1...100_000, fallback: 1280)
        return Int64((pixels * emuPerPixel).rounded())
    }

    private struct EditableImageRelationship {
        var objectID: Int
        var relationshipID: String
        var target: String
    }

    private static let emuPerPixel = 914_400.0 / 96.0
    private static let pageSelector = ".slide, .sheet, .page, [data-slide], [data-page], [role=doc-page], [aria-roledescription=slide], [class~=slide], [class^=slide-], [class*=slide-], [class~=page], [class^=page-], [class*=page-], [id^=slide], [id*=-slide], [id^=page], [id*=-page]"
    private static let safeExportRemoteResourceRules = """
    [
      {
        "trigger": {
          "url-filter": "^https?://",
          "resource-type": ["document", "image", "style-sheet", "script", "font", "media", "svg-document", "raw"]
        },
        "action": { "type": "block" }
      },
      {
        "trigger": {
          "url-filter": "^file:",
          "resource-type": ["document", "image", "style-sheet", "script", "font", "media", "svg-document", "raw"]
        },
        "action": { "type": "block" }
      },
      {
        "trigger": {
          "url-filter": "^filesystem:",
          "resource-type": ["document", "image", "style-sheet", "script", "font", "media", "svg-document", "raw"]
        },
        "action": { "type": "block" }
      }
    ]
    """

    private static func safeRenderShell(for html: String) throws -> String {
        let sourceBase64 = Data(html.utf8).base64EncodedString()
        #if SWIFT_PACKAGE
        let safetyURL = Bundle.module.url(forResource: "runtime-safety", withExtension: "js")
            ?? Bundle.module.url(forResource: "runtime-safety", withExtension: "js", subdirectory: "Resources/Editor")
        #else
        let safetyURL: URL? = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("Resources/Editor/runtime-safety.js")
        #endif
        // If the sanitizer is unavailable, fail closed instead of loading HTML.
        guard let safetyURL, let safety = try? String(contentsOf: safetyURL, encoding: .utf8), !safety.isEmpty else {
            throw ExportError.safeRenderPolicyUnavailable
        }
        return """
        <!doctype html>
        <html><head><meta charset="utf-8"></head><body><script>
        \(safety)
        (() => {
          const source = new TextDecoder().decode(Uint8Array.from(atob('\(sourceBase64)'), byte => byte.charCodeAt(0)));
          const safe = window.ChiseloRuntimeSafety.prepareHTML(source);
          const parsed = new DOMParser().parseFromString(safe, 'text/html');
          const base = parsed.createElement('base');
          base.href = 'chiselo-resource://export/';
          parsed.head.prepend(base);
          document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
        })();
        </script></body></html>
        """
    }

    private static func writeZipAtomically(in root: URL, output: URL) throws {
        let temporaryURL = output.deletingLastPathComponent()
            .appendingPathComponent(".chiselo-export-\(UUID().uuidString).pptx")
        defer { try? FileManager.default.removeItem(at: temporaryURL) }

        try runZip(in: root, output: temporaryURL)
        if FileManager.default.fileExists(atPath: output.path) {
            _ = try FileManager.default.replaceItemAt(output, withItemAt: temporaryURL)
        } else {
            try FileManager.default.moveItem(at: temporaryURL, to: output)
        }
    }

    private static func runZip(in root: URL, output: URL) throws {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/zip")
        process.currentDirectoryURL = root
        process.arguments = ["-qr", output.path, "."]
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw ExportError.pptxZipFailed }
    }

    private static func xml(_ value: String, to url: URL) throws {
        try value.data(using: .utf8)?.write(to: url)
    }

    private static let collectScript = """
    (() => {
      const pages = exportPageNodes();
      window.__chiseloExportPages = pages;
      if (pages.length) return pages.length;
      return document.body ? 1 : 0;

      function exportPageNodes() {
        const candidates = [...document.querySelectorAll('\(pageSelector)')].filter(isExportPageCandidate);
        const candidateSet = new Set(candidates);
        return candidates.filter((node) => {
          let parent = node.parentElement;
          while (parent && parent !== document.body && parent !== document.documentElement) {
            if (candidateSet.has(parent)) return false;
            parent = parent.parentElement;
          }
          return true;
        });
      }

      function isExportPageCandidate(node) {
        if (!node || node === document.body || node === document.documentElement) return false;
        const style = getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) <= 0.01) return false;
        const rect = node.getBoundingClientRect();
        return rect.width >= 240 && rect.height >= 160;
      }
    })();
    """

    private static let exportStabilityScript = """
    (() => {
      let style = document.getElementById('__chiselo_export_stability');
      if (!style) {
        style = document.createElement('style');
        style.id = '__chiselo_export_stability';
        document.head.appendChild(style);
      }
      style.textContent = `
        html { scroll-behavior: auto !important; }
        *, *::before, *::after {
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
          animation-play-state: paused !important;
          transition-property: none !important;
          transition-duration: 0s !important;
          transition-delay: 0s !important;
          caret-color: transparent !important;
        }
      `;
      for (const video of document.querySelectorAll('video')) {
        try { video.pause(); } catch {}
      }
      window.__chiseloWaitForExportLayout = async (measure) => {
        const signature = () => JSON.stringify(measure());
        let previous = signature();
        let stableCount = 0;
        const started = performance.now();
        await new Promise((resolve) => {
          const timer = setInterval(() => {
            const current = signature();
            stableCount = current === previous ? stableCount + 1 : 0;
            previous = current;
            if (stableCount >= 2 || performance.now() - started >= 1000) {
              clearInterval(timer);
              resolve();
            }
          }, 32);
        });
      };
      window.scrollTo(0, 0);
      return true;
    })();
    """

    private static let exportReadinessScript = """
      let timeoutID = null;
      const deadline = new Promise((resolve) => {
        timeoutID = setTimeout(resolve, 5000);
      });
      const ready = (async () => {
        if (document.fonts) await document.fonts.ready;
        await Promise.all([...document.images].map(async (image) => {
          try {
            if (image.complete && image.naturalWidth > 0 && image.decode) await image.decode();
          } catch {}
        }));
        await window.__chiseloWaitForExportLayout(() => [
          document.documentElement.scrollWidth,
          document.documentElement.scrollHeight,
          document.body?.scrollWidth || 0,
          document.body?.scrollHeight || 0
        ]);
      })();
      await Promise.race([ready, deadline]);
      if (timeoutID !== null) clearTimeout(timeoutID);
      return true;
    """

    private static func preparePageScript(index: Int) -> String {
        """
          const pages = window.__chiseloExportPages || exportPageNodes();
          let target = pages[\(index)];
          let style = document.getElementById('__chiselo_export_style');
          if (!style) {
            style = document.createElement('style');
            style.id = '__chiselo_export_style';
            document.head.appendChild(style);
          }

          if (pages.length && target) {
            style.textContent = `
              html, body { margin: 0 !important; padding: 0 !important; width: auto !important; height: auto !important; overflow: hidden !important; background: white !important; display: block !important; }
              .__chiselo_export_page { display: none !important; margin: 0 !important; box-shadow: none !important; }
              .__chiselo_export_page.__chiselo_export_active { display: block !important; }
            `;
            pages.forEach((page) => {
              page.classList.add('__chiselo_export_page');
              page.classList.remove('__chiselo_export_active');
            });
            target.classList.add('__chiselo_export_active');
          } else {
            target = document.body;
            style.textContent = `
              html, body { margin: 0 !important; padding: 0 !important; overflow: hidden !important; background: white !important; display: block !important; }
            `;
          }

          // Hide viewport and nested scrollbars without expanding or clipping
          // the author's scroll containers differently from the page layout.
          style.textContent += `
            * { scrollbar-width: none !important; }
            ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
          `;
          window.scrollTo(0, 0);
          await window.__chiseloWaitForExportLayout(() => {
            const current = target.getBoundingClientRect();
            return [current.x, current.y, current.width, current.height];
          });
          const rect = target.getBoundingClientRect();
          return {
            x: rect.left + window.scrollX,
            y: rect.top + window.scrollY,
            width: Math.max(1, Math.ceil(rect.width || document.documentElement.scrollWidth || 1280)),
            height: Math.max(1, Math.ceil(rect.height || document.documentElement.scrollHeight || 720))
          };

          function exportPageNodes() {
            const candidates = [...document.querySelectorAll('\(pageSelector)')].filter(isExportPageCandidate);
            const candidateSet = new Set(candidates);
            return candidates.filter((node) => {
              let parent = node.parentElement;
              while (parent && parent !== document.body && parent !== document.documentElement) {
                if (candidateSet.has(parent)) return false;
                parent = parent.parentElement;
              }
              return true;
            });
          }

          function isExportPageCandidate(node) {
            if (!node || node === document.body || node === document.documentElement) return false;
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) <= 0.01) return false;
            const rect = node.getBoundingClientRect();
            return rect.width >= 240 && rect.height >= 160;
          }
        """
    }

    private static let collectEditableScript = #"""
    (() => {
      try {
      const ignoredTags = new Set(["SCRIPT", "STYLE", "META", "LINK", "TITLE", "HEAD", "NOSCRIPT", "TEMPLATE"]);
      const textTags = new Set(["A", "B", "BUTTON", "CAPTION", "CODE", "DD", "DT", "EM", "FIGCAPTION", "H1", "H2", "H3", "H4", "H5", "H6", "LABEL", "LEGEND", "LI", "P", "PRE", "SMALL", "SPAN", "STRONG", "TD", "TEXTAREA", "TH"]);
      const pageCandidates = exportPageNodes();
      const pageNodes = pageCandidates.length ? pageCandidates : [document.body || document.documentElement].filter(Boolean);
      let nextID = 2;

      function number(value, fallback = 0) {
        const parsed = parseFloat(value);
        return Number.isFinite(parsed) ? parsed : fallback;
      }

      function px(value, fallback = 0) {
        return number(value, fallback);
      }

      function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
      }

      function exportPageNodes() {
        const candidates = [...document.querySelectorAll("\#(pageSelector)")].filter(isExportPageCandidate);
        const candidateSet = new Set(candidates);
        return candidates.filter((node) => {
          let parent = node.parentElement;
          while (parent && parent !== document.body && parent !== document.documentElement) {
            if (candidateSet.has(parent)) return false;
            parent = parent.parentElement;
          }
          return true;
        });
      }

      function isExportPageCandidate(node) {
        if (!node || node === document.body || node === document.documentElement) return false;
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || number(style.opacity, 1) <= 0.01) return false;
        const rect = node.getBoundingClientRect();
        return rect.width >= 240 && rect.height >= 160;
      }

      function parseColor(value) {
        if (!value || value === "transparent") return { hex: null, alpha: 0 };
        const text = String(value).trim();
        const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
        if (hex) {
          const raw = hex[1].length === 3 ? hex[1].split("").map((part) => part + part).join("") : hex[1];
          return { hex: raw.toUpperCase(), alpha: 1 };
        }
        const match = text.match(/rgba?\(([^)]+)\)/i);
        if (!match) return { hex: null, alpha: 0 };
        const parts = match[1].split(/[, ]+/).filter(Boolean).map((part) => part.trim().replace("%", ""));
        if (parts.length < 3) return { hex: null, alpha: 0 };
        const r = clamp(Math.round(number(parts[0])), 0, 255);
        const g = clamp(Math.round(number(parts[1])), 0, 255);
        const b = clamp(Math.round(number(parts[2])), 0, 255);
        const alpha = parts.length >= 4 ? clamp(number(parts[3], 1), 0, 1) : 1;
        const rgbHex = [r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("").toUpperCase();
        return { hex: rgbHex, alpha };
      }

      function splitTopLevel(value, delimiter = ",") {
        const parts = [];
        let current = "";
        let depth = 0;
        let quote = "";
        for (const char of String(value || "")) {
          if (quote) {
            current += char;
            if (char === quote) quote = "";
            continue;
          }
          if (char === "\"" || char === "'") {
            quote = char;
            current += char;
            continue;
          }
          if (char === "(") depth += 1;
          if (char === ")") depth = Math.max(0, depth - 1);
          if (char === delimiter && depth === 0) {
            parts.push(current.trim());
            current = "";
          } else {
            current += char;
          }
        }
        if (current.trim()) parts.push(current.trim());
        return parts;
      }

      function parseGradient(value) {
        const source = String(value || "");
        const match = source.match(/linear-gradient\((.*)\)/i);
        if (!match) return null;
        const parts = splitTopLevel(match[1]);
        if (parts.length < 2) return null;

        let angle = 90;
        let stopParts = parts;
        const first = parts[0].toLowerCase();
        if (first.includes("deg")) {
          angle = number(first, 90);
          stopParts = parts.slice(1);
        } else if (first.startsWith("to ")) {
          const direction = first.replace(/^to\s+/, "").trim();
          if (direction === "right") angle = 90;
          else if (direction === "left") angle = 270;
          else if (direction === "bottom") angle = 180;
          else if (direction === "top") angle = 0;
          else if (direction.includes("right") && direction.includes("bottom")) angle = 135;
          else if (direction.includes("left") && direction.includes("bottom")) angle = 225;
          else if (direction.includes("right") && direction.includes("top")) angle = 45;
          else if (direction.includes("left") && direction.includes("top")) angle = 315;
          stopParts = parts.slice(1);
        }

        const rawStops = stopParts.map((part, index) => {
          const colorMatch = part.match(/(rgba?\([^)]+\)|#[0-9a-f]{3,8}|[a-z]+)\s*(.*)$/i);
          if (!colorMatch) return null;
          const color = parseColor(colorMatch[1]);
          if (!color.hex) return null;
          const positionText = colorMatch[2] || "";
          const percent = positionText.match(/(-?\d+(?:\.\d+)?)%/);
          const fallback = stopParts.length <= 1 ? 0 : index / (stopParts.length - 1);
          return {
            color: color.hex,
            alpha: color.alpha,
            position: percent ? clamp(number(percent[1]) / 100, 0, 1) : fallback
          };
        }).filter(Boolean);

        if (rawStops.length < 2) return null;
        return { angle, stops: rawStops };
      }

      function parseShadow(value) {
        if (!value || value === "none") return null;
        const first = splitTopLevel(value)[0];
        if (!first || first.includes("inset")) return null;
        const colorMatch = first.match(/rgba?\([^)]+\)|#[0-9a-f]{3,8}/i);
        const color = parseColor(colorMatch ? colorMatch[0] : "rgba(0,0,0,.25)");
        const lengths = first
          .replace(colorMatch ? colorMatch[0] : "", "")
          .trim()
          .split(/\s+/)
          .map((part) => number(part))
          .filter(Number.isFinite);
        if (lengths.length < 2 || !color.hex || color.alpha <= 0.01) return null;
        const offsetX = lengths[0];
        const offsetY = lengths[1];
        const blur = Math.max(0, lengths[2] || 0);
        const distance = Math.sqrt(offsetX * offsetX + offsetY * offsetY);
        const angle = ((Math.atan2(offsetY, offsetX) * 180 / Math.PI) + 360) % 360;
        return {
          color: color.hex,
          alpha: color.alpha,
          blur,
          distance,
          angle
        };
      }

      function textOf(element) {
        if (element.closest?.("svg")) return "";
        const value = (element.innerText || element.textContent || "").replace(/\u00a0/g, " ");
        return value.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n").trim();
      }

      function isVisible(element, pageRect) {
        if (!element || ignoredTags.has(element.tagName)) return false;
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden" || number(style.opacity, 1) <= 0.01) return false;
        const rect = element.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return false;
        return rect.right >= pageRect.left && rect.left <= pageRect.right && rect.bottom >= pageRect.top && rect.top <= pageRect.bottom;
      }

      function hasVisibleTextChild(element, pageRect) {
        return [...element.children].some((child) => isVisible(child, pageRect) && textOf(child).length > 0);
      }

      function rotationDegrees(transform) {
        if (!transform || transform === "none") return 0;
        const matrix = transform.match(/matrix\(([^)]+)\)/);
        if (matrix) {
          const parts = matrix[1].split(",").map((part) => number(part));
          if (parts.length >= 2) return Math.atan2(parts[1], parts[0]) * 180 / Math.PI;
        }
        const matrix3d = transform.match(/matrix3d\(([^)]+)\)/);
        if (matrix3d) {
          const parts = matrix3d[1].split(",").map((part) => number(part));
          if (parts.length >= 2) return Math.atan2(parts[1], parts[0]) * 180 / Math.PI;
        }
        return 0;
      }

      function safeName(element, kind) {
        const className = element.getAttribute?.("class") || "";
        return element.id || element.getAttribute("aria-label") || element.getAttribute("alt") || className || kind;
      }

      function svgDataURL(element) {
        const source = new XMLSerializer().serializeToString(element);
        const bytes = new TextEncoder().encode(source);
        let binary = "";
        for (const byte of bytes) binary += String.fromCharCode(byte);
        return `data:image/svg+xml;base64,${btoa(binary)}`;
      }

      function imageSource(element) {
        const current = element.currentSrc || element.src || element.getAttribute("src") || "";
        if (current) return current;
        const marked = element.getAttribute("data-chiselo-safe-url-src") || "";
        const separator = marked.indexOf(":");
        return separator >= 0 ? marked.slice(separator + 1) : marked;
      }

      function normalizedRect(element, pageRect) {
        const rect = element.getBoundingClientRect();
        return {
          x: Math.round((rect.left - pageRect.left) * 1000) / 1000,
          y: Math.round((rect.top - pageRect.top) * 1000) / 1000,
          width: Math.round(rect.width * 1000) / 1000,
          height: Math.round(rect.height * 1000) / 1000
        };
      }

      function baseObject(element, pageRect, kind) {
        const style = getComputedStyle(element);
        const rect = normalizedRect(element, pageRect);
        const fill = parseColor(style.backgroundColor);
        const gradient = parseGradient(style.backgroundImage);
        const border = parseColor(style.borderTopColor || style.borderColor);
        const fontColor = parseColor(style.color);
        const shadow = parseShadow(style.boxShadow);
        const family = (style.fontFamily || "Arial").split(",")[0].replace(/^["']|["']$/g, "") || "Arial";
        return {
          id: nextID++,
          kind,
          tag: element.tagName.toLowerCase(),
          name: safeName(element, kind),
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          rotate: rotationDegrees(style.transform),
          opacity: clamp(number(style.opacity, 1), 0, 1),
          text: null,
          imageSource: null,
          fillColor: fill.hex,
          fillAlpha: fill.alpha,
          fillGradient: gradient,
          borderColor: border.hex,
          borderAlpha: border.alpha,
          borderWidth: Math.max(px(style.borderTopWidth), px(style.borderRightWidth), px(style.borderBottomWidth), px(style.borderLeftWidth)),
          radius: Math.max(px(style.borderTopLeftRadius), px(style.borderTopRightRadius), px(style.borderBottomLeftRadius), px(style.borderBottomRightRadius)),
          shadowColor: shadow?.color || null,
          shadowAlpha: shadow?.alpha || 0,
          shadowBlur: shadow?.blur || 0,
          shadowDistance: shadow?.distance || 0,
          shadowAngle: shadow?.angle || 0,
          paddingLeft: px(style.paddingLeft),
          paddingTop: px(style.paddingTop),
          paddingRight: px(style.paddingRight),
          paddingBottom: px(style.paddingBottom),
          fontFamily: family,
          fontSize: px(style.fontSize, 16),
          fontWeight: style.fontWeight || "400",
          fontStyle: style.fontStyle || "normal",
          textColor: fontColor.hex || "111111",
          textAlpha: fontColor.alpha || 1,
          textAlign: style.textAlign || "left",
          lineHeight: style.lineHeight === "normal" ? px(style.fontSize, 16) * 1.2 : px(style.lineHeight, px(style.fontSize, 16) * 1.2)
        };
      }

      function hasVisualBox(element) {
        const style = getComputedStyle(element);
        const fill = parseColor(style.backgroundColor);
        const gradient = parseGradient(style.backgroundImage);
        const shadow = parseShadow(style.boxShadow);
        const borderWidth = Math.max(px(style.borderTopWidth), px(style.borderRightWidth), px(style.borderBottomWidth), px(style.borderLeftWidth));
        return fill.alpha > 0.01 || Boolean(gradient) || Boolean(shadow) || borderWidth > 0.2;
      }

      function shouldEmitText(element, pageRect, text) {
        if (!text || text.length === 0) return false;
        if (text.length > 1200) return false;
        if (textTags.has(element.tagName)) return true;
        return !hasVisibleTextChild(element, pageRect);
      }

      function cssContentText(value, element) {
        if (!value || value === "normal" || value === "none") return "";
        const pieces = splitTopLevel(String(value), " ");
        const text = pieces.map((piece) => {
          const attr = piece.match(/^attr\(([^)]+)\)$/i);
          if (attr) return element.getAttribute(attr[1].trim()) || "";
          if ((piece.startsWith("\"") && piece.endsWith("\"")) || (piece.startsWith("'") && piece.endsWith("'"))) {
            return piece.slice(1, -1).replace(/\\A/gi, "\n").replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
          }
          return "";
        }).join("");
        return text.replace(/\u00a0/g, " ").trim();
      }

      function pseudoRect(element, pageRect, style, text, pseudo) {
        const parent = element.getBoundingClientRect();
        const fontSize = px(style.fontSize, 16);
        const paddingX = px(style.paddingLeft) + px(style.paddingRight);
        const paddingY = px(style.paddingTop) + px(style.paddingBottom);
        const width = style.width === "auto" || !style.width
          ? Math.max(6, Math.min(parent.width, text ? text.length * fontSize * 0.62 + paddingX : parent.width))
          : Math.max(1, px(style.width, parent.width));
        const lineHeight = style.lineHeight === "normal" ? fontSize * 1.2 : px(style.lineHeight, fontSize * 1.2);
        const height = style.height === "auto" || !style.height
          ? Math.max(6, text ? lineHeight + paddingY : Math.min(parent.height, lineHeight + paddingY))
          : Math.max(1, px(style.height, parent.height));
        let left = parent.left;
        let top = parent.top;

        if (style.position === "absolute" || style.position === "fixed") {
          if (style.left !== "auto") left = parent.left + px(style.left);
          else if (style.right !== "auto") left = parent.right - px(style.right) - width;
          else if (pseudo === "::after") left = parent.right - width;

          if (style.top !== "auto") top = parent.top + px(style.top);
          else if (style.bottom !== "auto") top = parent.bottom - px(style.bottom) - height;
        } else if (pseudo === "::after") {
          left = Math.max(parent.left, parent.right - width);
        }

        return {
          x: Math.round((left - pageRect.left) * 1000) / 1000,
          y: Math.round((top - pageRect.top) * 1000) / 1000,
          width: Math.round(width * 1000) / 1000,
          height: Math.round(height * 1000) / 1000
        };
      }

      function pseudoObject(element, pageRect, pseudo) {
        const style = getComputedStyle(element, pseudo);
        if (!style || style.display === "none" || style.visibility === "hidden" || number(style.opacity, 1) <= 0.01) return null;
        const text = cssContentText(style.content, element);
        const fill = parseColor(style.backgroundColor);
        const gradient = parseGradient(style.backgroundImage);
        const border = parseColor(style.borderTopColor || style.borderColor);
        const fontColor = parseColor(style.color);
        const shadow = parseShadow(style.boxShadow);
        const borderWidth = Math.max(px(style.borderTopWidth), px(style.borderRightWidth), px(style.borderBottomWidth), px(style.borderLeftWidth));
        const hasBox = fill.alpha > 0.01 || Boolean(gradient) || borderWidth > 0.2 || Boolean(shadow);
        if (!text && !hasBox) return null;

        const rect = pseudoRect(element, pageRect, style, text, pseudo);
        if (rect.width < 1 || rect.height < 1) return null;
        const family = (style.fontFamily || "Arial").split(",")[0].replace(/^["']|["']$/g, "") || "Arial";
        return {
          id: nextID++,
          kind: text ? "text" : "shape",
          tag: pseudo,
          name: `${safeName(element, "pseudo")} ${pseudo}`,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          rotate: rotationDegrees(style.transform),
          opacity: clamp(number(style.opacity, 1), 0, 1),
          text: text || null,
          imageSource: null,
          fillColor: fill.hex,
          fillAlpha: fill.alpha,
          fillGradient: gradient,
          borderColor: border.hex,
          borderAlpha: border.alpha,
          borderWidth,
          radius: Math.max(px(style.borderTopLeftRadius), px(style.borderTopRightRadius), px(style.borderBottomLeftRadius), px(style.borderBottomRightRadius)),
          shadowColor: shadow?.color || null,
          shadowAlpha: shadow?.alpha || 0,
          shadowBlur: shadow?.blur || 0,
          shadowDistance: shadow?.distance || 0,
          shadowAngle: shadow?.angle || 0,
          paddingLeft: px(style.paddingLeft),
          paddingTop: px(style.paddingTop),
          paddingRight: px(style.paddingRight),
          paddingBottom: px(style.paddingBottom),
          fontFamily: family,
          fontSize: px(style.fontSize, 16),
          fontWeight: style.fontWeight || "400",
          fontStyle: style.fontStyle || "normal",
          textColor: fontColor.hex || "111111",
          textAlpha: fontColor.alpha || 1,
          textAlign: style.textAlign || "left",
          lineHeight: style.lineHeight === "normal" ? px(style.fontSize, 16) * 1.2 : px(style.lineHeight, px(style.fontSize, 16) * 1.2)
        };
      }

      const pages = pageNodes.map((page, pageIndex) => {
        const pageRect = page.getBoundingClientRect();
        const pageStyle = getComputedStyle(page);
        const pageFill = parseColor(pageStyle.backgroundColor);
        const pageGradient = parseGradient(pageStyle.backgroundImage);
        const width = Math.max(1, Math.ceil(pageRect.width || page.scrollWidth || document.documentElement.scrollWidth || 1280));
        const height = Math.max(1, Math.ceil(pageRect.height || page.scrollHeight || document.documentElement.scrollHeight || 720));
        const objects = [];

        for (const element of page.querySelectorAll("*")) {
          if (!isVisible(element, pageRect)) continue;
          const tag = element.tagName;
          const tagUpper = tag.toUpperCase();
          if (element.closest?.("svg") && tagUpper !== "SVG") continue;
          const text = textOf(element);
          const emitText = shouldEmitText(element, pageRect, text);

          if (tagUpper === "SVG") {
            const object = baseObject(element, pageRect, "image");
            object.imageSource = svgDataURL(element);
            object.text = element.getAttribute("aria-label") || "";
            objects.push(object);
            continue;
          }

          if (tagUpper === "IMG") {
            const object = baseObject(element, pageRect, "image");
            object.imageSource = imageSource(element);
            object.text = element.alt || "";
            objects.push(object);
            continue;
          }

          if (hasVisualBox(element) && !emitText) {
            objects.push(baseObject(element, pageRect, "shape"));
          }

          if (emitText) {
            const object = baseObject(element, pageRect, "text");
            object.text = text;
            objects.push(object);
          }

          for (const pseudo of ["::before", "::after"]) {
            const object = pseudoObject(element, pageRect, pseudo);
            if (object) objects.push(object);
          }
        }

        return {
          index: pageIndex + 1,
          width,
          height,
          backgroundColor: pageFill.hex || "FFFFFF",
          backgroundAlpha: pageFill.alpha || 1,
          backgroundGradient: pageGradient,
          objects
        };
      });

      return JSON.stringify({ ok: true, pages });
      } catch (error) {
        return JSON.stringify({
          ok: false,
          message: String(error && error.message || error),
          stack: String(error && error.stack || "")
        });
      }
    })();
    """#

    private static func contentTypesXML(slideCount: Int) -> String {
        let slideOverrides = (1...slideCount)
            .map { "<Override PartName=\"/ppt/slides/slide\($0).xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>" }
            .joined()
        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Default Extension="xml" ContentType="application/xml"/>
          <Default Extension="png" ContentType="image/png"/>
          <Default Extension="jpg" ContentType="image/jpeg"/>
          <Default Extension="jpeg" ContentType="image/jpeg"/>
          <Default Extension="gif" ContentType="image/gif"/>
          <Default Extension="svg" ContentType="image/svg+xml"/>
          <Default Extension="webp" ContentType="image/webp"/>
          <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
          <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
          <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
          <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
          <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
          <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
          \(slideOverrides)
        </Types>
        """
    }

    private static func packageRelsXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
          <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
        </Relationships>
        """
    }

    private static func corePropsXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
          <dc:title>Chiselo Export</dc:title>
          <dc:creator>Chiselo</dc:creator>
        </cp:coreProperties>
        """
    }

    private static func appPropsXML(slideCount: Int) -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
          <Application>Chiselo</Application>
          <Slides>\(slideCount)</Slides>
        </Properties>
        """
    }

    private static func presentationXML(slideCount: Int, widthEMU: Int64, heightEMU: Int64) -> String {
        let slideIds = (1...slideCount)
            .map { "<p:sldId id=\"\(255 + $0)\" r:id=\"rId\($0)\"/>" }
            .joined()
        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
          <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId\(slideCount + 1)"/></p:sldMasterIdLst>
          <p:sldIdLst>\(slideIds)</p:sldIdLst>
          <p:sldSz cx="\(widthEMU)" cy="\(heightEMU)"/>
          <p:notesSz cx="6858000" cy="9144000"/>
        </p:presentation>
        """
    }

    private static func presentationRelsXML(slideCount: Int) -> String {
        ("""
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        """ + (1...slideCount)
            .map { "  <Relationship Id=\"rId\($0)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide\($0).xml\"/>" }
            .joined(separator: "\n") + "\n  <Relationship Id=\"rId\(slideCount + 1)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster\" Target=\"slideMasters/slideMaster1.xml\"/>\n</Relationships>")
    }

    private static func slideRelsXML(index: Int) -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/slide\(index).png"/>
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
        </Relationships>
        """
    }

    private static func editableSlideRelsXML(imageRelationships: [EditableImageRelationship]) -> String {
        let imageRels = imageRelationships
            .map { "  <Relationship Id=\"\($0.relationshipID)\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"\($0.target)\"/>" }
            .joined(separator: "\n")

        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
        \(imageRels.isEmpty ? "" : "\n\(imageRels)")
        </Relationships>
        """
    }

    private static func editableSlideXML(page: EditablePage, widthEMU: Int64, heightEMU: Int64, imageRelationships: [EditableImageRelationship]) -> String {
        let relationshipByObjectID = Dictionary(uniqueKeysWithValues: imageRelationships.map { ($0.objectID, $0.relationshipID) })
        let objectXML = page.objects.enumerated().compactMap { offset, object in
            editableObjectXML(
                object,
                shapeID: offset + 2,
                page: page,
                widthEMU: widthEMU,
                heightEMU: heightEMU,
                imageRelationshipID: relationshipByObjectID[object.id]
            )
        }.joined(separator: "\n")

        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
          <p:cSld>
            <p:bg>
              <p:bgPr>\(backgroundFillXML(page))</p:bgPr>
            </p:bg>
            <p:spTree>
              <p:nvGrpSpPr>
                <p:cNvPr id="1" name=""/>
                <p:cNvGrpSpPr/>
                <p:nvPr/>
              </p:nvGrpSpPr>
              <p:grpSpPr>
                <a:xfrm>
                  <a:off x="0" y="0"/>
                  <a:ext cx="0" cy="0"/>
                  <a:chOff x="0" y="0"/>
                  <a:chExt cx="0" cy="0"/>
                </a:xfrm>
              </p:grpSpPr>
        \(objectXML)
            </p:spTree>
          </p:cSld>
          <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
        </p:sld>
        """
    }

    private static func editableObjectXML(
        _ object: EditableObject,
        shapeID: Int,
        page: EditablePage,
        widthEMU: Int64,
        heightEMU: Int64,
        imageRelationshipID: String?
    ) -> String? {
        guard object.width > 0.5, object.height > 0.5 else { return nil }

        switch object.kind {
        case "image":
            guard let imageRelationshipID else { return nil }
            return imageXML(object, shapeID: shapeID, page: page, widthEMU: widthEMU, heightEMU: heightEMU, relationshipID: imageRelationshipID)
        case "text":
            guard let text = object.text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
            return textShapeXML(object, shapeID: shapeID, page: page, widthEMU: widthEMU, heightEMU: heightEMU, text: text)
        default:
            return shapeXML(object, shapeID: shapeID, page: page, widthEMU: widthEMU, heightEMU: heightEMU)
        }
    }

    private static func shapeXML(_ object: EditableObject, shapeID: Int, page: EditablePage, widthEMU: Int64, heightEMU: Int64) -> String {
        let name = xmlEscape(object.name ?? "Shape \(shapeID)")
        return """
              <p:sp>
                <p:nvSpPr>
                  <p:cNvPr id="\(shapeID)" name="\(name)"/>
                  <p:cNvSpPr/>
                  <p:nvPr/>
                </p:nvSpPr>
                \(shapePropertiesXML(object, page: page, widthEMU: widthEMU, heightEMU: heightEMU))
              </p:sp>
        """
    }

    private static func textShapeXML(_ object: EditableObject, shapeID: Int, page: EditablePage, widthEMU: Int64, heightEMU: Int64, text: String) -> String {
        let name = xmlEscape(object.name ?? "Text \(shapeID)")
        return """
              <p:sp>
                <p:nvSpPr>
                  <p:cNvPr id="\(shapeID)" name="\(name)"/>
                  <p:cNvSpPr txBox="1"/>
                  <p:nvPr/>
                </p:nvSpPr>
                \(shapePropertiesXML(object, page: page, widthEMU: widthEMU, heightEMU: heightEMU))
                \(textBodyXML(object, page: page, widthEMU: widthEMU, heightEMU: heightEMU, text: text))
              </p:sp>
        """
    }

    private static func imageXML(_ object: EditableObject, shapeID: Int, page: EditablePage, widthEMU: Int64, heightEMU: Int64, relationshipID: String) -> String {
        let name = xmlEscape(object.name ?? "Image \(shapeID)")
        return """
              <p:pic>
                <p:nvPicPr>
                  <p:cNvPr id="\(shapeID)" name="\(name)"/>
                  <p:cNvPicPr/>
                  <p:nvPr/>
                </p:nvPicPr>
                <p:blipFill>
                  <a:blip r:embed="\(relationshipID)"/>
                  <a:stretch><a:fillRect/></a:stretch>
                </p:blipFill>
                <p:spPr>
                  \(transformXML(object, page: page, widthEMU: widthEMU, heightEMU: heightEMU))
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                  \(lineXML(color: object.borderColor, alpha: object.borderAlpha * object.opacity, width: object.borderWidth))
                  \(effectXML(object))
                </p:spPr>
              </p:pic>
        """
    }

    private static func shapePropertiesXML(_ object: EditableObject, page: EditablePage, widthEMU: Int64, heightEMU: Int64) -> String {
        """
                <p:spPr>
                  \(transformXML(object, page: page, widthEMU: widthEMU, heightEMU: heightEMU))
                  \(presetGeometryXML(for: object))
                  \(fillXML(color: object.fillColor, alpha: object.fillAlpha * object.opacity, gradient: object.fillGradient, opacity: object.opacity))
                  \(lineXML(color: object.borderColor, alpha: object.borderAlpha * object.opacity, width: object.borderWidth))
                  \(effectXML(object))
                </p:spPr>
        """
    }

    private static func transformXML(_ object: EditableObject, page: EditablePage, widthEMU: Int64, heightEMU: Int64) -> String {
        let x = scaledEMU(object.x, source: page.width, target: widthEMU)
        let y = scaledEMU(object.y, source: page.height, target: heightEMU)
        let width = max(1, scaledEMU(object.width, source: page.width, target: widthEMU))
        let height = max(1, scaledEMU(object.height, source: page.height, target: heightEMU))
        let rotation = Int((object.rotate * 60_000).rounded())
        let rotationAttribute = abs(rotation) > 0 ? " rot=\"\(rotation)\"" : ""

        return """
                  <a:xfrm\(rotationAttribute)>
                    <a:off x="\(x)" y="\(y)"/>
                    <a:ext cx="\(width)" cy="\(height)"/>
                  </a:xfrm>
        """
    }

    private static func textBodyXML(_ object: EditableObject, page: EditablePage, widthEMU: Int64, heightEMU: Int64, text: String) -> String {
        let alignment = pptAlignment(object.textAlign)
        let fontSize = max(100, Int((object.fontSize * 75).rounded()))
        let lineHeight = max(100, Int((object.lineHeight * 75).rounded()))
        let weight = Int(object.fontWeight?.trimmingCharacters(in: .letters.inverted) ?? "") ?? (object.fontWeight?.lowercased() == "bold" ? 700 : 400)
        let boldAttribute = weight >= 600 ? " b=\"1\"" : ""
        let italicAttribute = object.fontStyle?.lowercased().contains("italic") == true ? " i=\"1\"" : ""
        let family = xmlEscape(object.fontFamily?.isEmpty == false ? object.fontFamily! : "Arial")
        let textFill = solidFillXML(color: object.textColor ?? "111111", alpha: object.textAlpha * object.opacity)
        let paragraphs = text.components(separatedBy: .newlines)
            .map { line -> String in
                let safeLine = xmlEscape(line)
                return """
                    <a:p>
                      <a:pPr algn="\(alignment)"><a:lnSpc><a:spcPts val="\(lineHeight)"/></a:lnSpc></a:pPr>
                      <a:r>
                        <a:rPr lang="zh-CN" sz="\(fontSize)"\(boldAttribute)\(italicAttribute)>
                          \(textFill)
                          <a:latin typeface="\(family)"/>
                          <a:ea typeface="\(family)"/>
                        </a:rPr>
                        <a:t>\(safeLine)</a:t>
                      </a:r>
                    </a:p>
                """
            }
            .joined(separator: "\n")

        return """
                <p:txBody>
                  <a:bodyPr wrap="square" anchor="t" \(textInsetAttributes(object, page: page, widthEMU: widthEMU, heightEMU: heightEMU))/>\n                  <a:lstStyle/>
        \(paragraphs)
                </p:txBody>
        """
    }

    private static func textInsetAttributes(_ object: EditableObject, page: EditablePage, widthEMU: Int64, heightEMU: Int64) -> String {
        let left = max(0, scaledEMU(object.paddingLeft, source: page.width, target: widthEMU))
        let top = max(0, scaledEMU(object.paddingTop, source: page.height, target: heightEMU))
        let right = max(0, scaledEMU(object.paddingRight, source: page.width, target: widthEMU))
        let bottom = max(0, scaledEMU(object.paddingBottom, source: page.height, target: heightEMU))
        return "lIns=\"\(left)\" tIns=\"\(top)\" rIns=\"\(right)\" bIns=\"\(bottom)\""
    }

    private static func shapePreset(for object: EditableObject) -> String {
        let shortestSide = max(1, min(object.width, object.height))
        let aspectDelta = abs(object.width - object.height) / shortestSide
        if object.radius >= shortestSide * 0.45, aspectDelta < 0.2 {
            return "ellipse"
        }
        if object.radius > 2 {
            return "roundRect"
        }
        return "rect"
    }

    private static func presetGeometryXML(for object: EditableObject) -> String {
        let preset = shapePreset(for: object)
        guard preset == "roundRect" else {
            return "<a:prstGeom prst=\"\(preset)\"><a:avLst/></a:prstGeom>"
        }

        let shortestSide = max(1, min(object.width, object.height))
        let adjustment = min(50_000, max(1_000, Int(((object.radius / shortestSide) * 100_000).rounded())))
        return """
                  <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val \(adjustment)"/></a:avLst></a:prstGeom>
        """
    }

    private static func backgroundFillXML(_ page: EditablePage) -> String {
        if let gradient = gradientFillXML(page.backgroundGradient, opacity: 1) {
            return gradient
        }
        return solidFillXML(color: page.backgroundColor ?? "FFFFFF", alpha: page.backgroundAlpha)
    }

    private static func fillXML(color: String?, alpha: Double, gradient: EditableGradient?, opacity: Double) -> String {
        if let gradient = gradientFillXML(gradient, opacity: opacity) {
            return gradient
        }

        guard alpha > 0.01, let color = normalizedHexColor(color) else {
            return "<a:noFill/>"
        }
        return solidFillXML(color: color, alpha: alpha)
    }

    private static func gradientFillXML(_ gradient: EditableGradient?, opacity: Double) -> String? {
        guard let gradient, gradient.stops.count >= 2 else { return nil }
        let stops = gradient.stops
            .sorted { $0.position < $1.position }
            .compactMap { stop -> String? in
                guard let color = normalizedHexColor(stop.color) else { return nil }
                let alphaValue = Int((clamp(stop.alpha * opacity) * 100_000).rounded())
                let alphaXML = alphaValue < 100_000 ? "<a:alpha val=\"\(alphaValue)\"/>" : ""
                let position = Int((clamp(stop.position) * 100_000).rounded())
                return "<a:gs pos=\"\(position)\"><a:srgbClr val=\"\(color)\">\(alphaXML)</a:srgbClr></a:gs>"
            }
            .joined()

        guard !stops.isEmpty else { return nil }
        let angle = Int(((450 - gradient.angle).truncatingRemainder(dividingBy: 360) * 60_000).rounded())
        return """
                  <a:gradFill rotWithShape="1"><a:gsLst>\(stops)</a:gsLst><a:lin ang="\(angle)" scaled="1"/></a:gradFill>
        """
    }

    private static func effectXML(_ object: EditableObject) -> String {
        guard object.shadowBlur > 0.1 || object.shadowDistance > 0.1,
              object.shadowAlpha > 0.01,
              let color = normalizedHexColor(object.shadowColor) else {
            return ""
        }

        let blur = max(1, Int((object.shadowBlur * emuPerPixel).rounded()))
        let distance = max(0, Int((object.shadowDistance * emuPerPixel).rounded()))
        let direction = Int((object.shadowAngle * 60_000).rounded())
        let alphaValue = Int((clamp(object.shadowAlpha * object.opacity) * 100_000).rounded())
        let alphaXML = alphaValue < 100_000 ? "<a:alpha val=\"\(alphaValue)\"/>" : ""

        return """
                  <a:effectLst><a:outerShdw blurRad="\(blur)" dist="\(distance)" dir="\(direction)" algn="ctr" rotWithShape="0"><a:srgbClr val="\(color)">\(alphaXML)</a:srgbClr></a:outerShdw></a:effectLst>
        """
    }

    private static func lineXML(color: String?, alpha: Double, width: Double) -> String {
        guard width > 0.1, alpha > 0.01, let color = normalizedHexColor(color) else {
            return "<a:ln><a:noFill/></a:ln>"
        }

        let lineWidth = max(1, Int((width * emuPerPixel).rounded()))
        return """
                  <a:ln w="\(lineWidth)">\(solidFillXML(color: color, alpha: alpha))</a:ln>
        """
    }

    private static func solidFillXML(color: String, alpha: Double) -> String {
        let hex = normalizedHexColor(color) ?? "FFFFFF"
        let alphaValue = Int((clamp(alpha) * 100_000).rounded())
        let alphaXML = alphaValue < 100_000 ? "<a:alpha val=\"\(alphaValue)\"/>" : ""
        return "<a:solidFill><a:srgbClr val=\"\(hex)\">\(alphaXML)</a:srgbClr></a:solidFill>"
    }

    private static func pptAlignment(_ value: String?) -> String {
        switch value?.lowercased() {
        case "center", "-webkit-center":
            return "ctr"
        case "right", "end", "-webkit-right":
            return "r"
        case "justify":
            return "just"
        default:
            return "l"
        }
    }

    private static func scaledEMU(_ value: Double, source: Double, target: Int64) -> Int64 {
        guard source > 0 else { return Int64((value * emuPerPixel).rounded()) }
        return Int64(((value / source) * Double(target)).rounded())
    }

    private static func normalizedHexColor(_ value: String?) -> String? {
        guard var value else { return nil }
        value = value.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
        if value.count == 3 {
            value = value.map { "\($0)\($0)" }.joined()
        }
        guard value.count == 6, value.allSatisfy({ $0.isHexDigit }) else { return nil }
        return value.uppercased()
    }

    private static func clamp(_ value: Double) -> Double {
        max(0, min(1, value))
    }

    static func xmlEscape(_ value: String) -> String {
        value.unicodeScalars.map { scalar -> String in
            switch scalar.value {
            case 0x9, 0xA, 0xD, 0x20...0xD7FF, 0xE000...0xFFFD, 0x10000...0x10FFFF:
                return String(scalar)
            default:
                return "\u{FFFD}"
            }
        }.joined()
        .replacingOccurrences(of: "&", with: "&amp;")
        .replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;")
        .replacingOccurrences(of: "\"", with: "&quot;")
        .replacingOccurrences(of: "'", with: "&apos;")
    }

    private static func imagePayload(for source: String, baseURL: URL?) -> ImagePayload? {
        if source.lowercased().hasPrefix("data:") {
            guard source.count <= 70_000_000 else { return nil }
            return dataURLImagePayload(source)
        }

        guard let baseURL, baseURL.isFileURL,
              let url = URL(string: source, relativeTo: baseURL)?.absoluteURL else {
            return nil
        }

        let normalizedURL: URL
        if url.scheme?.lowercased() == "chiselo-resource" {
            guard let fileURL = SafeExportResourceHandler(baseDirectory: baseURL).fileURL(for: url) else {
                return nil
            }
            normalizedURL = fileURL
        } else {
            guard url.isFileURL else { return nil }
            normalizedURL = url.standardizedFileURL.resolvingSymlinksInPath()
        }
        let normalizedBasePath = baseURL.standardizedFileURL.resolvingSymlinksInPath().path
        guard normalizedBasePath == "/" || normalizedURL.path.hasPrefix(normalizedBasePath + "/") else { return nil }

        guard let values = try? normalizedURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
              values.isRegularFile == true,
              let fileSize = values.fileSize,
              fileSize <= 50_000_000,
              let data = try? Data(contentsOf: normalizedURL) else {
            return nil
        }

        return pptCompatibleImagePayload(data: data)
    }

    static func dataURLImagePayload(_ source: String) -> ImagePayload? {
        guard let commaIndex = source.firstIndex(of: ",") else { return nil }
        let metadataStart = source.index(source.startIndex, offsetBy: 5)
        let metadata = String(source[metadataStart..<commaIndex]).lowercased()
        let payload = String(source[source.index(after: commaIndex)...])

        let data: Data?
        if metadata.contains(";base64") {
            data = Data(base64Encoded: payload)
        } else {
            data = payload.removingPercentEncoding?.data(using: .utf8)
        }

        guard let data else { return nil }
        return pptCompatibleImagePayload(data: data)
    }

    static func pptCompatibleImagePayload(data: Data) -> ImagePayload? {
        guard data.count <= 50_000_000 else { return nil }
        if looksLikeSVG(data: data) {
            return safeSVGImagePayload(data)
        }

        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let typeIdentifier = CGImageSourceGetType(source),
              let imageType = UTType(typeIdentifier as String),
              imageType.conforms(to: .image) else {
            return nil
        }

        if imageType.conforms(to: .svg) {
            return safeSVGImagePayload(data)
        }

        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let pixelWidth = properties[kCGImagePropertyPixelWidth] as? Int,
              let pixelHeight = properties[kCGImagePropertyPixelHeight] as? Int,
              pixelWidth > 0, pixelHeight > 0,
              pixelWidth <= 50_000, pixelHeight <= 50_000,
              pixelWidth <= 100_000_000 / pixelHeight,
              CGImageSourceCreateImageAtIndex(source, 0, nil) != nil else {
            return nil
        }

        let detectedExtension = imageType.preferredFilenameExtension?.lowercased()
        if ["png", "jpg", "jpeg", "gif"].contains(detectedExtension ?? "") {
            return ImagePayload(
                data: data,
                fileExtension: detectedExtension == "jpeg" ? "jpg" : (detectedExtension ?? "png")
            )
        }

        guard let pngData = rasterizedPNG(from: data) else { return nil }
        return ImagePayload(data: pngData, fileExtension: "png")
    }

    private static func looksLikeSVG(data: Data) -> Bool {
        String(decoding: data.prefix(2_048), as: UTF8.self)
            .lowercased()
            .contains("<svg")
    }

    static func safeSVGImagePayload(_ data: Data) -> ImagePayload? {
        guard data.count <= 5_000_000 else { return nil }
        let parser = XMLParser(data: data)
        let validator = SVGPayloadValidator()
        parser.delegate = validator
        parser.shouldProcessNamespaces = true
        parser.shouldResolveExternalEntities = false
        guard parser.parse(), validator.isValid else { return nil }

        guard let image = NSImage(data: data),
              image.size.width.isFinite, image.size.height.isFinite,
              image.size.width > 0, image.size.height > 0,
              image.size.width <= 50_000, image.size.height <= 50_000,
              image.size.width <= 100_000_000 / image.size.height else {
            return nil
        }

        guard let pngData = rasterizedPNG(from: data) else { return nil }
        return ImagePayload(data: pngData, fileExtension: "png")
    }

    private static func rasterizedPNG(from data: Data) -> Data? {
        guard let image = NSImage(data: data),
              image.size.width.isFinite, image.size.height.isFinite,
              image.size.width > 0, image.size.height > 0 else {
            return nil
        }
        let scale = min(2, 2400 / max(image.size.width, image.size.height))
        let pixelsWide = max(1, Int((image.size.width * scale).rounded()))
        let pixelsHigh = max(1, Int((image.size.height * scale).rounded()))

        guard let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: pixelsWide,
            pixelsHigh: pixelsHigh,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else {
            return nil
        }

        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        NSColor.clear.setFill()
        NSRect(x: 0, y: 0, width: CGFloat(pixelsWide), height: CGFloat(pixelsHigh)).fill()
        image.draw(
            in: NSRect(x: 0, y: 0, width: CGFloat(pixelsWide), height: CGFloat(pixelsHigh)),
            from: NSRect(origin: .zero, size: image.size),
            operation: .sourceOver,
            fraction: 1
        )
        NSGraphicsContext.restoreGraphicsState()

        return bitmap.representation(using: .png, properties: [:])
    }

    private static func slideMasterRelsXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
        </Relationships>
        """
    }

    private static func slideLayoutRelsXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
        </Relationships>
        """
    }

    private static func slideMasterXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
          <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
          <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
          <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
          <p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles>
        </p:sldMaster>
        """
    }

    private static func slideLayoutXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
          <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>
          <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
        </p:sldLayout>
        """
    }

    private static func themeXML() -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Chiselo">
          <a:themeElements>
            <a:clrScheme name="Chiselo">
              <a:dk1><a:srgbClr val="15151B"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
              <a:dk2><a:srgbClr val="4B3B78"/></a:dk2><a:lt2><a:srgbClr val="F7F4FB"/></a:lt2>
              <a:accent1><a:srgbClr val="6D50B4"/></a:accent1><a:accent2><a:srgbClr val="C62828"/></a:accent2>
              <a:accent3><a:srgbClr val="FFC107"/></a:accent3><a:accent4><a:srgbClr val="6A6578"/></a:accent4>
              <a:accent5><a:srgbClr val="DED5EE"/></a:accent5><a:accent6><a:srgbClr val="FFFFFF"/></a:accent6>
              <a:hlink><a:srgbClr val="6D50B4"/></a:hlink><a:folHlink><a:srgbClr val="4B3B78"/></a:folHlink>
            </a:clrScheme>
            <a:fontScheme name="Chiselo"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme>
            <a:fmtScheme name="Chiselo"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
          </a:themeElements>
          <a:objectDefaults/>
          <a:extraClrSchemeLst/>
        </a:theme>
        """
    }

    private static func slideXML(index: Int, widthEMU: Int64, heightEMU: Int64) -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
          <p:cSld>
            <p:spTree>
              <p:nvGrpSpPr>
                <p:cNvPr id="1" name=""/>
                <p:cNvGrpSpPr/>
                <p:nvPr/>
              </p:nvGrpSpPr>
              <p:grpSpPr>
                <a:xfrm>
                  <a:off x="0" y="0"/>
                  <a:ext cx="0" cy="0"/>
                  <a:chOff x="0" y="0"/>
                  <a:chExt cx="0" cy="0"/>
                </a:xfrm>
              </p:grpSpPr>
              <p:pic>
                <p:nvPicPr>
                  <p:cNvPr id="2" name="Chiselo page \(index)"/>
                  <p:cNvPicPr/>
                  <p:nvPr/>
                </p:nvPicPr>
                <p:blipFill>
                  <a:blip r:embed="rId1"/>
                  <a:stretch><a:fillRect/></a:stretch>
                </p:blipFill>
                <p:spPr>
                  <a:xfrm>
                    <a:off x="0" y="0"/>
                    <a:ext cx="\(widthEMU)" cy="\(heightEMU)"/>
                  </a:xfrm>
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                </p:spPr>
              </p:pic>
            </p:spTree>
          </p:cSld>
          <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
        </p:sld>
        """
    }

    enum ExportError: LocalizedError {
        case noPages
        case invalidPageDimensions
        case pngEncodingFailed
        case imageDecodeFailed
        case pdfCreationFailed
        case pptxZipFailed
        case safeRenderPolicyUnavailable
        case editableExtractionFailed
        case editableExtractionFailedWithMessage(String)

        var errorDescription: String? {
            switch self {
            case .noPages:
                return "No pages or slides were found."
            case .invalidPageDimensions:
                return "A page has invalid dimensions and cannot be rendered safely."
            case .pngEncodingFailed:
                return "Could not encode page snapshot as PNG."
            case .imageDecodeFailed:
                return "Could not decode rendered page image."
            case .pdfCreationFailed:
                return "Could not create PDF."
            case .pptxZipFailed:
                return "Could not package PPTX."
            case .safeRenderPolicyUnavailable:
                return "Could not install the safe export policy."
            case .editableExtractionFailed:
                return "Could not extract editable objects from the HTML document."
            case .editableExtractionFailedWithMessage(let message):
                return "Could not extract editable objects from the HTML document: \(message)"
            }
        }
    }
}
