import Foundation

struct HTMLDocumentSavePayload: Codable, Equatable, Sendable {
    var html: String
    var localStylesheets: [HTMLLocalStylesheetSavePayload]
    // These fields are editor-session metadata. Persistence intentionally
    // ignores them, while tab switching uses them to retain undo context.
    var dirtyStylesheetFileURLs: [String]?
    var historySnapshotBase64: String?
    var diagnosticsJSON: String?
}

struct HTMLLocalStylesheetSavePayload: Codable, Equatable, Sendable {
    var fileURL: String
    var href: String?
    var cssText: String
}

struct HTMLSavePersistenceResult {
    struct StylesheetWriteback: Equatable {
        var url: URL
        var snapshotURL: URL?
        var created: Bool
    }

    var htmlSnapshotURL: URL?
    var stylesheetWritebacks: [StylesheetWriteback]
}

typealias HTMLSaveCommitHandler = (_ temporaryURL: URL, _ destinationURL: URL, _ destinationExists: Bool) throws -> Void

func htmlDocumentSavePayloadHasChanges(
    _ payload: HTMLDocumentSavePayload,
    originalHTML: String,
    fileManager: FileManager = .default
) -> Bool {
    if payload.html != originalHTML {
        return true
    }

    for stylesheet in payload.localStylesheets {
        guard let url = URL(string: stylesheet.fileURL), url.isFileURL else { return true }
        let normalizedURL = url.standardizedFileURL.resolvingSymlinksInPath()
        guard fileManager.fileExists(atPath: normalizedURL.path),
              let currentCSS = try? readLocalStylesheetText(at: normalizedURL),
              currentCSS == stylesheet.cssText || currentCSS == normalizeCSSUTF8Declaration(stylesheet.cssText) else {
            return true
        }
    }
    return false
}

enum HTMLSavePersistenceError: LocalizedError {
    case invalidStylesheetFileURL(String)
    case stylesheetTargetMismatch(href: String, fileURL: String)
    case missingStylesheetLink(String)
    case unauthorizedStylesheetTarget(String)
    case missingStylesheetDirectory(String)
    case transactionFailed(String, rollbackFailure: String?)
    case destinationChanged(String)

    var errorDescription: String? {
        switch self {
        case .invalidStylesheetFileURL(let value):
            return "无效的本地 CSS 文件路径：\(value)"
        case .stylesheetTargetMismatch(let href, let fileURL):
            return "CSS 写回目标与 HTML 链接不一致：\(href) → \(fileURL)"
        case .missingStylesheetLink(let href):
            return "HTML 中不存在可写回的本地样式表链接：\(href)"
        case .unauthorizedStylesheetTarget(let path):
            return "CSS 写回目标超出文档目录或不是 .css 文件：\(path)"
        case .missingStylesheetDirectory(let path):
            return "CSS 所在目录不存在，已取消写回：\(path)"
        case .transactionFailed(let message, let rollbackFailure):
            if let rollbackFailure {
                return "保存失败：\(message)；自动回滚也失败：\(rollbackFailure)"
            }
            return "保存失败，已自动恢复原文件：\(message)"
        case .destinationChanged(let path):
            return "保存失败：目标文件在保存期间被其他程序修改，已保留外部更改：\(path)"
        }
    }
}

private struct PreparedDocumentWrite {
    enum Kind {
        case html
        case stylesheet
    }

    var kind: Kind
    var url: URL
    var data: Data
    var originalData: Data?
    var originalAttributes: [FileAttributeKey: Any]?
    var temporaryURL: URL
    var snapshotURL: URL?
    var didCommit = false
}

func persistHTMLDocumentSavePayload(
    _ payload: HTMLDocumentSavePayload,
    to htmlURL: URL,
    safeFileHistory: SafeFileHistory,
    fileManager: FileManager = .default,
    commitHandler: HTMLSaveCommitHandler? = nil
) throws -> HTMLSavePersistenceResult {
    let normalizedHTMLURL = htmlURL.standardizedFileURL.resolvingSymlinksInPath()
    let stylesheetPayloads = try normalizedLocalStylesheetPayloads(
        payload.localStylesheets,
        relativeTo: normalizedHTMLURL,
        html: payload.html
    )
    let changedStylesheets = try changedLocalStylesheetPayloads(stylesheetPayloads, fileManager: fileManager)

    var writes = try changedStylesheets.map { stylesheet in
        let directory = stylesheet.url.deletingLastPathComponent()
        guard fileManager.fileExists(atPath: directory.path) else {
            throw HTMLSavePersistenceError.missingStylesheetDirectory(directory.path)
        }
        return try preparedDocumentWrite(
            kind: .stylesheet,
            url: stylesheet.url,
            data: Data(normalizeCSSUTF8Declaration(stylesheet.cssText).utf8),
            fileManager: fileManager
        )
    }
    writes.append(try preparedDocumentWrite(
        kind: .html,
        url: normalizedHTMLURL,
        data: Data(normalizeHTMLUTF8Declaration(payload.html).utf8),
        fileManager: fileManager
    ))

    do {
        for index in writes.indices {
            let write = writes[index]
            writes[index].snapshotURL = try safeFileHistory.protectFileBeforeOverwrite(
                at: write.url,
                fallbackExtension: write.kind == .html ? "html" : (write.url.pathExtension.isEmpty ? "css" : write.url.pathExtension)
            )
        }
    } catch {
        removePreparedTemporaryFiles(writes, fileManager: fileManager)
        throw error
    }

    var attemptedIndices: [Int] = []
    do {
        for index in writes.indices {
            guard preparedDocumentWriteStillMatchesDestination(writes[index], fileManager: fileManager) else {
                throw HTMLSavePersistenceError.destinationChanged(writes[index].url.path)
            }
            attemptedIndices.append(index)
            if let commitHandler {
                try commitHandler(
                    writes[index].temporaryURL,
                    writes[index].url,
                    writes[index].originalData != nil
                )
            } else {
                try commitPreparedDocumentWrite(writes[index], fileManager: fileManager)
            }
            writes[index].didCommit = true
        }
    } catch {
        let rollbackFailure = rollbackPreparedDocumentWrites(
            attemptedIndices.reversed().map { writes[$0] },
            fileManager: fileManager
        )
        removePreparedTemporaryFiles(writes, fileManager: fileManager)
        throw HTMLSavePersistenceError.transactionFailed(
            error.localizedDescription,
            rollbackFailure: rollbackFailure?.localizedDescription
        )
    }

    removePreparedTemporaryFiles(writes, fileManager: fileManager)
    let htmlWrite = writes.first(where: { $0.kind == .html })
    let stylesheetWritebacks = writes.filter { $0.kind == .stylesheet }.map { write in
        HTMLSavePersistenceResult.StylesheetWriteback(
            url: write.url,
            snapshotURL: write.snapshotURL,
            created: write.originalData == nil
        )
    }
    return HTMLSavePersistenceResult(
        htmlSnapshotURL: htmlWrite?.snapshotURL,
        stylesheetWritebacks: stylesheetWritebacks
    )
}

private func preparedDocumentWrite(
    kind: PreparedDocumentWrite.Kind,
    url: URL,
    data: Data,
    fileManager: FileManager
) throws -> PreparedDocumentWrite {
    let destinationExists = fileManager.fileExists(atPath: url.path)
    let originalData = destinationExists ? try Data(contentsOf: url) : nil
    let originalAttributes = destinationExists ? try fileManager.attributesOfItem(atPath: url.path) : nil
    let temporaryURL = url.deletingLastPathComponent()
        .appendingPathComponent(".chiselo-write-\(UUID().uuidString)")
    try data.write(to: temporaryURL, options: [.atomic])
    return PreparedDocumentWrite(
        kind: kind,
        url: url,
        data: data,
        originalData: originalData,
        originalAttributes: originalAttributes,
        temporaryURL: temporaryURL,
        snapshotURL: nil
    )
}

private func preparedDocumentWriteStillMatchesDestination(
    _ write: PreparedDocumentWrite,
    fileManager: FileManager
) -> Bool {
    let exists = fileManager.fileExists(atPath: write.url.path)
    guard let originalData = write.originalData else { return !exists }
    guard exists,
          let currentData = try? Data(contentsOf: write.url),
          currentData == originalData,
          let currentAttributes = try? fileManager.attributesOfItem(atPath: write.url.path),
          let originalAttributes = write.originalAttributes else {
        return false
    }

    for key in [FileAttributeKey.systemFileNumber, .systemNumber, .size, .modificationDate, .posixPermissions] {
        guard let originalValue = originalAttributes[key], let currentValue = currentAttributes[key] else { continue }
        if String(describing: originalValue) != String(describing: currentValue) { return false }
    }
    return true
}

private func commitPreparedDocumentWrite(_ write: PreparedDocumentWrite, fileManager: FileManager) throws {
    if fileManager.fileExists(atPath: write.url.path) {
        _ = try fileManager.replaceItemAt(write.url, withItemAt: write.temporaryURL)
    } else {
        try fileManager.moveItem(at: write.temporaryURL, to: write.url)
    }
}

private func rollbackPreparedDocumentWrites(
    _ writes: [PreparedDocumentWrite],
    fileManager: FileManager
) -> Error? {
    var firstError: Error?
    for write in writes {
        do {
            let exists = fileManager.fileExists(atPath: write.url.path)
            let currentData = exists ? try Data(contentsOf: write.url) : nil

            if write.didCommit {
                guard exists, currentData == write.data else {
                    throw HTMLSavePersistenceError.destinationChanged(write.url.path)
                }
                if write.originalData == nil {
                    try fileManager.removeItem(at: write.url)
                } else {
                    try restoreOriginalDocumentWrite(write, fileManager: fileManager)
                }
                continue
            }

            if let originalData = write.originalData {
                if !exists || currentData == write.data {
                    try restoreOriginalDocumentWrite(write, fileManager: fileManager)
                } else if currentData != originalData {
                    throw HTMLSavePersistenceError.destinationChanged(write.url.path)
                }
            } else if exists {
                guard currentData == write.data else {
                    throw HTMLSavePersistenceError.destinationChanged(write.url.path)
                }
                try fileManager.removeItem(at: write.url)
            }
        } catch {
            firstError = firstError ?? error
        }
    }
    return firstError
}

private func restoreOriginalDocumentWrite(
    _ write: PreparedDocumentWrite,
    fileManager: FileManager
) throws {
    guard let originalData = write.originalData else { return }
    try originalData.write(to: write.url, options: [.atomic])
    if let originalAttributes = write.originalAttributes {
        for key in [FileAttributeKey.creationDate, .modificationDate, .posixPermissions] {
            if let value = originalAttributes[key] {
                try fileManager.setAttributes([key: value], ofItemAtPath: write.url.path)
            }
        }
    }
}

private func removePreparedTemporaryFiles(_ writes: [PreparedDocumentWrite], fileManager: FileManager) {
    for write in writes where fileManager.fileExists(atPath: write.temporaryURL.path) {
        try? fileManager.removeItem(at: write.temporaryURL)
    }
}

func injectLocalStylesheetMirrors(
    into html: String,
    relativeTo htmlURL: URL?,
    stylesheetOverrides: [HTMLLocalStylesheetSavePayload] = [],
    integrityToken: String = ""
) -> String {
    guard let htmlURL, htmlURL.isFileURL else { return html }
    let baseDirectory = htmlURL.deletingLastPathComponent()
    let overridesByPath = stylesheetOverrides.reduce(into: [String: String]()) { result, payload in
        guard let url = URL(string: payload.fileURL), url.isFileURL else { return }
        result[url.standardizedFileURL.resolvingSymlinksInPath().path] = payload.cssText
    }
    let matches = linkedStylesheetTagMatches(in: html)
    guard !matches.isEmpty else { return html }

    var output = html
    for match in matches.reversed() {
        let tag = String(output[match])
        guard let href = htmlAttributeValue(named: "href", in: tag),
              let rel = htmlAttributeValue(named: "rel", in: tag),
              relContainsStylesheet(rel),
              let stylesheetURL = URL(string: href, relativeTo: baseDirectory)?.absoluteURL,
              stylesheetURL.isFileURL else {
            continue
        }
        let normalizedURL = stylesheetURL.standardizedFileURL.resolvingSymlinksInPath()
        let writebackAllowed = isAllowedStylesheetWriteback(normalizedURL, in: baseDirectory)
        let override = writebackAllowed ? overridesByPath[normalizedURL.path] : nil
        guard let css = override ?? (try? readLocalStylesheetText(at: stylesheetURL)) else { continue }

        let escapedHref = htmlAttributeEscaped(href)
        let escapedFileURL = htmlAttributeEscaped(stylesheetURL.absoluteString)
        let integrityAttribute = integrityToken.isEmpty
            ? ""
            : " data-chiselo-integrity=\"\(htmlAttributeEscaped(integrityToken))\""
        let writebackAttribute = writebackAllowed ? " data-chiselo-css-writeback=\"true\"" : ""
        let rebased = rebasedStylesheetURLs(css, relativeTo: stylesheetURL)
        let sourceBase64 = Data(css.utf8).base64EncodedString()
        let urlsBase64 = (try? JSONEncoder().encode(rebased.originalURLs).base64EncodedString()) ?? ""
        let media = htmlAttributeValue(named: "media", in: tag).map { " media=\"\(htmlAttributeEscaped($0))\"" } ?? ""
        let safeCSS = rebased.css.replacingOccurrences(
            of: "</style",
            with: "<\\/style",
            options: String.CompareOptions.caseInsensitive
        )
        let mirror = """

        <style data-chiselo-linked-stylesheet="\(escapedHref)" data-chiselo-linked-stylesheet-file="\(escapedFileURL)"\(integrityAttribute)\(writebackAttribute) data-chiselo-css-source="\(sourceBase64)" data-chiselo-css-urls="\(urlsBase64)"\(media)>
        \(safeCSS)
        </style>
        """
        output.replaceSubrange(match, with: "\(tag)\(mirror)")
    }
    return output
}

func rebasedStylesheetURLs(_ css: String, relativeTo stylesheetURL: URL) -> (css: String, originalURLs: [String: String]) {
    // Comments and ordinary strings consume their tokens first; only URL and
    // import operands are resolved against the stylesheet's own directory.
    let pattern = #"/\*[\s\S]*?\*/|url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s)'";]+))\s*\)|@import\s+(?:"([^"]*)"|'([^']*)')|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'"#
    guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return (css, [:]) }
    var output = css
    var originals: [String: String] = [:]
    for match in regex.matches(in: css, range: NSRange(css.startIndex..., in: css)).reversed() {
        for group in 1..<match.numberOfRanges {
            guard let range = Range(match.range(at: group), in: output) else { continue }
            let reference = String(output[range])
            guard !reference.isEmpty, !reference.hasPrefix("#"), !reference.contains("\\"),
                  let url = URL(string: reference, relativeTo: stylesheetURL)?.absoluteURL,
                  URL(string: reference)?.scheme == nil, !reference.hasPrefix("//") else { break }
            originals[url.absoluteString] = reference
            output.replaceSubrange(range, with: url.absoluteString)
            break
        }
    }
    return (output, originals)
}

private struct NormalizedLocalStylesheetPayload: Equatable {
    var url: URL
    var cssText: String
}

private func isAllowedStylesheetWriteback(_ resolvedURL: URL, in baseDirectory: URL) -> Bool {
    let basePath = baseDirectory.standardizedFileURL.resolvingSymlinksInPath().path
    let prefix = basePath.hasSuffix("/") ? basePath : basePath + "/"
    return resolvedURL.path.hasPrefix(prefix) && resolvedURL.pathExtension.lowercased() == "css"
}

private func normalizedLocalStylesheetPayloads(
    _ payloads: [HTMLLocalStylesheetSavePayload],
    relativeTo htmlURL: URL,
    html: String
) throws -> [NormalizedLocalStylesheetPayload] {
    var deduplicated: [String: NormalizedLocalStylesheetPayload] = [:]
    let baseDirectory = htmlURL.deletingLastPathComponent()
    let linkedPaths = linkedLocalStylesheetPaths(in: html, relativeTo: baseDirectory)
    for payload in payloads {
        guard let url = URL(string: payload.fileURL), url.isFileURL else {
            throw HTMLSavePersistenceError.invalidStylesheetFileURL(payload.fileURL)
        }
        let normalizedURL = url.standardizedFileURL.resolvingSymlinksInPath()
        guard let href = payload.href?.trimmingCharacters(in: .whitespacesAndNewlines),
              !href.isEmpty,
              let linkedURL = URL(string: href, relativeTo: baseDirectory)?.absoluteURL,
              linkedURL.isFileURL,
              linkedURL.standardizedFileURL.resolvingSymlinksInPath().path == normalizedURL.path else {
            throw HTMLSavePersistenceError.stylesheetTargetMismatch(
                href: payload.href ?? "",
                fileURL: payload.fileURL
            )
        }
        guard linkedPaths.contains(normalizedURL.path) else {
            throw HTMLSavePersistenceError.missingStylesheetLink(href)
        }
        guard isAllowedStylesheetWriteback(normalizedURL, in: baseDirectory) else {
            throw HTMLSavePersistenceError.unauthorizedStylesheetTarget(normalizedURL.path)
        }
        deduplicated[normalizedURL.path] = NormalizedLocalStylesheetPayload(
            url: normalizedURL,
            cssText: payload.cssText
        )
    }
    return deduplicated.values.sorted { $0.url.path < $1.url.path }
}

private func changedLocalStylesheetPayloads(
    _ payloads: [NormalizedLocalStylesheetPayload],
    fileManager: FileManager
) throws -> [NormalizedLocalStylesheetPayload] {
    try payloads.filter { payload in
        if !fileManager.fileExists(atPath: payload.url.path) {
            return !payload.cssText.isEmpty
        }
        let current = try readLocalStylesheetText(at: payload.url)
        return current != payload.cssText && current != normalizeCSSUTF8Declaration(payload.cssText)
    }
}

private func linkedLocalStylesheetPaths(in html: String, relativeTo baseDirectory: URL) -> Set<String> {
    var paths = Set<String>()
    for match in linkedStylesheetTagMatches(in: html) {
        let tag = String(html[match])
        guard let href = htmlAttributeValue(named: "href", in: tag),
              let rel = htmlAttributeValue(named: "rel", in: tag),
              relContainsStylesheet(rel),
              let url = URL(string: href, relativeTo: baseDirectory)?.absoluteURL,
              url.isFileURL else {
            continue
        }
        paths.insert(url.standardizedFileURL.resolvingSymlinksInPath().path)
    }
    return paths
}

private func linkedStylesheetTagMatches(in html: String) -> [Range<String.Index>] {
    let pattern = #"<link\b[^>]*>"#
    guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
        return []
    }
    let nsRange = NSRange(html.startIndex..<html.endIndex, in: html)
    return regex.matches(in: html, options: [], range: nsRange).compactMap { Range($0.range, in: html) }
}

private func htmlAttributeValue(named name: String, in tag: String) -> String? {
    let pattern = #"\b\#(name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#
    guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
        return nil
    }
    let nsRange = NSRange(tag.startIndex..<tag.endIndex, in: tag)
    guard let match = regex.firstMatch(in: tag, options: [], range: nsRange) else {
        return nil
    }
    for group in 1..<match.numberOfRanges {
        let range = match.range(at: group)
        guard range.location != NSNotFound, let swiftRange = Range(range, in: tag) else { continue }
        return String(tag[swiftRange])
    }
    return nil
}

private func relContainsStylesheet(_ rel: String) -> Bool {
    rel
        .split(whereSeparator: \.isWhitespace)
        .map { $0.lowercased() }
        .contains("stylesheet")
}

private func htmlAttributeEscaped(_ value: String) -> String {
    value
        .replacingOccurrences(of: "&", with: "&amp;")
        .replacingOccurrences(of: "\"", with: "&quot;")
        .replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;")
}

private func readLocalStylesheetText(at url: URL) throws -> String {
    try readTextFile(at: url)
}
