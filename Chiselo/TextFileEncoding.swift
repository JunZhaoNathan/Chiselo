import Foundation

// Scan actual tags, consuming comments, quoted attributes and raw-text elements
// before looking for declarations. Text examples must never become metadata.
private struct EncodingTag {
    struct Attribute {
        let value: String
        let range: NSRange
    }
    let name: String
    let range: NSRange
    let attributes: [String: Attribute]
}

private func encodingTags(in html: String) -> [EncodingTag] {
    let text = html as NSString
    let token = try! NSRegularExpression(
        pattern: #"<!--[\s\S]*?(?:-->|\z)|<![^>]*>|<\??/?[a-z][a-z0-9:-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>"#,
        options: [.caseInsensitive])
    let tagName = try! NSRegularExpression(pattern: #"^<(\??/?[a-z][a-z0-9:-]*)"#, options: [.caseInsensitive])
    let attribute = try! NSRegularExpression(pattern: #"([^\s/>=?]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?"#)
    var tags: [EncodingTag] = []
    var rawText: String?
    var templateDepth = 0
    let rawElements: Set<String> = ["script", "style", "title", "textarea", "xmp", "iframe", "noembed", "noframes", "noscript"]
    var cursor = 0
    while cursor < text.length,
          let match = token.firstMatch(in: html, range: NSRange(location: cursor, length: text.length - cursor)) {
        cursor = NSMaxRange(match.range)
        let tag = text.substring(with: match.range)
        guard let nameMatch = tagName.firstMatch(in: tag, range: NSRange(location: 0, length: (tag as NSString).length)) else { continue }
        let name = (tag as NSString).substring(with: nameMatch.range(at: 1)).lowercased()
        if let raw = rawText {
            if name == "/\(raw)" { rawText = nil }
            continue
        }
        if name == "plaintext" { break }
        if rawElements.contains(name) {
            // Search only for the closing tag inside raw text, so an example
            // quote or comment cannot hide the actual closing script tag.
            let closing = try! NSRegularExpression(pattern: "</\(name)\\s*[^>]*>", options: [.caseInsensitive])
            if let end = closing.firstMatch(in: html, range: NSRange(location: cursor, length: text.length - cursor)) {
                cursor = NSMaxRange(end.range)
            } else { rawText = name }
            continue
        }
        if name == "template" { templateDepth += 1; continue }
        if name == "/template" { templateDepth = max(0, templateDepth - 1); continue }
        guard templateDepth == 0, ["meta", "head", "?xml"].contains(name) else { continue }
        // An XML declaration is meaningful only at the start of the document.
        if name == "?xml", !text.substring(to: match.range.location)
            .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))).isEmpty { continue }
        var attributes: [String: EncodingTag.Attribute] = [:]
        let start = NSMaxRange(nameMatch.range)
        for item in attribute.matches(in: tag, range: NSRange(location: start, length: (tag as NSString).length - start)) {
            let key = (tag as NSString).substring(with: item.range(at: 1)).lowercased()
            guard attributes[key] == nil else { continue }
            guard let valueRange = (2...4).map({ item.range(at: $0) }).first(where: { $0.location != NSNotFound }) else { continue }
            attributes[key] = EncodingTag.Attribute(value: (tag as NSString).substring(with: valueRange),
                range: NSRange(location: match.range.location + valueRange.location, length: valueRange.length))
        }
        tags.append(EncodingTag(name: name, range: match.range, attributes: attributes))
    }
    return tags
}

private func declaredCharsetAttributes(in tag: EncodingTag) -> [EncodingTag.Attribute] {
    if tag.name == "?xml" { return tag.attributes["encoding"].map { [$0] } ?? [] }
    guard tag.name == "meta" else { return [] }
    var values = tag.attributes["charset"].map { [$0] } ?? []
    if tag.attributes["http-equiv"]?.value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "content-type",
       let content = tag.attributes["content"] {
        let charset = try! NSRegularExpression(pattern: #"(?:^|;)\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;]*))"#, options: [.caseInsensitive])
        for match in charset.matches(in: content.value, range: NSRange(content.value.startIndex..., in: content.value)) {
            guard let range = (1...3).map({ match.range(at: $0) }).first(where: { $0.location != NSNotFound }) else { continue }
            values.append(EncodingTag.Attribute(value: (content.value as NSString).substring(with: range),
                range: NSRange(location: content.range.location + range.location, length: range.length)))
        }
    }
    return values
}

// Saving emits UTF-8. Replace only declaration values, preserving other bytes.
func normalizeHTMLUTF8Declaration(_ html: String) -> String {
    let tags = encodingTags(in: html)
    var edits = tags.flatMap(declaredCharsetAttributes).map { ($0.range, "utf-8") }
    if !tags.contains(where: { $0.name == "meta" && !declaredCharsetAttributes(in: $0).isEmpty }) {
        if let head = tags.first(where: { $0.name == "head" }) {
            edits.append((NSRange(location: NSMaxRange(head.range), length: 0), "<meta charset=\"utf-8\">"))
        } else if !html.hasPrefix("\u{FEFF}") {
            edits.append((NSRange(location: 0, length: 0), "\u{FEFF}"))
        }
    }
    let result = NSMutableString(string: html)
    for (range, replacement) in edits.sorted(by: { $0.0.location > $1.0.location }) {
        result.replaceCharacters(in: range, with: replacement)
    }
    return result as String
}

private let cssCharsetDeclaration = try! NSRegularExpression(
    pattern: #"\A(?:\x{FEFF})?@charset[ \t\r\n\f]+(?:"([^"\r\n\f]*)"|'([^'\r\n\f]*)')[ \t\r\n\f]*;"#,
    options: [.caseInsensitive])

private func cssCharsetValueRange(in css: String) -> Range<String.Index>? {
    guard let match = cssCharsetDeclaration.firstMatch(in: css, range: NSRange(css.startIndex..., in: css)) else { return nil }
    let range = (1...2).map({ match.range(at: $0) }).first(where: { $0.location != NSNotFound })
    return range.flatMap { Range($0, in: css) }
}

func normalizeCSSUTF8Declaration(_ css: String) -> String {
    guard let range = cssCharsetValueRange(in: css) else { return css }
    return css.replacingCharacters(in: range, with: "utf-8")
}

func readTextFile(at url: URL) throws -> String {
    try decodeTextFileData(Data(contentsOf: url), allowsCSSCharset: url.pathExtension.lowercased() == "css")
}

func decodeTextFileData(_ data: Data, allowsCSSCharset: Bool = true) throws -> String {
    for encoding in textFileEncodingCandidates(for: data, allowsCSSCharset: allowsCSSCharset) {
        if let string = String(data: data, encoding: encoding) {
            return string.hasPrefix("\u{FEFF}") ? String(string.dropFirst()) : string
        }
    }

    throw CocoaError(.fileReadCorruptFile)
}

func textFileEncodingCandidates(for data: Data, allowsCSSCharset: Bool = true) -> [String.Encoding] {
    var candidates: [String.Encoding] = []

    // A BOM is authoritative. Otherwise a recognized, unambiguous declaration
    // must precede UTF-8: legacy bytes such as GBK C2 A1 are also valid UTF-8.
    if let bom = byteOrderMarkEncoding(for: data) {
        candidates.append(bom)
    }
    if let declared = declaredTextEncoding(in: data, allowsCSSCharset: allowsCSSCharset) {
        candidates.append(declared)
    }
    candidates.append(.utf8)
    candidates.append(contentsOf: [
        String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))),
        .windowsCP1252,
        .isoLatin1,
        .ascii
    ])
    return candidates.uniqueEncodings
}

private func byteOrderMarkEncoding(for data: Data) -> String.Encoding? {
    let bytes = [UInt8](data.prefix(4))

    // Check UTF-32 before UTF-16 because their little-endian BOMs share a prefix.
    if bytes.starts(with: [0xFF, 0xFE, 0x00, 0x00]) {
        return .utf32LittleEndian
    } else if bytes.starts(with: [0x00, 0x00, 0xFE, 0xFF]) {
        return .utf32BigEndian
    } else if bytes.starts(with: [0xEF, 0xBB, 0xBF]) {
        return .utf8
    } else if bytes.starts(with: [0xFF, 0xFE]) {
        return .utf16LittleEndian
    } else if bytes.starts(with: [0xFE, 0xFF]) {
        return .utf16BigEndian
    }
    return nil
}

private func declaredTextEncoding(in data: Data, allowsCSSCharset: Bool) -> String.Encoding? {
    let sample = String(decoding: data.prefix(16 * 1024), as: UTF8.self)
    var declarations: [String] = []
    if allowsCSSCharset, let range = cssCharsetValueRange(in: sample) {
        declarations.append(String(sample[range]))
    } else {
        declarations.append(contentsOf: encodingTags(in: sample).flatMap(declaredCharsetAttributes).map(\.value))
    }

    // Unsupported or conflicting declarations provide no safe signal; retain
    // the normal fallback order instead of guessing between encodings.
    let encodings = declarations.compactMap { htmlStringEncoding(named: $0) }
    guard encodings.count == declarations.count,
          let first = encodings.first,
          encodings.allSatisfy({ $0 == first }) else { return nil }
    return first
}

private func htmlStringEncoding(named name: String) -> String.Encoding? {
    switch name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().replacingOccurrences(of: "_", with: "-") {
    case "utf-8", "utf8": return .utf8
    case "gb2312", "gbk", "gb18030", "gb-18030":
        return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
    case "windows-1252", "cp1252": return .windowsCP1252
    case "iso-8859-1", "latin1": return .isoLatin1
    default: return nil
    }
}

private extension Array where Element == String.Encoding {
    var uniqueEncodings: [String.Encoding] {
        var seen = Set<UInt>()
        return filter { seen.insert($0.rawValue).inserted }
    }
}
