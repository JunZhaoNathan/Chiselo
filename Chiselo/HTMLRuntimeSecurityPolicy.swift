import Foundation
import WebKit

enum HTMLRuntimeSecurityMode: Equatable {
    case isolated
    case trusted
}

enum HTMLRuntimeSecurityPolicy {
    static let ruleListIdentifier = "Chiselo.IsolatedHTML.v1"

    static let remoteResourceBlockingRules = """
    [
      {
        "trigger": {
          "url-filter": "^https?://",
          "resource-type": ["document", "image", "style-sheet", "script", "font", "media", "svg-document", "raw"]
        },
        "action": { "type": "block" }
      }
    ]
    """

    private static let bridgeMessageTypes: Set<String> = [
        "bridgeReady",
        "selectionChanged",
        "deckChanged",
        "htmlTreeChanged",
        "htmlDiagnosticsChanged",
        "historyChanged",
        "documentDirty",
        "documentClean",
        "requestReplaceImage"
    ]

    static func allowsNavigation(
        to url: URL?,
        isMainFrame: Bool,
        mode: HTMLRuntimeSecurityMode,
        editorURL: URL?
    ) -> Bool {
        guard let url else { return false }

        if isMainFrame {
            return isEditorDocumentURL(url, editorURL: editorURL)
        }

        guard mode == .isolated else { return true }
        switch url.scheme?.lowercased() {
        case "http", "https", "ws", "wss":
            return false
        default:
            return true
        }
    }

    static func isEditorDocumentURL(_ url: URL?, editorURL: URL?) -> Bool {
        guard let url, url.isFileURL, let editorURL, editorURL.isFileURL else { return false }
        return url.standardizedFileURL == editorURL.standardizedFileURL
    }

    static func allowsBridgeMessage(
        name: String,
        body: Any,
        isMainFrame: Bool,
        frameURL: URL?,
        documentURL: URL?,
        mode: HTMLRuntimeSecurityMode,
        editorURL: URL?
    ) -> Bool {
        guard name == "chiselo",
              isMainFrame,
              let body = body as? [String: Any],
              let type = body["type"] as? String,
              bridgeMessageTypes.contains(type),
              JSONSerialization.isValidJSONObject(body),
              allowsNavigation(
                to: frameURL,
                isMainFrame: true,
                mode: mode,
                editorURL: editorURL
              ),
              allowsNavigation(
                to: documentURL,
                isMainFrame: true,
                mode: mode,
                editorURL: editorURL
              ) else {
            return false
        }

        return true
    }
}

@MainActor
final class HTMLRuntimeSecurityController {
    typealias RuleListCompiler = (@escaping (WKContentRuleList?, Error?) -> Void) -> Void

    private(set) var installedRuleList: WKContentRuleList?
    private var pendingRequest: PendingRuntimeSecurityRequest?

    init() {
        self.compileRuleList = { completion in
            Task { @MainActor in
                guard let store = WKContentRuleListStore.default() else {
                    completion(nil, HTMLRuntimeSecurityError.ruleListUnavailable)
                    return
                }
                store.compileContentRuleList(
                    forIdentifier: HTMLRuntimeSecurityPolicy.ruleListIdentifier,
                    encodedContentRuleList: HTMLRuntimeSecurityPolicy.remoteResourceBlockingRules
                ) { ruleList, error in
                    completion(ruleList, error)
                }
            }
        }
    }

    init(compileRuleList: @escaping RuleListCompiler) {
        self.compileRuleList = compileRuleList
    }

    private let compileRuleList: RuleListCompiler

    func apply(
        _ mode: HTMLRuntimeSecurityMode,
        to userContentController: WKUserContentController,
        completion: @escaping (Result<Void, Error>) -> Void
    ) {
        let supersededRequest = pendingRequest
        pendingRequest = nil
        supersededRequest?.complete(.failure(HTMLRuntimeSecurityError.requestSuperseded))

        guard mode == .isolated else {
            if let installedRuleList {
                userContentController.remove(installedRuleList)
                self.installedRuleList = nil
            }
            completion(.success(()))
            return
        }

        let request = PendingRuntimeSecurityRequest(completion: completion)
        pendingRequest = request

        compileRuleList { [weak self, weak userContentController] ruleList, error in
            DispatchQueue.main.async {
                guard let self else {
                    request.complete(.failure(HTMLRuntimeSecurityError.controllerUnavailable))
                    return
                }
                guard self.pendingRequest === request else { return }
                self.pendingRequest = nil

                if let error {
                    request.complete(.failure(error))
                    return
                }
                guard let ruleList, let userContentController else {
                    request.complete(.failure(HTMLRuntimeSecurityError.ruleListUnavailable))
                    return
                }

                if let installedRuleList = self.installedRuleList {
                    if installedRuleList !== ruleList {
                        userContentController.add(ruleList)
                        userContentController.remove(installedRuleList)
                    }
                } else {
                    userContentController.add(ruleList)
                }
                self.installedRuleList = ruleList
                request.complete(.success(()))
            }
        }
    }
}

@MainActor
private final class PendingRuntimeSecurityRequest {
    private var isCompleted = false
    private let completion: (Result<Void, Error>) -> Void

    init(completion: @escaping (Result<Void, Error>) -> Void) {
        self.completion = completion
    }

    func complete(_ result: Result<Void, Error>) {
        guard !isCompleted else { return }
        isCompleted = true
        completion(result)
    }
}

enum HTMLRuntimeSecurityError: LocalizedError, Equatable {
    case requestSuperseded
    case controllerUnavailable
    case ruleListUnavailable

    var errorDescription: String? {
        switch self {
        case .requestSuperseded:
            return "安全模式请求已被更新的请求取代。"
        case .controllerUnavailable:
            return "安全模式控制器已不可用。"
        case .ruleListUnavailable:
            return "无法安装静态安全模式的网络隔离规则。"
        }
    }
}
