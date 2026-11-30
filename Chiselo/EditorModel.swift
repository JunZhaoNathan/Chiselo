import AppKit
import Foundation
import UniformTypeIdentifiers
import WebKit

private struct OpenTabSafetyInfo: Equatable {
    var backupURL: URL?
    var backupCreated: Bool
    var warning: String?
    var editWarningShown: Bool = false
}

private enum SaveReviewDecision {
    case save
    case review
    case cancel
}

@MainActor
final class EditorModel: ObservableObject {
    private struct DocumentOperationContext {
        let token: UUID
        let tabID: UUID
        let url: URL?
        let runtimeMode: HTMLRuntimeMode
        let title: String
        let mutationRevision: Int
        let documentSessionToken: String
    }

    private enum DocumentOperationError: LocalizedError {
        case webViewUnavailable
        case noHTMLReturned
        case invalidSavePayload
        case documentChanged

        var errorDescription: String? {
            switch self {
            case .webViewUnavailable:
                return "编辑器尚未准备好"
            case .noHTMLReturned:
                return "编辑器没有返回 HTML"
            case .invalidSavePayload:
                return "编辑器返回了无效的保存数据"
            case .documentChanged:
                return "操作期间文档已发生切换"
            }
        }
    }

    enum WorkspaceMode: String, CaseIterable, Identifiable {
        case ordinary
        case advanced

        var id: String { rawValue }
        var title: String { self == .ordinary ? "普通" : "高级" }
        var iconName: String { self == .ordinary ? "wand.and.stars" : "slider.horizontal.3" }
        var detail: String {
            self == .ordinary
                ? "只显示改文字、图片、外观和位置所需的常用工具。"
                : "显示 DOM 结构、源码、层级、动态运行和专业导出工具。"
        }
    }

    enum HTMLPreviewDevice: String, CaseIterable, Identifiable {
        case original
        case desktop
        case tablet
        case mobile

        var id: String { rawValue }
        var title: String {
            switch self {
            case .original: return "原始"
            case .desktop: return "桌面"
            case .tablet: return "平板"
            case .mobile: return "手机"
            }
        }
        var iconName: String {
            switch self {
            case .original: return "arrow.up.left.and.arrow.down.right"
            case .desktop: return "desktopcomputer"
            case .tablet: return "ipad"
            case .mobile: return "iphone"
            }
        }
        var viewportWidth: Int? {
            switch self {
            case .original: return nil
            case .desktop: return 1440
            case .tablet: return 768
            case .mobile: return 390
            }
        }
    }

    enum HTMLRuntimeMode: String, CaseIterable, Identifiable {
        case safe
        case live

        var id: String { rawValue }
        var title: String { self == .safe ? "静态安全" : "动态兼容" }
        var iconName: String { self == .safe ? "shield.checkered" : "bolt.horizontal.circle" }
        var detail: String {
            self == .safe
                ? "阻止页面脚本、表单和远程网络资源，适合普通 HTML 精修。"
                : "运行页面脚本、表单和远程资源，仅用于来源可信的动态 HTML。"
        }
    }

    enum EditorBackdrop: String, CaseIterable, Identifiable {
        case clean
        case grid
        case dots

        var id: String { rawValue }

        var title: String {
            switch self {
            case .clean: return "干净"
            case .grid: return "细网格"
            case .dots: return "点阵"
            }
        }

        var iconName: String {
            switch self {
            case .clean: return "rectangle"
            case .grid: return "square.grid.3x3"
            case .dots: return "circle.grid.3x3"
            }
        }
    }

    struct EditorTab: Identifiable, Equatable {
        let id: UUID
        var title: String
        var url: URL?
        var mode: String
        var content: String
        var originalContent: String = ""
        var localStylesheets: [HTMLLocalStylesheetSavePayload] = []
        var dirtyStylesheetFileURLs: [String] = []
        var historySnapshotBase64: String?
        var diagnostics: HTMLDiagnostics?
        var visualSnapshots: HTMLVisualSnapshotPair = .empty
        var runtimeMode: HTMLRuntimeMode = .safe
        var needsSnapshot: Bool
        var hasUnsavedChanges: Bool = false
    }

    struct DocumentStats: Equatable {
        var pageCount: Int?
        var objectCount: Int?
        var imageCount: Int?
        var htmlNodeCount: Int?

        static let empty = DocumentStats(pageCount: nil, objectCount: nil, imageCount: nil, htmlNodeCount: nil)
    }

    @Published var deck: EditorDeck?
    @Published var selectedElement: EditorElement?
    @Published var selectedSlideIndex: Int = 0
    @Published var documentMode: String = "deck"
    @Published var selectionPath: String?
    @Published var htmlTree: [HTMLTreeNode] = []
    @Published var status: String = "正在启动编辑器..."
    @Published var tabs: [EditorTab] = []
    @Published var activeTabID: UUID?
    @Published var isFileDropTargeted: Bool = false
    @Published var editorBackdrop: EditorBackdrop = .clean
    @Published var workspaceMode: WorkspaceMode = .ordinary
    @Published var htmlPreviewDevice: HTMLPreviewDevice = .original
    @Published var documentStats: DocumentStats = .empty
    @Published var htmlDiagnostics: HTMLDiagnostics = .empty
    @Published var htmlVisualSnapshotPair: HTMLVisualSnapshotPair = .empty
    @Published var isCapturingHTMLVisualSnapshot: Bool = false
    @Published var isExportPreflightPresented: Bool = false
    @Published var isHistoryBrowserPresented: Bool = false
    @Published var historySnapshots: [SafeFileHistory.VersionSnapshot] = []
    @Published var selectedHistorySnapshotID: String?
    @Published var canUndoEdit: Bool = false
    @Published var canRedoEdit: Bool = false
    @Published var undoDepth: Int = 0
    @Published var redoDepth: Int = 0
    @Published var nextUndoLabel: String?
    @Published var nextRedoLabel: String?
    @Published var sourceDraftMappingSummary: SourceDraftMappingSummary?
    @Published private(set) var isDocumentOperationInProgress: Bool = false

    var hasOpenDocument: Bool {
        activeTabID != nil && !tabs.isEmpty
    }

    var hasUnsavedDocuments: Bool {
        tabs.contains(where: \.hasUnsavedChanges)
    }

    var activeHTMLRuntimeMode: HTMLRuntimeMode {
        guard let index = activeTabIndex else { return .safe }
        return tabs[index].runtimeMode
    }

    var currentSlideElements: [EditorElement] {
        guard let deck,
              deck.slides.indices.contains(selectedSlideIndex) else {
            return []
        }
        return deck.slides[selectedSlideIndex].elements
    }

    var canRevealSafetyFolder: Bool {
        openedURL != nil
    }

    var activeBackupReminderText: String? {
        guard let activeTabID,
              let safety = tabSafetyInfo[activeTabID] else {
            return nil
        }

        if let warning = safety.warning {
            return warning
        }
        if let backupURL = safety.backupURL {
            let prefix = safety.backupCreated ? "已自动备份原始文件" : "已找到原始备份"
            return "\(prefix)：\(backupURL.lastPathComponent)"
        }
        return "应用修改前，建议先备份原始 HTML 文件。"
    }

    weak var webView: WKWebView?
    private var openedURL: URL?
    private let safeFileHistory = SafeFileHistory()
    private var activeRenderExporter: HTMLRenderExporter?
    private var isSwitchingTabs = false
    private var isCapturingTabSnapshot = false
    private let editorBackdropDefaultsKey = "Chiselo.EditorBackdrop"
    private let workspaceModeDefaultsKey = "Chiselo.WorkspaceMode"
    private var htmlVisualBaselineImage: NSImage?
    private var pendingHTMLVisualBaselineCapture = false
    private var tabSafetyInfo: [UUID: OpenTabSafetyInfo] = [:]
    private var sourceDraftValidationRequestID: Int = 0
    private var stylesheetValidationRequestID: Int = 0
    private var documentSessionToken: String?
    private var documentMutationRevision: Int = 0
    private var openRequestToken: UUID?
    private var activeDocumentOperationToken: UUID?
    private var isDocumentRuntimeReady = false

    private let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        return encoder
    }()

    init() {
        if let rawValue = UserDefaults.standard.string(forKey: editorBackdropDefaultsKey),
           let backdrop = EditorBackdrop(rawValue: rawValue) {
            editorBackdrop = backdrop
        }
        if let rawValue = UserDefaults.standard.string(forKey: workspaceModeDefaultsKey),
           let mode = WorkspaceMode(rawValue: rawValue) {
            workspaceMode = mode
        }
    }

    private func updatePublished<Value: Equatable>(_ keyPath: ReferenceWritableKeyPath<EditorModel, Value>, to value: Value) {
        if self[keyPath: keyPath] != value {
            self[keyPath: keyPath] = value
        }
    }

    private func refreshDocumentStats() {
        if let deck {
            var objectCount = 0
            var imageCount = 0

            for slide in deck.slides {
                objectCount += slide.elements.count
                imageCount += slide.elements.reduce(0) { total, element in
                    total + (element.type == "image" ? 1 : 0)
                }
            }

            updatePublished(
                \.documentStats,
                to: DocumentStats(
                    pageCount: deck.slides.count,
                    objectCount: objectCount,
                    imageCount: imageCount,
                    htmlNodeCount: nil
                )
            )
            return
        }

        updatePublished(
            \.documentStats,
            to: DocumentStats(
                pageCount: nil,
                objectCount: nil,
                imageCount: nil,
                htmlNodeCount: htmlNodeCount(htmlTree)
            )
        )
    }

    private func htmlNodeCount(_ nodes: [HTMLTreeNode]) -> Int {
        nodes.reduce(0) { total, node in
            total + 1 + htmlNodeCount(node.children ?? [])
        }
    }

    private static let selfEditableHTMLRuntime = #"""
<style data-chiselo-lite-runtime>
  :root {
    --chiselo-lite-accent: #0a84ff;
    --chiselo-lite-ink: #1d1d1f;
    --chiselo-lite-muted: rgba(60, 60, 67, 0.72);
    --chiselo-lite-glass: rgba(246, 248, 252, 0.72);
    --chiselo-lite-border: rgba(60, 60, 67, 0.18);
    --chiselo-lite-shadow: 0 18px 55px rgba(0, 0, 0, 0.18);
  }

  .chiselo-lite-toolbar {
    position: fixed;
    z-index: 2147483647;
    top: max(14px, env(safe-area-inset-top));
    right: max(14px, env(safe-area-inset-right));
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: min(720px, calc(100vw - 28px));
    padding: 7px;
    border: 1px solid var(--chiselo-lite-border);
    border-radius: 16px;
    background: var(--chiselo-lite-glass);
    color: var(--chiselo-lite-ink);
    box-shadow: var(--chiselo-lite-shadow);
    -webkit-backdrop-filter: blur(24px) saturate(1.35);
    backdrop-filter: blur(24px) saturate(1.35);
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
  }

  .chiselo-lite-title,
  .chiselo-lite-status,
  .chiselo-lite-button {
    height: 28px;
    line-height: 28px;
    white-space: nowrap;
  }

  .chiselo-lite-title {
    padding: 0 8px 0 10px;
    font-size: 12px;
    font-weight: 760;
    color: var(--chiselo-lite-ink);
  }

  .chiselo-lite-status {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 8px;
    font-size: 11px;
    font-weight: 650;
    color: var(--chiselo-lite-muted);
  }

  .chiselo-lite-button {
    appearance: none;
    border: 1px solid rgba(60, 60, 67, 0.16);
    border-radius: 10px;
    padding: 0 10px;
    background: rgba(255, 255, 255, 0.72);
    color: var(--chiselo-lite-ink);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72);
    font: inherit;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }

  .chiselo-lite-button:hover {
    background: rgba(255, 255, 255, 0.92);
  }

  .chiselo-lite-button:active {
    transform: translateY(1px);
  }

  .chiselo-lite-button.is-primary {
    border-color: rgba(10, 132, 255, 0.38);
    background: var(--chiselo-lite-accent);
    color: white;
    box-shadow: 0 7px 18px rgba(10, 132, 255, 0.25);
  }

  .chiselo-lite-button.is-danger {
    color: #c0262d;
  }

  .chiselo-lite-editing [data-chiselo-lite-editable] {
    cursor: text !important;
    outline: 1.5px dashed rgba(10, 132, 255, 0.5) !important;
    outline-offset: 3px !important;
    -webkit-user-select: text !important;
    user-select: text !important;
  }

  .chiselo-lite-editing [data-chiselo-lite-editable][data-chiselo-lite-font-lock="true"] {
    font-family: var(--chiselo-lite-edit-font-family) !important;
    font-size: var(--chiselo-lite-edit-font-size) !important;
    font-weight: var(--chiselo-lite-edit-font-weight) !important;
    line-height: var(--chiselo-lite-edit-line-height) !important;
    letter-spacing: var(--chiselo-lite-edit-letter-spacing) !important;
    color: var(--chiselo-lite-edit-color) !important;
  }

  .chiselo-lite-editing [data-chiselo-lite-editable]:focus {
    outline: 2px solid var(--chiselo-lite-accent) !important;
    box-shadow: 0 0 0 4px rgba(10, 132, 255, 0.15) !important;
  }

  @media (max-width: 720px) {
    .chiselo-lite-toolbar {
      left: 10px;
      right: 10px;
      top: auto;
      bottom: max(10px, env(safe-area-inset-bottom));
      flex-wrap: wrap;
      border-radius: 14px;
    }

    .chiselo-lite-title {
      width: 100%;
    }

    .chiselo-lite-status {
      flex: 1 1 auto;
    }
  }
</style>
<script data-chiselo-lite-runtime>
(() => {
  "use strict";

  if (window.__chiseloLiteEditor) return;

  const RUNTIME_SELECTOR = "[data-chiselo-lite-runtime]";
  const EDITABLE_SELECTOR = "h1,h2,h3,h4,h5,h6,p,li,figcaption,caption,td,th,button,a,label,blockquote,pre,span,strong,em,b,i,u,small,code,mark,time,sub,sup";
  const STORAGE_KEY = `chiselo-lite:${location.pathname || "document"}:${document.title || "untitled"}`;
  const FONT_LOCK_PROPS = [
    "--chiselo-lite-edit-font-family",
    "--chiselo-lite-edit-font-size",
    "--chiselo-lite-edit-font-weight",
    "--chiselo-lite-edit-line-height",
    "--chiselo-lite-edit-letter-spacing",
    "--chiselo-lite-edit-color"
  ];

  let isEditing = false;
  let statusNode = null;
  let editButton = null;
  let originalBodyHTML = cleanBodyHTML();

  function doctypeHTML() {
    const doctype = document.doctype;
    if (!doctype) return "";
    const publicId = doctype.publicId ? ` PUBLIC "${doctype.publicId}"` : "";
    const systemPrefix = !doctype.publicId && doctype.systemId ? " SYSTEM" : "";
    const systemId = doctype.systemId ? ` "${doctype.systemId}"` : "";
    return `<!doctype ${doctype.name}${publicId}${systemPrefix}${systemId}>\n`;
  }

  function stripRuntime(node) {
    if (node.classList?.contains("chiselo-lite-editing")) {
      node.classList.remove("chiselo-lite-editing");
      if (!node.getAttribute("class")) node.removeAttribute("class");
    }

    for (const attribute of [...node.attributes || []]) {
      if (attribute.name.startsWith("data-chiselo-lite") || attribute.name === "contenteditable" || attribute.name === "spellcheck") {
        node.removeAttribute(attribute.name);
      }
    }

    for (const property of FONT_LOCK_PROPS) {
      node.style?.removeProperty(property);
    }
    if (node.getAttribute?.("style") === "") node.removeAttribute("style");
  }

  function cleanClone(root) {
    const clone = root.cloneNode(true);
    for (const runtimeNode of clone.querySelectorAll?.(RUNTIME_SELECTOR) || []) {
      runtimeNode.remove();
    }
    for (const node of [clone, ...clone.querySelectorAll?.("*") || []]) {
      stripRuntime(node);
    }
    return clone;
  }

  function cleanHTML() {
    return doctypeHTML() + cleanClone(document.documentElement).outerHTML;
  }

  function cleanBodyHTML() {
    return cleanClone(document.body).innerHTML;
  }

  function isEditableTarget(node) {
    if (!node || node.closest?.(RUNTIME_SELECTOR)) return false;
    const text = (node.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  }

  function editableNodes() {
    const candidates = [...document.body.querySelectorAll(EDITABLE_SELECTOR)].filter(isEditableTarget);
    const nodes = [];
    for (const node of candidates) {
      if (nodes.some((parent) => parent.contains(node))) continue;
      nodes.push(node);
    }
    return nodes;
  }

  function updateStatus(text) {
    if (statusNode) statusNode.textContent = text;
  }

  function lockTypography(node) {
    const computed = getComputedStyle(node);
    node.style.setProperty("--chiselo-lite-edit-font-family", computed.fontFamily || "inherit");
    node.style.setProperty("--chiselo-lite-edit-font-size", computed.fontSize || "inherit");
    node.style.setProperty("--chiselo-lite-edit-font-weight", computed.fontWeight || "inherit");
    node.style.setProperty("--chiselo-lite-edit-line-height", computed.lineHeight || "normal");
    node.style.setProperty("--chiselo-lite-edit-letter-spacing", computed.letterSpacing || "normal");
    node.style.setProperty("--chiselo-lite-edit-color", computed.color || "inherit");
    node.setAttribute("data-chiselo-lite-font-lock", "true");
  }

  function unlockTypography(node) {
    node.removeAttribute("data-chiselo-lite-font-lock");
    for (const property of FONT_LOCK_PROPS) {
      node.style.removeProperty(property);
    }
    if (node.getAttribute("style") === "") node.removeAttribute("style");
  }

  function insertPlainTextAtSelection(text) {
    if (!text) return;
    if (document.queryCommandSupported?.("insertText")) {
      document.execCommand("insertText", false, text);
      return;
    }

    const selection = document.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function setEditing(enabled) {
    isEditing = enabled;
    document.documentElement.classList.toggle("chiselo-lite-editing", enabled);

    for (const node of document.querySelectorAll("[data-chiselo-lite-editable]")) {
      unlockTypography(node);
      node.removeAttribute("data-chiselo-lite-editable");
      node.removeAttribute("contenteditable");
      node.removeAttribute("spellcheck");
    }

    if (enabled) {
      const nodes = editableNodes();
      for (const node of nodes) {
        lockTypography(node);
        node.setAttribute("data-chiselo-lite-editable", "true");
        node.setAttribute("contenteditable", "true");
        node.setAttribute("spellcheck", "true");
      }
      updateStatus(`可编辑 ${nodes.length} 处文字`);
    } else {
      updateStatus("预览模式");
    }

    if (editButton) editButton.textContent = enabled ? "退出编辑" : "编辑文字";
  }

  function downloadHTML() {
    setEditing(false);
    const blob = new Blob([cleanHTML()], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const title = (document.title || "document").replace(/[\\/:*?"<>|]+/g, "-").trim() || "document";
    link.href = url;
    link.download = `${title}-edited.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    updateStatus("已生成下载文件");
  }

  function saveDraft() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        body: cleanBodyHTML(),
        savedAt: new Date().toISOString()
      }));
      updateStatus("草稿已保存");
    } catch {
      updateStatus("浏览器不允许保存草稿");
    }
  }

  function loadDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!draft?.body) {
        updateStatus("没有草稿");
        return;
      }
      setEditing(false);
      document.body.innerHTML = draft.body;
      installToolbar();
      updateStatus("草稿已载入");
    } catch {
      updateStatus("草稿载入失败");
    }
  }

  function restoreInitial() {
    setEditing(false);
    document.body.innerHTML = originalBodyHTML;
    installToolbar();
    updateStatus("已恢复初始");
  }

  function button(label, className, action) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = `chiselo-lite-button ${className || ""}`.trim();
    node.textContent = label;
    node.addEventListener("click", action);
    return node;
  }

  function installToolbar() {
    for (const node of document.querySelectorAll(".chiselo-lite-toolbar")) {
      node.remove();
    }

    const toolbar = document.createElement("div");
    toolbar.className = "chiselo-lite-toolbar";
    toolbar.setAttribute("data-chiselo-lite-runtime", "");

    const title = document.createElement("div");
    title.className = "chiselo-lite-title";
    title.textContent = "Chiselo 编辑模式";

    statusNode = document.createElement("div");
    statusNode.className = "chiselo-lite-status";
    statusNode.textContent = "预览模式";

    editButton = button("编辑文字", "is-primary", () => setEditing(!isEditing));
    toolbar.append(
      title,
      editButton,
      button("保存草稿", "", saveDraft),
      button("载入草稿", "", loadDraft),
      button("下载 HTML", "", downloadHTML),
      button("恢复初始", "is-danger", restoreInitial),
      statusNode
    );

    document.body.appendChild(toolbar);
    if (isEditing) setEditing(true);
  }

  document.addEventListener("click", (event) => {
    if (!isEditing) return;
    if (event.target.closest?.(RUNTIME_SELECTOR)) return;
    if (event.target.closest?.("a")) event.preventDefault();
  }, true);

  document.addEventListener("input", (event) => {
    if (!event.target.closest?.("[data-chiselo-lite-editable]")) return;
    updateStatus("有未导出的修改");
  }, true);

  document.addEventListener("paste", (event) => {
    if (!event.target.closest?.("[data-chiselo-lite-editable]")) return;
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!text) return;
    event.preventDefault();
    insertPlainTextAtSelection(text);
    updateStatus("有未导出的修改");
  }, true);

  installToolbar();
  window.__chiseloLiteEditor = { cleanHTML, setEditing, saveDraft, loadDraft, restoreInitial, downloadHTML };
})();
</script>
"""#

    func attachWebView(_ webView: WKWebView) {
        self.webView = webView
    }

    #if DEBUG
    func prepareDocumentOperationForTesting() {
        documentSessionToken = UUID().uuidString
        documentMutationRevision = 0
        isDocumentRuntimeReady = true
    }
    #endif

    private func beginDocumentSession() -> String {
        let token = UUID().uuidString
        documentSessionToken = token
        documentMutationRevision = 0
        isDocumentRuntimeReady = false
        sourceDraftValidationRequestID += 1
        stylesheetValidationRequestID += 1
        return token
    }

    private func isCurrentDocumentSession(_ token: String) -> Bool {
        documentSessionToken == token && activeTabID != nil
    }

    private func isCurrentDocumentSession(_ token: String?) -> Bool {
        token.map(isCurrentDocumentSession) ?? false
    }

    func handleBridgeMessage(_ body: [String: Any]) {
        guard let type = body["type"] as? String else { return }
        if type != "bridgeReady" {
            guard let expectedSession = documentSessionToken,
                  body["sessionID"] as? String == expectedSession else {
                return
            }
        }

        do {
            switch type {
            case "bridgeReady":
                applyEditorBackdrop()
                if let activeTabID {
                    updatePublished(\.status, to: "编辑器已就绪")
                    loadTab(id: activeTabID)
                } else {
                    updatePublished(\.status, to: "打开项目或拖入 HTML 文件开始")
                }

            case "selectionChanged":
                guard hasOpenDocument else {
                    updatePublished(\.selectedElement, to: nil)
                    updatePublished(\.selectionPath, to: nil)
                    return
                }
                let message = EditorBridgeDecoder.selectionMessage(from: body)
                updatePublished(\.selectedSlideIndex, to: message.slideIndex ?? selectedSlideIndex)
                updatePublished(\.selectedElement, to: message.element)
                updatePublished(\.selectionPath, to: message.path)
                if let element = message.element {
                    updatePublished(\.status, to: "已选中 \(element.semanticLabel ?? element.tagName ?? element.type)")
                } else {
                    updatePublished(\.status, to: "未选中对象")
                }

            case "deckChanged":
                guard hasOpenDocument else {
                    updatePublished(\.deck, to: nil)
                    updatePublished(\.selectedElement, to: nil)
                    updatePublished(\.selectedSlideIndex, to: 0)
                    updatePublished(\.selectionPath, to: nil)
                    updatePublished(\.htmlTree, to: [])
                    updatePublished(\.htmlDiagnostics, to: .empty)
                    resetHTMLVisualSnapshots()
                    refreshDocumentStats()
                    return
                }
                let data = try JSONSerialization.data(withJSONObject: body, options: [])
                let message = try JSONDecoder().decode(BridgeDeckMessage.self, from: data)
                updatePublished(\.deck, to: message.deck)
                updatePublished(\.htmlTree, to: [])
                updatePublished(\.htmlDiagnostics, to: .empty)
                resetHTMLVisualSnapshots()
                updatePublished(\.documentMode, to: "deck")
                updatePublished(\.selectedSlideIndex, to: message.slideIndex ?? selectedSlideIndex)
                updatePublished(\.status, to: "页面已更新")
                refreshDocumentStats()

            case "htmlTreeChanged":
                guard hasOpenDocument else {
                    updatePublished(\.htmlTree, to: [])
                    updatePublished(\.htmlDiagnostics, to: .empty)
                    refreshDocumentStats()
                    return
                }
                let data = try JSONSerialization.data(withJSONObject: body, options: [])
                let message = try JSONDecoder().decode(BridgeHTMLTreeMessage.self, from: data)
                updatePublished(\.htmlTree, to: message.tree)
                if let diagnostics = message.diagnostics {
                    updatePublished(\.htmlDiagnostics, to: diagnostics)
                }
                refreshDocumentStats()
                capturePendingHTMLVisualBaselineIfNeeded()

            case "htmlDiagnosticsChanged":
                guard hasOpenDocument else {
                    updatePublished(\.htmlDiagnostics, to: .empty)
                    return
                }
                let data = try JSONSerialization.data(withJSONObject: body, options: [])
                let message = try JSONDecoder().decode(BridgeHTMLDiagnosticsMessage.self, from: data)
                updatePublished(\.htmlDiagnostics, to: message.diagnostics)

            case "historyChanged":
                guard hasOpenDocument else {
                    resetEditorHistoryState()
                    return
                }
                let data = try JSONSerialization.data(withJSONObject: body, options: [])
                let message = try JSONDecoder().decode(BridgeHistoryMessage.self, from: data)
                updatePublished(\.canUndoEdit, to: message.canUndo)
                updatePublished(\.canRedoEdit, to: message.canRedo)
                updatePublished(\.undoDepth, to: max(0, message.undoDepth ?? 0))
                updatePublished(\.redoDepth, to: max(0, message.redoDepth ?? 0))
                updatePublished(\.nextUndoLabel, to: normalizedHistoryLabel(message.nextUndoLabel))
                updatePublished(\.nextRedoLabel, to: normalizedHistoryLabel(message.nextRedoLabel))

            case "documentDirty":
                markActiveTabDirty()
                presentBackupReminderBeforeFirstEditIfNeeded()

            case "documentClean":
                markActiveTabCleanAfterUndo()

            case "requestReplaceImage":
                replaceSelectedImage()

            default:
                break
            }
        } catch {
            updatePublished(\.status, to: "Bridge decode failed: \(error.localizedDescription)")
        }
    }

    func setEditorBackdrop(_ backdrop: EditorBackdrop) {
        editorBackdrop = backdrop
        UserDefaults.standard.set(backdrop.rawValue, forKey: editorBackdropDefaultsKey)
        applyEditorBackdrop()
    }

    func setWorkspaceMode(_ mode: WorkspaceMode) {
        workspaceMode = mode
        UserDefaults.standard.set(mode.rawValue, forKey: workspaceModeDefaultsKey)
        status = mode == .ordinary ? "已切换到普通模式" : "已显示高级编辑工具"
    }

    func setHTMLPreviewDevice(_ device: HTMLPreviewDevice) {
        htmlPreviewDevice = device
        guard documentMode == "html" else { return }
        let width = device.viewportWidth.map(String.init) ?? "null"
        runJavaScript("window.ChiseloEditor?.setHTMLPreviewWidth?.(\(width));")
        status = device.viewportWidth.map { "正在以 \($0)px 检查\(device.title)布局" } ?? "已恢复 HTML 原始宽度"
    }

    func setHTMLZoomPreset(_ preset: String) {
        guard documentMode == "html" else { return }
        guard let literal = jsStringLiteral(preset) else { return }
        runJavaScript("window.ChiseloEditor?.setHTMLZoomPreset?.(\(literal));")
        status = preset == "fit-width" ? "已按指令适应当前编辑区宽度" : "已恢复 100% 显示"
    }

    func setActiveHTMLRuntimeMode(_ mode: HTMLRuntimeMode) {
        guard documentMode == "html", let activeTabID, let index = activeTabIndex else { return }
        guard tabs[index].runtimeMode != mode else { return }
        guard activeDocumentOperationToken == nil,
              openRequestToken == nil,
              !isDocumentOperationInProgress,
              !isCapturingTabSnapshot else {
            status = "请等待当前文档操作完成后再切换运行模式"
            return
        }

        if mode == .live {
            let alert = NSAlert()
            alert.messageText = "允许运行这个 HTML 的脚本？"
            alert.informativeText = "动态兼容模式会运行页面自带 JavaScript、表单并加载远程资源。只对来源可信的 HTML 启用；普通 HTML 建议保持静态安全模式。"
            alert.alertStyle = .warning
            alert.addButton(withTitle: "启用动态兼容")
            alert.addButton(withTitle: "取消")
            guard alert.runModal() == .alertFirstButtonReturn else {
                status = "已保持静态安全模式"
                return
            }
        }

        guard self.activeTabID == activeTabID, let context = beginDocumentOperation() else { return }
        captureActiveTabSnapshot(force: true) { [weak self] snapshotSucceeded in
            guard let self else { return }
            guard snapshotSucceeded else {
                self.finishDocumentOperation(context)
                return
            }
            guard self.isCurrentDocumentOperation(context) else {
                self.finishDocumentOperation(context)
                self.status = "切换期间文档已发生变化，请重试"
                return
            }

            self.applyHTMLRuntimeSecurity(mode) { [weak self] result in
                guard let self else { return }
                guard self.isCurrentDocumentSession(context.documentSessionToken),
                      self.activeTabID == context.tabID,
                      let currentIndex = self.tabs.firstIndex(where: { $0.id == context.tabID }) else {
                    self.finishDocumentOperation(context)
                    return
                }
                switch result {
                case .success:
                    guard self.isCurrentDocumentOperation(context) else {
                        self.applyHTMLRuntimeSecurity(context.runtimeMode) { [weak self] restored in
                            guard let self else { return }
                            defer { self.finishDocumentOperation(context) }
                            guard self.isCurrentDocumentSession(context.documentSessionToken) else { return }
                            if case .failure(let error) = restored {
                                self.status = "恢复运行模式失败：\(error.localizedDescription)"
                            } else {
                                self.status = "切换期间文档已发生变化，请重试"
                            }
                        }
                        return
                    }
                    self.tabs[currentIndex].runtimeMode = mode
                    self.finishDocumentOperation(context)
                    self.loadTab(id: activeTabID)
                    self.status = mode == .safe ? "已切换到静态安全模式" : "已启用动态兼容模式"
                case .failure(let error):
                    self.finishDocumentOperation(context)
                    self.status = "无法切换运行模式：\(error.localizedDescription)"
                }
            }
        }
    }

    func openDeck() {
        guard !isDocumentOperationInProgress else {
            status = "请等待当前保存、导出或转换完成"
            return
        }

        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = openContentTypes

        guard panel.runModal() == .OK else { return }
        openDroppedURLs(panel.urls)
    }

    func activateTab(_ id: UUID) {
        guard !isCapturingHTMLVisualSnapshot else {
            status = "画面对比捕获完成后即可切换标签页"
            return
        }
        guard !isDocumentOperationInProgress else {
            status = "当前文档操作完成后才能切换标签页"
            return
        }
        guard activeTabID != id, tabs.contains(where: { $0.id == id }) else { return }
        captureActiveTabSnapshot { [weak self] in
            self?.loadTab(id: id)
        }
    }

    func closeTab(_ id: UUID) {
        requestCloseTab(id)
    }

    func requestCloseTab(_ id: UUID) {
        guard !isDocumentOperationInProgress else {
            status = "当前文档操作完成后才能关闭标签页"
            return
        }
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return }
        guard tabs[index].hasUnsavedChanges else {
            closeTabImmediately(id)
            return
        }

        let finish: () -> Void = { [weak self] in
            self?.presentCloseConfirmation(for: id)
        }
        if activeTabID == id {
            captureActiveTabSnapshot(completion: finish)
        } else {
            finish()
        }
    }

    private func closeTabImmediately(_ id: UUID) {
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return }
        let wasActive = activeTabID == id
        tabSafetyInfo.removeValue(forKey: id)
        tabs.remove(at: index)

        guard wasActive else { return }

        if tabs.isEmpty {
            resetToWelcome()
            return
        }

        let nextIndex = min(index, tabs.count - 1)
        loadTab(id: tabs[nextIndex].id)
    }

    private func presentCloseConfirmation(for id: UUID) {
        guard let index = tabs.firstIndex(where: { $0.id == id }), tabs[index].hasUnsavedChanges else {
            closeTabImmediately(id)
            return
        }

        let alert = NSAlert()
        alert.messageText = "保存对「\(tabs[index].title)」的修改吗？"
        alert.informativeText = "未保存的修改会在关闭标签页后丢失。"
        alert.alertStyle = .warning
        alert.addButton(withTitle: "保存")
        alert.addButton(withTitle: "取消")
        alert.addButton(withTitle: "不保存")

        switch alert.runModal() {
        case .alertFirstButtonReturn:
            if saveTabSnapshot(id: id) {
                closeTabImmediately(id)
            }
        case .alertThirdButtonReturn:
            closeTabImmediately(id)
        default:
            status = "已取消关闭"
        }
    }

    func prepareForApplicationTermination(completion: @escaping (Bool) -> Void) {
        captureActiveTabSnapshot(force: true) { [weak self] snapshotSucceeded in
            Task { @MainActor in
                guard let self else {
                    completion(true)
                    return
                }
                guard snapshotSucceeded else {
                    self.status = "无法读取当前文档，已取消退出以保护未保存修改"
                    completion(false)
                    return
                }

                let unsavedIDs = self.tabs.filter(\.hasUnsavedChanges).map(\.id)
                guard !unsavedIDs.isEmpty else {
                    completion(true)
                    return
                }

                let alert = NSAlert()
                alert.messageText = unsavedIDs.count == 1
                    ? "退出前保存修改吗？"
                    : "退出前保存 \(unsavedIDs.count) 个已修改文档吗？"
                alert.informativeText = "不保存退出会丢失尚未写入文件的修改。"
                alert.alertStyle = .warning
                alert.addButton(withTitle: "全部保存并退出")
                alert.addButton(withTitle: "取消")
                alert.addButton(withTitle: "不保存退出")

                switch alert.runModal() {
                case .alertFirstButtonReturn:
                    for id in unsavedIDs where !self.saveTabSnapshot(id: id) {
                        completion(false)
                        return
                    }
                    completion(true)
                case .alertThirdButtonReturn:
                    completion(true)
                default:
                    self.status = "已取消退出"
                    completion(false)
                }
            }
        }
    }

    func openDroppedURLs(_ urls: [URL]) {
        guard !isDocumentOperationInProgress else {
            status = "当前文档操作完成后才能打开其他文件"
            isFileDropTargeted = false
            return
        }

        let openableURLs = urls.filter(canOpenURL)
        guard !openableURLs.isEmpty else {
            status = "拖入 HTML、HTM、XHTML 或 Chiselo 项目文件即可打开"
            isFileDropTargeted = false
            return
        }

        isFileDropTargeted = false
        status = openableURLs.count == 1 ? "正在打开 \(openableURLs[0].lastPathComponent)..." : "正在打开 \(openableURLs.count) 个文件..."
        let requestToken = UUID()
        openRequestToken = requestToken
        isDocumentOperationInProgress = true
        captureActiveTabSnapshot(force: true) { [weak self] snapshotSucceeded in
            Task { @MainActor in
                guard let self, self.openRequestToken == requestToken else { return }
                guard snapshotSucceeded else {
                    self.finishOpenRequest(requestToken)
                    self.status = "无法读取当前文档，已取消打开其他文件"
                    return
                }

                DispatchQueue.global(qos: .userInitiated).async {
                    let results = openableURLs.map(readOpenTabPayload)

                    DispatchQueue.main.async { [weak self] in
                        Task { @MainActor in
                            guard let self, self.openRequestToken == requestToken else { return }
                            defer { self.finishOpenRequest(requestToken) }
                            self.applyOpenTabReadResults(results)
                        }
                    }
                }
            }
        }
    }

    private func finishOpenRequest(_ token: UUID) {
        guard openRequestToken == token else { return }
        openRequestToken = nil
        isDocumentOperationInProgress = false
    }

    func openDroppedFiles(from providers: [NSItemProvider]) -> Bool {
        let fileProviders = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }
        guard !fileProviders.isEmpty else { return false }

        let group = DispatchGroup()
        var urls: [URL] = []
        let lock = NSLock()

        for provider in fileProviders {
            group.enter()
            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
                defer { group.leave() }

                let url: URL?
                if let itemURL = item as? URL {
                    url = itemURL
                } else if let data = item as? Data {
                    url = URL(dataRepresentation: data, relativeTo: nil)
                } else if let string = item as? String {
                    url = URL(string: string)
                } else {
                    url = nil
                }

                if let url {
                    lock.lock()
                    urls.append(url)
                    lock.unlock()
                }
            }
        }

        group.notify(queue: .main) { [weak self] in
            Task { @MainActor in
                self?.openDroppedURLs(urls)
            }
        }

        return true
    }

    func setFileDropTargeted(_ targeted: Bool) {
        guard isFileDropTargeted != targeted else { return }
        isFileDropTargeted = targeted
    }

    private func presentBackupReminderBeforeFirstEditIfNeeded() {
        guard let activeTabID,
              var safety = tabSafetyInfo[activeTabID],
              !safety.editWarningShown else {
            return
        }

        safety.editWarningShown = true
        tabSafetyInfo[activeTabID] = safety

        // documentDirty may arrive during pointerdown. A modal run loop steals
        // pointerup and breaks the first drag; the existing status/banner is safe.
        status = activeBackupReminderText ?? "保存前会自动保留版本快照"
    }

    func saveDeck() {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        if documentMode == "html" {
            saveCurrentHTML()
            return
        }

        guard let json = deckJSON else {
            status = "当前没有可保存的固定画布项目"
            return
        }

        guard let url = openedURL ?? chooseSaveURL(defaultName: "chiselo-project.aislide", contentTypes: deckContentTypes) else { return }

        do {
            let snapshotURL = try safeFileHistory.protectFileBeforeOverwrite(at: url, fallbackExtension: "aislide")
            try json.write(to: url, atomically: true, encoding: .utf8)
            openedURL = url
            updateActiveTabAfterSave(url: url, mode: "deck", content: json)
            status = safeFileHistory.saveStatus(for: url, snapshotURL: snapshotURL)
        } catch {
            status = "Save failed: \(error.localizedDescription)"
        }
    }

    @discardableResult
    private func saveTabSnapshot(id: UUID) -> Bool {
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return false }
        if id == activeTabID && !isDocumentRuntimeReady {
            status = "编辑器文档尚未安全载入，请先重新打开"
            return false
        }
        let tab = tabs[index]

        if tab.mode == "html" {
            guard let url = tab.url ?? chooseSaveURL(defaultName: "document.html", contentTypes: [.html]) else {
                status = "已取消保存"
                return false
            }

            if tab.url != nil {
                guard let diagnostics = tab.diagnostics else {
                    activateTab(id)
                    status = "请在此标签页完成预检后保存"
                    return false
                }
                switch presentHTMLSaveReviewIfNeeded(url: url, diagnostics: diagnostics, tabID: id) {
                case .save: break
                case .review:
                    activateTab(id)
                    isExportPreflightPresented = true
                    return false
                case .cancel:
                    status = "已取消保存"
                    return false
                }
            }
            do {
                let payload = HTMLDocumentSavePayload(html: tab.content, localStylesheets: tab.localStylesheets)
                let persistence = try persistHTMLDocumentSavePayload(payload, to: url, safeFileHistory: safeFileHistory)
                tabs[index].url = url
                tabs[index].title = tabTitle(for: url)
                tabs[index].originalContent = normalizeHTMLUTF8Declaration(tab.content)
                tabs[index].content = normalizeHTMLUTF8Declaration(tab.content)
                tabs[index].localStylesheets = []
                tabs[index].dirtyStylesheetFileURLs = []
                tabs[index].needsSnapshot = false
                tabs[index].hasUnsavedChanges = false
                if activeTabID == id {
                    openedURL = url
                    markEditorSaved(tabs[index].content)
                }
                status = htmlSaveStatus(for: url, persistence: persistence)
                return true
            } catch {
                status = "Save failed: \(error.localizedDescription)"
                return false
            }
        }

        guard let url = tab.url ?? chooseSaveURL(defaultName: "chiselo-project.aislide", contentTypes: deckContentTypes) else {
            status = "已取消保存"
            return false
        }

        do {
            let snapshotURL = try safeFileHistory.protectFileBeforeOverwrite(at: url, fallbackExtension: "aislide")
            try tab.content.write(to: url, atomically: true, encoding: .utf8)
            tabs[index].url = url
            tabs[index].title = tabTitle(for: url)
            tabs[index].originalContent = tab.content
            tabs[index].content = tab.content
            tabs[index].needsSnapshot = false
            tabs[index].hasUnsavedChanges = false
            if activeTabID == id {
                openedURL = url
                clearEditorDirtyFlag()
            }
            status = safeFileHistory.saveStatus(for: url, snapshotURL: snapshotURL)
            return true
        } catch {
            status = "Save failed: \(error.localizedDescription)"
            return false
        }
    }

    func revealSafetyFolder() {
        guard let openedURL else {
            status = "当前文件还没有保存位置"
            return
        }

        let historyDirectory = safeFileHistory.historyDirectory(for: openedURL)
        if FileManager.default.fileExists(atPath: historyDirectory.path) {
            NSWorkspace.shared.open(historyDirectory)
            status = "已打开版本快照目录"
            return
        }

        NSWorkspace.shared.activateFileViewerSelecting([openedURL])
        status = "还没有保存快照，已显示当前文件位置"
    }

    func revealLocalResource(urlString: String) {
        guard let url = URL(string: urlString), url.isFileURL else {
            status = "当前写回来源不是本地文件"
            return
        }

        NSWorkspace.shared.activateFileViewerSelecting([url])
        status = "已定位 \(url.lastPathComponent)"
    }

    func selectNodesForSelectedStylesheetRule() {
        guard hasOpenDocument, documentMode == "html" else {
            status = "请先打开 HTML 文件"
            return
        }

        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.selectNodesForSelectedStylesheetRule?.() ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "定位规则命中对象失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.status = "定位规则命中对象失败：编辑器未返回结果"
                    return
                }

                if (object["ok"] as? Bool) == true {
                    if let element = EditorBridgeDecoder.element(object["element"]) {
                        self.updatePublished(\.selectedElement, to: element)
                        self.updatePublished(\.selectionPath, to: element.htmlPath)
                    }
                    let selector = (object["selector"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "当前规则"
                    let count = object["count"] as? Int ?? 0
                    self.status = "\(selector) 命中 \(max(1, count)) 个对象"
                } else {
                    self.status = object["reason"] as? String ?? "定位规则命中对象失败"
                }
            }
        }
    }

    func presentHistoryBrowser() {
        guard openedURL != nil else {
            status = "当前文件还没有保存位置"
            return
        }

        refreshHistorySnapshots()
        isHistoryBrowserPresented = true
        status = historySnapshots.isEmpty ? "没有找到可恢复的版本快照" : "已打开版本历史"
    }

    func refreshHistorySnapshots() {
        guard let openedURL else {
            historySnapshots = []
            selectedHistorySnapshotID = nil
            return
        }

        do {
            let snapshots = try safeFileHistory.versionSnapshots(for: openedURL)
            let previousSelection = selectedHistorySnapshotID
            updatePublished(\.historySnapshots, to: snapshots)
            if let previousSelection, snapshots.contains(where: { $0.id == previousSelection }) {
                selectedHistorySnapshotID = previousSelection
            } else {
                selectedHistorySnapshotID = snapshots.first?.id
            }
        } catch {
            historySnapshots = []
            selectedHistorySnapshotID = nil
            status = "读取版本历史失败：\(error.localizedDescription)"
        }
    }

    func restoreSelectedHistorySnapshot() {
        guard let selectedHistorySnapshotID,
              let snapshot = historySnapshots.first(where: { $0.id == selectedHistorySnapshotID }) else {
            status = "请选择一个版本快照"
            return
        }

        restoreSnapshot(at: snapshot.url)
    }

    func restoreLatestSnapshot() {
        guard let openedURL else {
            status = "当前文件还没有保存位置"
            return
        }

        do {
            guard let snapshotURL = try safeFileHistory.latestVersionSnapshot(for: openedURL) else {
                status = "没有找到可恢复的版本快照"
                return
            }

            restoreSnapshot(at: snapshotURL)
        } catch {
            status = "恢复失败：\(error.localizedDescription)"
        }
    }

    private func restoreSnapshot(at snapshotURL: URL) {
        guard activeDocumentOperationToken == nil,
              openRequestToken == nil,
              !isDocumentOperationInProgress,
              !isCapturingTabSnapshot else {
            status = "当前文档操作完成后才能恢复版本快照"
            return
        }
        guard let openedURL else {
            status = "当前文件还没有保存位置"
            return
        }

        do {
            guard FileManager.default.fileExists(atPath: snapshotURL.path) else {
                status = "快照不存在或已被移动"
                refreshHistorySnapshots()
                return
            }

            let alert = NSAlert()
            alert.messageText = "恢复这个 Chiselo 快照？"
            alert.informativeText = "将用 \(snapshotURL.lastPathComponent) 覆盖当前文件。覆盖前会先为当前文件再保存一份快照。"
            alert.alertStyle = .warning
            alert.addButton(withTitle: "恢复")
            alert.addButton(withTitle: "取消")

            guard alert.runModal() == .alertFirstButtonReturn else {
                status = "已取消恢复"
                return
            }

            _ = try safeFileHistory.protectFileBeforeOverwrite(
                at: openedURL,
                fallbackExtension: documentMode == "html" ? "html" : "aislide"
            )
            try restoreSnapshotFile(from: snapshotURL, to: openedURL)

            let restoredContent = try readTextFile(at: openedURL)
            updateActiveTabAfterSave(url: openedURL, mode: documentMode, content: restoredContent)

            if documentMode == "html" {
                importHTML(restoredContent, from: openedURL)
            } else {
                loadDeckJSON(restoredContent)
            }

            refreshHistorySnapshots()
            status = "已恢复 \(snapshotURL.lastPathComponent)"
        } catch {
            status = "恢复失败：\(error.localizedDescription)"
        }
    }

    func exportHTML() {
        guard let context = beginDocumentOperation() else { return }

        exportCurrentHTML(for: context) { [weak self] result in
            guard let self else { return }
            defer { self.finishDocumentOperation(context) }
            switch result {
            case .success(let html):
                self.saveHTML(html)
            case .failure(let error):
                self.status = "Export failed: \(error.localizedDescription)"
            }
        }
    }

    func exportEditableHTML() {
        guard let context = beginDocumentOperation() else { return }

        exportCurrentHTML(for: context) { [weak self] result in
            guard let self else { return }
            defer { self.finishDocumentOperation(context) }
            switch result {
            case .success(let html):
                let editableHTML = self.selfEditableHTML(from: html)
                self.saveHTML(editableHTML, defaultName: self.editableHTMLDefaultName(for: context.url))
            case .failure(let error):
                self.status = "Export failed: \(error.localizedDescription)"
            }
        }
    }

    func exportPDF() {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        guard let context = beginDocumentOperation() else { return }
        guard let url = chooseSaveURL(defaultName: "document.pdf", contentTypes: [.pdf]) else {
            finishDocumentOperation(context)
            return
        }
        status = "Rendering PDF..."

        exportCurrentHTML(for: context, rendering: true) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let html):
                self.renderExport(html: html, outputURL: url, format: .pdf, context: context) {
                    self.finishDocumentOperation(context)
                }
            case .failure(let error):
                self.status = "Export failed: \(error.localizedDescription)"
                self.finishDocumentOperation(context)
            }
        }
    }

    func exportPPTX() {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        guard let context = beginDocumentOperation() else { return }
        guard let url = chooseSaveURL(defaultName: "document.pptx", contentTypes: [pptxContentType]) else {
            finishDocumentOperation(context)
            return
        }
        status = "Exporting editable PPTX..."

        exportCurrentHTML(for: context, rendering: true) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let html):
                self.renderExport(html: html, outputURL: url, format: .pptx, context: context) {
                    self.finishDocumentOperation(context)
                }
            case .failure(let error):
                self.status = "Export failed: \(error.localizedDescription)"
                self.finishDocumentOperation(context)
            }
        }
    }

    func presentExportPreflight() {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        refreshHTMLDiagnostics()
        refreshHTMLVisualReviewSnapshot()
        isExportPreflightPresented = true
        status = "已打开导出预检"
    }

    func freezeCurrentHTMLLayout() {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        guard documentMode == "html" else {
            status = "转为可编辑版适用于 HTML 文档模式"
            return
        }
        guard let context = beginDocumentOperation() else { return }

        status = "正在转换可编辑版..."

        exportCurrentHTML(for: context) { [weak self] result in
            guard let self else { return }
            guard case .success(let html) = result else {
                if case .failure(let error) = result {
                    self.status = "转换可编辑版失败：\(error.localizedDescription)"
                } else {
                    self.status = "转换可编辑版失败：无法读取 HTML"
                }
                self.finishDocumentOperation(context)
                return
            }

            guard let data = html.data(using: .utf8) else {
                self.status = "转换可编辑版失败：无法编码 HTML"
                self.finishDocumentOperation(context)
                return
            }

            let base64 = data.base64EncodedString()
            let baseHref = context.url?.deletingLastPathComponent().absoluteString ?? ""
            guard let baseLiteral = self.jsStringLiteral(baseHref) else {
                self.status = "转换可编辑版失败：无法解析资源路径"
                self.finishDocumentOperation(context)
                return
            }

            let script = """
            window.ChiseloEditor?.importHTMLFromBase64('\(base64)', \(baseLiteral))
              .then(deck => JSON.stringify(deck));
            """

            guard let webView = self.webView else {
                self.status = "转换可编辑版失败：编辑器尚未准备好"
                self.finishDocumentOperation(context)
                return
            }

            webView.evaluateJavaScript(script) { [weak self] result, error in
                Task { @MainActor in
                    guard let self else { return }
                    guard self.isCurrentDocumentOperation(context) else {
                        self.status = "转换期间文档已发生变化，已取消转换"
                        self.finishDocumentOperation(context)
                        return
                    }

                    if let error {
                        self.status = "转换可编辑版失败：\(error.localizedDescription)"
                        self.finishDocumentOperation(context)
                        return
                    }

                    guard let json = result as? String, !json.isEmpty else {
                        self.status = "转换可编辑版失败：没有可编辑对象结构"
                        self.finishDocumentOperation(context)
                        return
                    }

                    let id = UUID()
                    let title = self.frozenLayoutTitle(for: context.title)
                    self.tabs.append(EditorTab(
                        id: id,
                        title: title,
                        url: nil,
                        mode: "deck",
                        content: json,
                        needsSnapshot: false,
                        hasUnsavedChanges: true
                    ))
                    self.activeTabID = id
                    self.openedURL = nil
                    self.loadDeckJSON(json)
                    self.status = "已转换为可编辑版：\(title)"
                    self.finishDocumentOperation(context)
                }
            }
        }
    }

    private func exportCurrentHTML(
        for context: DocumentOperationContext,
        rendering: Bool = false,
        completion: @escaping (Result<String, Error>) -> Void
    ) {
        guard isCurrentDocumentOperation(context) else {
            completion(.failure(DocumentOperationError.documentChanged))
            return
        }
        guard let webView else {
            completion(.failure(DocumentOperationError.webViewUnavailable))
            return
        }

        webView.evaluateJavaScript(rendering ? "window.ChiseloEditor?.exportHTMLForRendering();" : "window.ChiseloEditor?.exportHTML();") { [weak self] result, error in
            Task { @MainActor in
                guard let self else { return }

                if let error {
                    completion(.failure(error))
                    return
                }

                guard let html = result as? String else {
                    completion(.failure(DocumentOperationError.noHTMLReturned))
                    return
                }

                guard self.isCurrentDocumentOperation(context) else {
                    completion(.failure(DocumentOperationError.documentChanged))
                    return
                }
                completion(.success(html))
            }
        }
    }

    private func renderExport(
        html: String,
        outputURL: URL,
        format: RenderExportFormat,
        context: DocumentOperationContext,
        completion: @escaping () -> Void
    ) {
        let baseURL = context.url?.deletingLastPathComponent()
        let exporter = HTMLRenderExporter(
            html: html,
            baseURL: baseURL,
            trustedContent: context.runtimeMode == .live
        )
        activeRenderExporter = exporter

        if format == .pptx {
            exporter.renderEditablePages { [weak self] result in
                Task { @MainActor in
                    guard let self else { return }
                    self.activeRenderExporter = nil

                    switch result {
                    case .success(let pages):
                        do {
                            try HTMLRenderExporter.writeEditablePPTX(pages: pages, to: outputURL, baseURL: baseURL)
                            self.status = "Exported editable \(outputURL.lastPathComponent) (\(pages.count) page\(pages.count == 1 ? "" : "s"))"
                        } catch {
                            self.status = "Export failed: \(error.localizedDescription)"
                        }

                    case .failure(let error):
                        self.status = "Export failed: \(error.localizedDescription)"
                    }
                    completion()
                }
            }
            return
        }

        exporter.renderPDFPages { [weak self] result in
            Task { @MainActor in
                guard let self else { return }
                self.activeRenderExporter = nil
                do {
                    let pages = try result.get()
                    try HTMLRenderExporter.writeVectorPDF(pages: pages, to: outputURL)
                    self.status = "已导出可搜索 PDF：\(outputURL.lastPathComponent)（\(pages.count) 页）"
                } catch {
                    self.status = "Export failed: \(error.localizedDescription)"
                }
                completion()
            }
        }
    }

    func replaceSelectedImage() {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        guard documentMode == "html" else {
            status = "图片替换适用于 HTML 文档模式"
            return
        }

        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.allowedContentTypes = imageContentTypes

        guard panel.runModal() == .OK, let url = panel.url else { return }

        do {
            let data = try Data(contentsOf: url)
            let mimeType = imageMIMEType(for: url)
            let base64 = data.base64EncodedString()
            guard let mimeLiteral = jsStringLiteral(mimeType) else { return }

            webView?.evaluateJavaScript("window.ChiseloEditor?.replaceSelectedImageFromBase64(\(mimeLiteral), '\(base64)');") { [weak self] result, error in
                Task { @MainActor in
                    guard let self else { return }

                    if let error {
                        self.status = "Replace image failed: \(error.localizedDescription)"
                        return
                    }

                    if result == nil || result is NSNull {
                        self.status = "Select an image element first"
                    } else {
                        self.status = "Replaced image with \(url.lastPathComponent)"
                    }
                }
            }
        } catch {
            status = "Replace image failed: \(error.localizedDescription)"
        }
    }

    func editorCommand(_ command: String) {
        guard hasOpenDocument else {
            status = "请先打开项目或拖入 HTML 文件"
            return
        }

        runJavaScript("window.ChiseloEditor?.command('\(command)');")
    }

    func selectSlide(index: Int) {
        runJavaScript("window.ChiseloEditor?.selectSlide(\(index));")
    }

    func selectElement(id: String) {
        if let element = currentSlideElements.first(where: { $0.id == id }) {
            updatePublished(\.selectedElement, to: element)
        }

        guard let literal = jsStringLiteral(id) else { return }
        runJavaScript("window.ChiseloEditor?.selectElementById(\(literal));")
    }

    private func applyEditorBackdrop() {
        guard let literal = jsStringLiteral(editorBackdrop.rawValue) else { return }
        runJavaScript("window.ChiseloEditor?.setBackdropStyle?.(\(literal));")
    }

    private func markActiveTabDirty() {
        guard let index = activeTabIndex else { return }
        documentMutationRevision += 1
        if !tabs[index].needsSnapshot {
            tabs[index].needsSnapshot = true
        }
        if !tabs[index].hasUnsavedChanges {
            tabs[index].hasUnsavedChanges = true
        }
    }

    private func markActiveTabCleanAfterUndo() {
        guard let index = activeTabIndex else { return }
        tabs[index].hasUnsavedChanges = false
        tabs[index].needsSnapshot = false
    }

    private func clearEditorDirtyFlag() {
        runJavaScript("window.ChiseloEditor?.clearDirty?.();")
    }

    private func markEditorSaved(_ content: String) {
        let base64 = Data(content.utf8).base64EncodedString()
        runJavaScript("window.ChiseloEditor?.markSavedFromBase64?.('\(base64)');")
    }

    private func resetHTMLVisualSnapshots() {
        htmlVisualBaselineImage = nil
        pendingHTMLVisualBaselineCapture = false
        isCapturingHTMLVisualSnapshot = false
        updatePublished(\.htmlVisualSnapshotPair, to: .empty)
    }

    func selectHTMLNode(id: String) {
        guard let literal = jsStringLiteral(id) else { return }
        runJavaScript("window.ChiseloEditor?.selectHTMLById(\(literal));")
    }

    func applySelectedHTMLSource(_ html: String) {
        guard hasOpenDocument, documentMode == "html" else {
            status = "请先打开 HTML 文件"
            return
        }

        guard let literal = jsStringLiteral(html) else {
            status = "源码片段包含无法提交的字符"
            return
        }

        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.applySelectedHTMLSource?.(\(literal)) ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "源码片段应用失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.status = "源码片段应用失败：编辑器未返回结果"
                    return
                }

                if (object["ok"] as? Bool) == true {
                    if let element = EditorBridgeDecoder.element(object["element"]) {
                        self.updatePublished(\.selectedElement, to: element)
                        self.updatePublished(\.selectionPath, to: element.htmlPath)
                    }
                    self.updatePublished(\.sourceDraftMappingSummary, to: nil)
                    self.refreshHTMLDiagnostics()
                    self.status = "已应用源码片段，可用撤销恢复"
                } else {
                    self.status = object["reason"] as? String ?? "源码片段应用失败"
                }
            }
        }
    }

    func applySelectedHTMLAttributes(className: String, inlineStyle: String, linkHref: String, linkTarget: String) {
        guard hasOpenDocument, documentMode == "html" else {
            status = "请先打开 HTML 文件"
            return
        }

        let payload = [
            "className": className,
            "inlineStyle": inlineStyle,
            "linkHref": linkHref,
            "linkTarget": linkTarget
        ]

        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
              let json = String(data: data, encoding: .utf8) else {
            status = "HTML 属性包含无法提交的字符"
            return
        }

        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.applySelectedHTMLAttributes?.(\(json)) ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "HTML 属性应用失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.status = "HTML 属性应用失败：编辑器未返回结果"
                    return
                }

                if (object["ok"] as? Bool) == true {
                    if let element = EditorBridgeDecoder.element(object["element"]) {
                        self.updatePublished(\.selectedElement, to: element)
                        self.updatePublished(\.selectionPath, to: element.htmlPath)
                    }
                    self.refreshHTMLDiagnostics()
                    self.status = "已应用当前对象 HTML 属性，可用撤销恢复"
                } else {
                    self.status = object["reason"] as? String ?? "HTML 属性应用失败"
                }
            }
        }
    }

    func applySelectedStylesheetRule(_ ruleText: String) {
        guard hasOpenDocument, documentMode == "html" else {
            status = "请先打开 HTML 文件"
            return
        }

        guard let literal = jsStringLiteral(ruleText) else {
            status = "CSS 规则包含无法提交的字符"
            return
        }

        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.applySelectedStylesheetRule?.(\(literal)) ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "CSS 规则应用失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.status = "CSS 规则应用失败：编辑器未返回结果"
                    return
                }

                if (object["ok"] as? Bool) == true {
                    if let element = EditorBridgeDecoder.element(object["element"]) {
                        self.updatePublished(\.selectedElement, to: element)
                        self.updatePublished(\.selectionPath, to: element.htmlPath)
                    }
                    self.refreshHTMLDiagnostics()
                    self.status = "已应用当前 CSS 规则，可用撤销恢复"
                } else {
                    self.status = object["reason"] as? String ?? "CSS 规则应用失败"
                }
            }
        }
    }

    func validateSelectedStylesheetRuleDraft(_ ruleText: String, completion: @escaping (String?) -> Void) {
        guard hasOpenDocument, documentMode == "html" else {
            completion(nil)
            return
        }

        guard let literal = jsStringLiteral(ruleText) else {
            completion("CSS 规则包含无法提交的字符")
            return
        }
        guard let webView, let sessionID = documentSessionToken else {
            completion("CSS 规则校验失败")
            return
        }

        stylesheetValidationRequestID += 1
        let requestID = stylesheetValidationRequestID
        let source = "JSON.stringify(window.ChiseloEditor?.validateSelectedStylesheetRule?.(\(literal)) ?? null);"
        webView.evaluateJavaScript(source) { [weak self] result, _ in
            Task { @MainActor in
                guard let self,
                      self.stylesheetValidationRequestID == requestID,
                      self.isCurrentDocumentSession(sessionID) else {
                    completion(nil)
                    return
                }
                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    completion("CSS 规则校验失败")
                    return
                }

                if (object["ok"] as? Bool) == true {
                    completion(nil)
                } else {
                    completion(object["reason"] as? String ?? "CSS 规则校验失败")
                }
            }
        }
    }

    func setHTMLPseudoPreviewState(_ state: String) {
        guard hasOpenDocument, documentMode == "html" else {
            status = "请先打开 HTML 文件"
            return
        }

        guard let literal = jsStringLiteral(state) else {
            status = "伪类预览状态无效"
            return
        }

        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.setPseudoPreviewState?.(\(literal)) ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "伪类预览切换失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.status = "伪类预览切换失败：编辑器未返回结果"
                    return
                }

                if (object["ok"] as? Bool) == true {
                    if let element = EditorBridgeDecoder.element(object["element"]) {
                        self.updatePublished(\.selectedElement, to: element)
                        self.updatePublished(\.selectionPath, to: element.htmlPath)
                    }
                    let normalized = (object["state"] as? String)?.lowercased() ?? "none"
                    switch normalized {
                    case "hover":
                        self.status = "已预览当前对象的 hover 状态"
                    case "focus":
                        self.status = "已预览当前对象的 focus 状态"
                    default:
                        self.status = "已恢复当前对象的常态显示"
                    }
                } else {
                    self.status = object["reason"] as? String ?? "伪类预览切换失败"
                }
            }
        }
    }

    func validateSelectedHTMLSourceDraft(_ html: String, completion: @escaping (SourceDraftMappingSummary?) -> Void) {
        guard hasOpenDocument, documentMode == "html" else {
            updatePublished(\.sourceDraftMappingSummary, to: nil)
            completion(nil)
            return
        }

        guard let literal = jsStringLiteral(html) else {
            updatePublished(\.sourceDraftMappingSummary, to: nil)
            completion(nil)
            return
        }

        sourceDraftValidationRequestID += 1
        let requestID = sourceDraftValidationRequestID
        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.validateSelectedHTMLSource?.(\(literal)) ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self else {
                    completion(nil)
                    return
                }
                guard requestID == self.sourceDraftValidationRequestID,
                      sessionID.flatMap({ self.isCurrentDocumentSession($0) }) == true else {
                    completion(nil)
                    return
                }

                if error != nil {
                    self.updatePublished(\.sourceDraftMappingSummary, to: nil)
                    completion(nil)
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.updatePublished(\.sourceDraftMappingSummary, to: nil)
                    completion(nil)
                    return
                }

                let mapping = EditorBridgeDecoder.sourceDraftMappingSummary(object["mappingSummary"])
                self.updatePublished(\.sourceDraftMappingSummary, to: mapping)
                completion(mapping)
            }
        }
    }

    func revertHTMLVisualChange(changeKey: String) {
        guard hasOpenDocument, documentMode == "html" else {
            status = "请先打开 HTML 文件"
            return
        }

        guard let literal = jsStringLiteral(changeKey) else { return }
        let sessionID = documentSessionToken
        let source = "JSON.stringify(window.ChiseloEditor?.revertVisualChange?.(\(literal)) ?? null);"
        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "视觉变更回退失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.status = "视觉变更回退失败：编辑器未返回结果"
                    return
                }

                if (object["ok"] as? Bool) == true {
                    self.status = "已回退此处视觉变更，可用撤销恢复"
                    self.refreshHTMLDiagnostics()
                    self.refreshHTMLVisualReviewSnapshot()
                } else {
                    self.status = object["reason"] as? String ?? "这处变化不能安全一键回退"
                }
            }
        }
    }

    func refreshHTMLDiagnostics() {
        guard hasOpenDocument, documentMode == "html" else { return }
        let sessionID = documentSessionToken

        webView?.evaluateJavaScript("JSON.stringify(window.ChiseloEditor?.getImportDiagnostics?.() ?? null);") { [weak self] result, error in
            Task { @MainActor in
                guard let self, self.isCurrentDocumentSession(sessionID) else { return }

                if let error {
                    self.status = "预检刷新失败：\(error.localizedDescription)"
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let diagnostics = try? JSONDecoder().decode(HTMLDiagnostics.self, from: data) else {
                    return
                }

                self.updatePublished(\.htmlDiagnostics, to: diagnostics)
            }
        }
    }

    private func capturePendingHTMLVisualBaselineIfNeeded() {
        guard pendingHTMLVisualBaselineCapture, documentMode == "html" else { return }
        pendingHTMLVisualBaselineCapture = false
        let sessionID = documentSessionToken

        captureHTMLVisualSnapshot { [weak self] image in
            guard let self, self.isCurrentDocumentSession(sessionID) else { return }
            self.htmlVisualBaselineImage = image
            self.updatePublished(
                \.htmlVisualSnapshotPair,
                to: HTMLVisualSnapshotPair(baseline: image, current: nil, diff: nil, capturedAt: nil)
            )
        }
    }

    private func captureHTMLVisualSnapshot(completion: @escaping (NSImage?) -> Void) {
        guard let webView, hasOpenDocument, documentMode == "html" else {
            completion(nil)
            return
        }

        isCapturingHTMLVisualSnapshot = true
        let source = "JSON.stringify(window.ChiseloEditor?.prepareVisualReviewSnapshot?.() ?? null);"
        webView.evaluateJavaScript(source) { [weak self, weak webView] result, error in
            Task { @MainActor in
                guard let self else { return }
                guard let webView else {
                    self.isCapturingHTMLVisualSnapshot = false
                    completion(nil)
                    return
                }

                if let error {
                    self.isCapturingHTMLVisualSnapshot = false
                    self.status = "截图复核捕获失败：\(error.localizedDescription)"
                    completion(nil)
                    return
                }

                guard let json = result as? String,
                      json != "null",
                      let data = json.data(using: .utf8),
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let snapshotObject = object["snapshot"] as? [String: Any] else {
                    self.isCapturingHTMLVisualSnapshot = false
                    completion(nil)
                    return
                }
                let restoreState = object["state"]
                let plan = self.visualSnapshotCapturePlan(from: snapshotObject)

                guard !plan.segments.isEmpty else {
                    self.restoreHTMLVisualSnapshotState(restoreState, in: webView) {
                        self.isCapturingHTMLVisualSnapshot = false
                        completion(nil)
                    }
                    return
                }

                self.captureHTMLVisualSnapshotSegments(plan: plan, webView: webView, restoreState: restoreState, completion: completion)
            }
        }
    }

    private struct VisualSnapshotCapturePlan {
        var contentWidth: CGFloat
        var contentHeight: CGFloat
        var viewportHeight: CGFloat
        var segments: [CGFloat]
    }

    private func visualSnapshotCapturePlan(from object: [String: Any]) -> VisualSnapshotCapturePlan {
        let contentWidth = max(1, EditorBridgeDecoder.cgFloat(object["contentWidth"]) ?? 1)
        let contentHeight = max(1, EditorBridgeDecoder.cgFloat(object["contentHeight"]) ?? EditorBridgeDecoder.cgFloat(object["height"]) ?? 1)
        let viewportHeight = max(1, (object["rect"] as? [String: Any]).flatMap { EditorBridgeDecoder.cgFloat($0["height"]) } ?? contentHeight)
        let segments = visualSnapshotSegmentOffsets(contentHeight: contentHeight, viewportHeight: viewportHeight)
        if segments.isEmpty {
            status = "页面过长，无法生成完整像素对比；请使用对象级变更复核"
        }
        return VisualSnapshotCapturePlan(contentWidth: contentWidth, contentHeight: contentHeight, viewportHeight: viewportHeight, segments: Array(Set(segments)).sorted())
    }

    private func captureHTMLVisualSnapshotSegments(plan: VisualSnapshotCapturePlan, webView: WKWebView, restoreState: Any?, completion: @escaping (NSImage?) -> Void) {
        var captures: [(offset: CGFloat, image: NSImage)] = []

        func finish(_ image: NSImage?) {
            restoreHTMLVisualSnapshotState(restoreState, in: webView) {
                self.isCapturingHTMLVisualSnapshot = false
                completion(image)
            }
        }

        func captureNext(index: Int) {
            guard index < plan.segments.count else {
                finish(stitchedVisualSnapshot(captures: captures, plan: plan))
                return
            }

            let offset = plan.segments[index]
            webView.evaluateJavaScript("JSON.stringify(window.ChiseloEditor?.scrollVisualReviewSnapshotTo?.(\(offset)) ?? null);") { [weak self, weak webView] result, error in
                Task { @MainActor in
                    guard let self, let webView else { return }
                    if let error {
                        self.status = "截图复核捕获失败：\(error.localizedDescription)"
                        finish(nil)
                        return
                    }

                    guard let json = result as? String,
                          json != "null",
                          let data = json.data(using: .utf8),
                          let snapshotObject = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let rectObject = snapshotObject["rect"] as? [String: Any] else {
                        finish(nil)
                        return
                    }

                    let webBounds = webView.bounds
                    let rect = NSRect(
                        x: max(0, EditorBridgeDecoder.cgFloat(rectObject["x"]) ?? 0),
                        y: max(0, EditorBridgeDecoder.cgFloat(rectObject["y"]) ?? 0),
                        width: max(1, EditorBridgeDecoder.cgFloat(rectObject["width"]) ?? webBounds.width),
                        height: max(1, EditorBridgeDecoder.cgFloat(rectObject["height"]) ?? webBounds.height)
                    ).intersection(webBounds)

                    guard rect.width > 1, rect.height > 1 else {
                        captureNext(index: index + 1)
                        return
                    }

                    let config = WKSnapshotConfiguration()
                    config.rect = rect
                    webView.takeSnapshot(with: config) { [weak self] image, error in
                        Task { @MainActor in
                            guard let self else { return }
                            if let error {
                                self.status = "截图复核捕获失败：\(error.localizedDescription)"
                                finish(nil)
                                return
                            }
                            if let image {
                                let width = min(image.size.width, sqrt(8_000_000 * plan.contentWidth / plan.contentHeight))
                                let size = NSSize(width: max(1, width), height: max(1, image.size.height * width / max(image.size.width, 1)))
                                let reduced = NSImage(size: size)
                                reduced.lockFocus()
                                image.draw(in: NSRect(origin: .zero, size: size))
                                reduced.unlockFocus()
                                let actualOffset = EditorBridgeDecoder.cgFloat(snapshotObject["offsetY"]) ?? offset
                                captures.append((offset: actualOffset, image: reduced))
                            } else {
                                finish(nil)
                                return
                            }
                            captureNext(index: index + 1)
                        }
                    }
                }
            }
        }

        captureNext(index: 0)
    }

    private func stitchedVisualSnapshot(captures: [(offset: CGFloat, image: NSImage)], plan: VisualSnapshotCapturePlan) -> NSImage? {
        guard !captures.isEmpty, let first = captures.first?.image else { return nil }
        if captures.count == 1 {
            return first
        }

        let maximumPixels: CGFloat = 8_000_000
        let width = max(1, min(first.size.width, sqrt(maximumPixels * plan.contentWidth / plan.contentHeight)))
        let scale = width / max(plan.contentWidth, 1)
        let height = max(1, plan.contentHeight * scale)
        let result = NSImage(size: NSSize(width: width, height: height))
        result.lockFocus()
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        for capture in captures {
            let captureHeight = capture.image.size.height * width / max(capture.image.size.width, 1)
            let y = max(0, height - capture.offset * scale - captureHeight)
            capture.image.draw(in: NSRect(x: 0, y: y, width: width, height: captureHeight), from: .zero, operation: .copy, fraction: 1.0)
        }
        result.unlockFocus()
        return result
    }

    private func restoreHTMLVisualSnapshotState(_ state: Any?, in webView: WKWebView, completion: @escaping () -> Void) {
        guard let state,
              JSONSerialization.isValidJSONObject(state),
              let data = try? JSONSerialization.data(withJSONObject: state, options: []),
              let json = String(data: data, encoding: .utf8) else {
            completion()
            return
        }

        webView.evaluateJavaScript("window.ChiseloEditor?.restoreVisualReviewSnapshot?.(\(json));") { [weak self] _, error in
            Task { @MainActor in
                if let error {
                    self?.status = "截图视角恢复失败：\(error.localizedDescription)"
                }
                completion()
            }
        }
    }

    func refreshHTMLVisualReviewSnapshot() {
        guard hasOpenDocument, documentMode == "html" else {
            updatePublished(\.htmlVisualSnapshotPair, to: .empty)
            return
        }

        captureHTMLVisualSnapshot { [weak self] image in
            guard let self else { return }
            let diff = self.visualSnapshotDiff(baseline: self.htmlVisualBaselineImage, current: image)
            self.updatePublished(
                \.htmlVisualSnapshotPair,
                to: HTMLVisualSnapshotPair(
                    baseline: self.htmlVisualBaselineImage,
                    current: image,
                    diff: diff,
                    capturedAt: image == nil ? self.htmlVisualSnapshotPair.capturedAt : Date()
                )
            )
        }
    }

    private func visualSnapshotDiff(baseline: NSImage?, current: NSImage?) -> HTMLVisualSnapshotDiff? {
        guard let baseline,
              let current,
              let baselinePixels = rgbaPixels(for: baseline),
              let currentPixels = rgbaPixels(for: current),
              baselinePixels.width == currentPixels.width,
              baselinePixels.height == currentPixels.height,
              baselinePixels.bytes.count == currentPixels.bytes.count else {
            return nil
        }

        let width = baselinePixels.width
        let height = baselinePixels.height
        let pixelCount = max(width * height, 1)
        var changedPixels = 0
        var totalDelta = 0.0
        var maxDelta = 0.0
        var heatmapBytes = Array(repeating: UInt8(0), count: pixelCount * 4)

        var pixelIndex = 0
        var byteIndex = 0
        while byteIndex + 3 < baselinePixels.bytes.count {
            let redDelta = abs(Int(baselinePixels.bytes[byteIndex]) - Int(currentPixels.bytes[byteIndex]))
            let greenDelta = abs(Int(baselinePixels.bytes[byteIndex + 1]) - Int(currentPixels.bytes[byteIndex + 1]))
            let blueDelta = abs(Int(baselinePixels.bytes[byteIndex + 2]) - Int(currentPixels.bytes[byteIndex + 2]))
            let alphaDelta = abs(Int(baselinePixels.bytes[byteIndex + 3]) - Int(currentPixels.bytes[byteIndex + 3]))
            let normalizedDelta = Double(redDelta + greenDelta + blueDelta + alphaDelta) / (255.0 * 4.0)

            totalDelta += normalizedDelta
            maxDelta = max(maxDelta, normalizedDelta)
            if normalizedDelta >= 0.035 {
                changedPixels += 1
            }

            let intensity = UInt8(min(255, max(0, Int((normalizedDelta * 420).rounded()))))
            heatmapBytes[pixelIndex * 4] = 255
            heatmapBytes[pixelIndex * 4 + 1] = UInt8(max(0, 180 - Int(intensity) / 2))
            heatmapBytes[pixelIndex * 4 + 2] = 40
            heatmapBytes[pixelIndex * 4 + 3] = intensity

            pixelIndex += 1
            byteIndex += 4
        }

        return HTMLVisualSnapshotDiff(
            changedPixelRatio: Double(changedPixels) / Double(pixelCount),
            averageDelta: totalDelta / Double(pixelCount),
            maxDelta: maxDelta,
            sampleWidth: width,
            sampleHeight: height,
            heatmap: imageFromRGBABytes(heatmapBytes, width: width, height: height)
        )
    }

    private struct RGBAPixels {
        var width: Int
        var height: Int
        var bytes: [UInt8]
    }

    private func rgbaPixels(for image: NSImage, width targetWidth: Int = 192, height targetHeight: Int = 128) -> RGBAPixels? {
        let imageWidth = max(image.size.width, 1)
        let imageHeight = max(image.size.height, 1)
        let byteCount = targetWidth * targetHeight * 4
        var bytes = Array(repeating: UInt8(0), count: byteCount)
        guard let context = CGContext(
            data: &bytes,
            width: targetWidth,
            height: targetHeight,
            bitsPerComponent: 8,
            bytesPerRow: targetWidth * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            return nil
        }

        context.interpolationQuality = .medium
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: targetWidth, height: targetHeight).fill()
        image.draw(in: fittedRect(imageSize: NSSize(width: imageWidth, height: imageHeight), targetSize: NSSize(width: targetWidth, height: targetHeight)), from: .zero, operation: .copy, fraction: 1.0)
        NSGraphicsContext.restoreGraphicsState()

        return RGBAPixels(width: targetWidth, height: targetHeight, bytes: bytes)
    }

    private func fittedRect(imageSize: NSSize, targetSize: NSSize) -> NSRect {
        let scale = min(targetSize.width / max(imageSize.width, 1), targetSize.height / max(imageSize.height, 1))
        let width = max(1, imageSize.width * scale)
        let height = max(1, imageSize.height * scale)
        return NSRect(
            x: (targetSize.width - width) / 2,
            y: (targetSize.height - height) / 2,
            width: width,
            height: height
        )
    }

    private func imageFromRGBABytes(_ bytes: [UInt8], width: Int, height: Int) -> NSImage? {
        var mutableBytes = bytes
        guard let context = CGContext(
            data: &mutableBytes,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ), let cgImage = context.makeImage() else {
            return nil
        }

        return NSImage(cgImage: cgImage, size: NSSize(width: width, height: height))
    }

    func updateElement(_ element: EditorElement) {
        updatePublished(\.selectedElement, to: element)
        markActiveTabDirty()

        do {
            let data = try encoder.encode(element)
            guard let json = String(data: data, encoding: .utf8) else { return }
            runJavaScript("window.ChiseloEditor?.updateElement(\(json));")
        } catch {
            status = "Element update failed: \(error.localizedDescription)"
        }
    }

    private func loadDeckJSON(_ json: String, historySnapshotBase64: String? = nil) {
        guard let data = json.data(using: .utf8) else { return }
        let sessionID = beginDocumentSession()

        do {
            let decodedDeck = try JSONDecoder().decode(EditorDeck.self, from: data)
            resetHTMLVisualSnapshots()
            deck = decodedDeck
            selectedElement = nil
            selectedSlideIndex = 0
            documentMode = "deck"
            selectionPath = nil
            htmlTree = []
            htmlDiagnostics = .empty
            refreshDocumentStats()
            status = "画布精修：\(openedURL?.lastPathComponent ?? "未命名")"
            let base64 = data.base64EncodedString()
            let historyLiteral = historySnapshotBase64.flatMap(jsStringLiteral) ?? "null"
            let sessionLiteral = jsStringLiteral(sessionID) ?? "null"
            runJavaScript("window.ChiseloEditor?.loadDeckFromBase64('\(base64)', \(historyLiteral), \(sessionLiteral));") { [weak self] error in
                Task { @MainActor in
                    guard let self, self.isCurrentDocumentSession(sessionID) else { return }
                    self.isDocumentRuntimeReady = error == nil
                }
            }
        } catch {
            status = "Chiselo 项目无效：\(error.localizedDescription)"
        }
    }

    private func importHTML(
        _ html: String,
        from url: URL?,
        stylesheetOverrides: [HTMLLocalStylesheetSavePayload] = [],
        dirtyStylesheetFileURLs: [String] = [],
        historySnapshotBase64: String? = nil,
        runtimeMode: HTMLRuntimeMode = .safe,
        originalHTML: String? = nil,
        documentModified: Bool = false
    ) {
        let sessionID = beginDocumentSession()
        let integrityToken = UUID().uuidString
        let editorHTML = injectLocalStylesheetMirrors(
            into: html,
            relativeTo: url,
            stylesheetOverrides: stylesheetOverrides,
            integrityToken: integrityToken
        )
        guard let data = editorHTML.data(using: .utf8) else { return }
        resetHTMLVisualSnapshots()
        pendingHTMLVisualBaselineCapture = true
        deck = nil
        selectedElement = nil
        selectedSlideIndex = 0
        documentMode = "html"
        selectionPath = nil
        htmlTree = []
        htmlDiagnostics = .empty
        refreshDocumentStats()
        status = "HTML 文档模式：\(url?.lastPathComponent ?? "未命名 HTML")"
        let base64 = data.base64EncodedString()
        let originalBase64 = Data((originalHTML ?? html).utf8).base64EncodedString()
        let baseHref = url?.deletingLastPathComponent().absoluteString ?? ""
        guard let baseLiteral = jsStringLiteral(baseHref) else { return }
        guard let runtimeLiteral = jsStringLiteral(runtimeMode.rawValue) else { return }
        guard let integrityLiteral = jsStringLiteral(integrityToken) else { return }
        guard let sessionLiteral = jsStringLiteral(sessionID) else { return }
        guard let dirtyStylesheetsData = try? JSONSerialization.data(withJSONObject: dirtyStylesheetFileURLs),
              let dirtyStylesheetsJSON = String(data: dirtyStylesheetsData, encoding: .utf8) else { return }
        let historyLiteral = historySnapshotBase64.flatMap(jsStringLiteral) ?? "null"
        let previewWidth = htmlPreviewDevice.viewportWidth.map(String.init) ?? "null"
        let source = "window.ChiseloEditor?.openHTMLFromBase64('\(base64)', \(baseLiteral), { runtimeMode: \(runtimeLiteral), integrityToken: \(integrityLiteral), sessionID: \(sessionLiteral), previewWidth: \(previewWidth), originalSourceBase64: '\(originalBase64)', documentModified: \(documentModified ? "true" : "false"), dirtyStylesheetFileURLs: \(dirtyStylesheetsJSON), historySnapshotBase64: \(historyLiteral) });"
        applyHTMLRuntimeSecurity(runtimeMode) { [weak self] result in
            guard let self, self.isCurrentDocumentSession(sessionID) else { return }
            switch result {
            case .success:
                self.runJavaScript(source) { [weak self] error in
                    Task { @MainActor in
                        guard let self, self.isCurrentDocumentSession(sessionID) else { return }
                        self.isDocumentRuntimeReady = error == nil
                        if let error {
                            self.status = "无法载入 HTML：\(error.localizedDescription)"
                        }
                    }
                }
            case .failure(let error):
                self.isDocumentRuntimeReady = false
                self.status = "无法载入 HTML：\(error.localizedDescription)"
            }
        }
    }

    private func applyHTMLRuntimeSecurity(
        _ runtimeMode: HTMLRuntimeMode,
        completion: @escaping (Result<Void, Error>) -> Void
    ) {
        guard let webView = webView as? DropAwareWebView else {
            completion(.failure(HTMLRuntimeSecurityError.ruleListUnavailable))
            return
        }
        let securityMode: HTMLRuntimeSecurityMode = runtimeMode == .safe ? .isolated : .trusted
        webView.applyRuntimeSecurity(securityMode, completion: completion)
    }

    private func runJavaScript(_ source: String, completion: ((Error?) -> Void)? = nil) {
        webView?.evaluateJavaScript(source) { [weak self] _, error in
            if let error {
                Task { @MainActor in
                    self?.status = "JavaScript failed: \(error.localizedDescription)"
                }
            }
            completion?(error)
        }
    }

    private func saveHTML(_ html: String, defaultName: String = "document.html") {
        guard let url = chooseSaveURL(defaultName: defaultName, contentTypes: [.html]) else { return }

        do {
            try normalizeHTMLUTF8Declaration(html).write(to: url, atomically: true, encoding: .utf8)
            status = "Exported \(url.lastPathComponent)"
        } catch {
            status = "Export failed: \(error.localizedDescription)"
        }
    }

    private func editableHTMLDefaultName(for sourceURL: URL?) -> String {
        guard let sourceURL else { return "document-editable.html" }
        let baseName = sourceURL.deletingPathExtension().lastPathComponent
        let safeName = baseName.isEmpty ? "document" : baseName
        return "\(safeName)-editable.html"
    }

    private func selfEditableHTML(from html: String) -> String {
        replacingSelfEditableHTMLRuntime(in: html, with: Self.selfEditableHTMLRuntime)
    }

    private func saveCurrentHTML() {
        guard let context = beginDocumentOperation() else { return }

        exportCurrentHTMLSavePayload(for: context) { [weak self] result in
            Task { @MainActor in
                guard let self else { return }
                defer { self.finishDocumentOperation(context) }

                guard case .success(let payload) = result else {
                    if case .failure(let error) = result {
                        self.status = "Save failed: \(error.localizedDescription)"
                    }
                    return
                }

                guard let url = context.url ?? self.chooseSaveURL(defaultName: "document.html", contentTypes: [.html]) else { return }
                let isOverwritingOpenedFile = context.url != nil

                if isOverwritingOpenedFile {
                    let diagnostics = await self.currentHTMLDiagnosticsForSave() ?? self.htmlDiagnostics
                    switch self.presentHTMLSaveReviewIfNeeded(url: url, diagnostics: diagnostics) {
                    case .save:
                        break
                    case .review:
                        self.presentExportPreflight()
                        return
                    case .cancel:
                        self.status = "已取消保存"
                        return
                    }
                }

                guard self.isCurrentDocumentOperation(context) else {
                    self.status = "保存期间文档已发生切换或修改，请重新保存"
                    return
                }

                do {
                    let persistence = try persistHTMLDocumentSavePayload(payload, to: url, safeFileHistory: self.safeFileHistory)
                    if self.activeTabID == context.tabID {
                        self.openedURL = url
                    }
                    self.updateTabAfterSave(id: context.tabID, url: url, mode: "html", content: payload.html)
                    self.status = self.htmlSaveStatus(for: url, persistence: persistence)
                } catch {
                    self.status = "Save failed: \(error.localizedDescription)"
                }
            }
        }
    }

    private func exportCurrentHTMLSavePayload(
        for context: DocumentOperationContext,
        completion: @escaping (Result<HTMLDocumentSavePayload, Error>) -> Void
    ) {
        guard isCurrentDocumentOperation(context) else {
            completion(.failure(DocumentOperationError.documentChanged))
            return
        }
        guard let webView else {
            completion(.failure(DocumentOperationError.webViewUnavailable))
            return
        }

        let script = """
        JSON.stringify(
          window.ChiseloEditor?.exportHTMLSavePayload?.()
          ?? { html: window.ChiseloEditor?.exportHTML?.() ?? "", localStylesheets: [] }
        );
        """

        webView.evaluateJavaScript(script) { [weak self] result, error in
            Task { @MainActor in
                guard let self else { return }

                if let error {
                    completion(.failure(error))
                    return
                }

                guard let json = result as? String,
                      let data = json.data(using: .utf8),
                      let payload = try? JSONDecoder().decode(HTMLDocumentSavePayload.self, from: data) else {
                    completion(.failure(DocumentOperationError.invalidSavePayload))
                    return
                }

                guard self.isCurrentDocumentOperation(context) else {
                    completion(.failure(DocumentOperationError.documentChanged))
                    return
                }
                completion(.success(payload))
            }
        }
    }

    private func htmlSaveStatus(for url: URL, persistence: HTMLSavePersistenceResult) -> String {
        var summary = safeFileHistory.saveStatus(for: url, snapshotURL: persistence.htmlSnapshotURL)
        let stylesheetCount = persistence.stylesheetWritebacks.count
        guard stylesheetCount > 0 else { return summary }
        if stylesheetCount == 1, let only = persistence.stylesheetWritebacks.first {
            summary += " · 已写回本地 CSS \(only.url.lastPathComponent)"
            return summary
        }
        summary += " · 已写回 \(stylesheetCount) 个本地 CSS 文件"
        return summary
    }

    private func currentHTMLDiagnosticsForSave() async -> HTMLDiagnostics? {
        guard documentMode == "html", let webView else { return nil }

        return await withCheckedContinuation { continuation in
            webView.evaluateJavaScript("JSON.stringify(window.ChiseloEditor?.getImportDiagnostics?.() ?? null);") { [weak self] result, _ in
                Task { @MainActor in
                    guard let self else {
                        continuation.resume(returning: nil)
                        return
                    }

                    guard let json = result as? String,
                          json != "null",
                          let data = json.data(using: .utf8),
                          let diagnostics = try? JSONDecoder().decode(HTMLDiagnostics.self, from: data) else {
                        continuation.resume(returning: nil)
                        return
                    }

                    self.updatePublished(\.htmlDiagnostics, to: diagnostics)
                    continuation.resume(returning: diagnostics)
                }
            }
        }
    }

    private func presentHTMLSaveReviewIfNeeded(url: URL, diagnostics: HTMLDiagnostics, tabID: UUID? = nil) -> SaveReviewDecision {
        let visualChangeCount = diagnostics.visualChangeCount ?? 0
        let issueCount = diagnostics.issueCount
        let warningCount = diagnostics.warningCount
        guard visualChangeCount > 0 || issueCount > 0 || warningCount > 0 else {
            return .save
        }

        let safety = (tabID ?? activeTabID).flatMap { tabSafetyInfo[$0] }
        let alert = NSAlert()
        alert.messageText = "保存前复核这次 HTML 修改？"
        alert.informativeText = saveReviewSummary(url: url, diagnostics: diagnostics, safety: safety)
        alert.alertStyle = issueCount > 0 ? .warning : .informational
        alert.addButton(withTitle: "继续保存")
        alert.addButton(withTitle: "查看复核")
        alert.addButton(withTitle: "取消")

        switch alert.runModal() {
        case .alertFirstButtonReturn:
            return .save
        case .alertSecondButtonReturn:
            return .review
        default:
            return .cancel
        }
    }

    private func saveReviewSummary(url: URL, diagnostics: HTMLDiagnostics, safety: OpenTabSafetyInfo?) -> String {
        let backupLine: String
        if let warning = safety?.warning {
            backupLine = "原始备份：\(warning)"
        } else if let backupURL = safety?.backupURL {
            backupLine = "原始备份：已准备 \(backupURL.lastPathComponent)"
        } else {
            backupLine = "原始备份：未找到自动备份，建议确认已有原始文件副本"
        }

        let visualChangeCount = diagnostics.visualChangeCount ?? 0
        let locatedCount = saveReviewVisualChangeTargetIds(diagnostics).count
        let previewKinds = saveReviewVisualChangeKinds(diagnostics)
        let responsiveWidthText = saveReviewResponsiveWidths(diagnostics)
        let issueLine = diagnostics.issueCount > 0
            ? "预检问题：\(diagnostics.issueCount) 项需要处理"
            : "预检问题：未发现阻断保存的问题"
        let warningLine = diagnostics.warningCount > 0
            ? "复核提示：\(diagnostics.warningCount) 项建议查看"
            : "复核提示：暂无额外风险"
        let changeLine = visualChangeCount > 0
            ? "本次变更：\(visualChangeCount) 个对象发生变化，\(locatedCount) 个可定位\(previewKinds.isEmpty ? "" : "，主要是 \(previewKinds)")\(saveReviewRevertableSuffix(diagnostics))"
            : "本次变更：未检测到明显对象级视觉变化"
        let responsiveLine: String?
        if (diagnostics.responsiveChangeCount ?? 0) > 0 {
            responsiveLine = "多宽度复核：\(diagnostics.responsiveChangeCount ?? 0) 个已修改对象受响应式布局影响，保存前建议检查\(responsiveWidthText)"
        } else if (diagnostics.responsiveLayoutRiskCount ?? 0) > 0 {
            responsiveLine = "多宽度复核：\(diagnostics.responsiveRuleCount ?? 0) 条响应式规则或 \(diagnostics.responsiveLayoutRiskCount ?? 0) 个弹性/网格对象，保存后建议检查\(responsiveWidthText)"
        } else {
            responsiveLine = nil
        }
        let cleanlinessLine = "源码洁净度：\(diagnostics.sourceCleanlinessPercent)%\(diagnostics.cleanExport ? "，未检测到编辑器临时标记" : "，仍有 \(diagnostics.exportArtifactCount ?? 0) 处临时标记需处理")"
        let sourceLine = saveReviewSourcePollutionLine(diagnostics)
        let precisionLine = saveReviewPrecisionEditingLine(diagnostics)

        return [
            "即将覆盖保存：\(url.lastPathComponent)",
            backupLine,
            changeLine,
            responsiveLine,
            precisionLine,
            cleanlinessLine,
            sourceLine,
            issueLine,
            warningLine,
            "保存前会再写入 `.chiselo-history` 版本快照。"
        ].compactMap { $0 }.joined(separator: "\n")
    }

    private func saveReviewRevertableSuffix(_ diagnostics: HTMLDiagnostics) -> String {
        let count = diagnostics.revertableVisualChangeCount ?? 0
        return count > 0 ? "，\(count) 处可一键回退" : ""
    }

    private func saveReviewSourcePollutionLine(_ diagnostics: HTMLDiagnostics) -> String? {
        let inlineChanges = diagnostics.inlineStyleChangeCount ?? 0
        let ruleWrites = diagnostics.stylesheetRuleWritebackCount ?? 0
        let stylesheets = diagnostics.stylesheetCount ?? 0
        let externalSheets = diagnostics.externalStylesheetCount ?? 0
        let externalAffectedChanges = diagnostics.externalStylesheetAffectedChangeCount ?? 0
        let ruleTargets = diagnostics.stylesheetRuleWritebackTargets.prefix(3).joined(separator: "、")
        let ruleTargetSuffix = ruleTargets.isEmpty ? "" : "（\(ruleTargets)）"
        if ruleWrites > 0 && inlineChanges == 0 {
            return "源码写回：\(ruleWrites) 次样式修改已写入本地 CSS 规则\(ruleTargetSuffix)"
        }
        if ruleWrites > 0 && inlineChanges > 0 {
            return "源码写回：\(ruleWrites) 次写入 CSS 规则\(ruleTargetSuffix)，\(inlineChanges) 个对象写入 inline style"
        }
        if inlineChanges > 0 && stylesheets > 0 {
            return "源码写回：\(inlineChanges) 个对象改动 inline style；原稿含 \(stylesheets) 个样式表，建议保存前抽查源码"
        }
        if externalAffectedChanges > 0 {
            return "样式表复核：\(externalAffectedChanges) 个已修改对象可能受 \(externalSheets) 个外部样式表影响，建议保存前复核宽度和 class 效果"
        }
        return nil
    }

    private func saveReviewPrecisionEditingLine(_ diagnostics: HTMLDiagnostics) -> String? {
        guard diagnostics.precisionEditingRiskCount > 0 || (diagnostics.clippedGeometryCount ?? 0) > 0 else {
            return nil
        }
        if (diagnostics.clippedGeometryCount ?? 0) > 0 {
            return "精修结构：\(diagnostics.clippedGeometryCount ?? 0) 个对象被父级 overflow 裁剪，需要先处理裁剪边界"
        }
        return "精修结构：\(diagnostics.precisionEditingRiskDetail)"
    }

    private func saveReviewResponsiveWidths(_ diagnostics: HTMLDiagnostics) -> String {
        let widths = (diagnostics.responsiveReviewWidths ?? []).filter { $0 > 0 }.prefix(4)
        guard !widths.isEmpty else { return "窄屏和宽屏" }
        return "断点附近宽度 \(widths.map { "\($0)" }.joined(separator: " / "))px"
    }

    private func saveReviewVisualChangeTargetIds(_ diagnostics: HTMLDiagnostics) -> [String] {
        var ids = diagnostics.visualChangeElementIds ?? []
        if let fallback = diagnostics.visualChangeElementId, !fallback.isEmpty {
            ids.append(fallback)
        }
        var seen = Set<String>()
        return ids.filter { id in
            guard !id.isEmpty, !seen.contains(id) else { return false }
            seen.insert(id)
            return true
        }
    }

    private func saveReviewVisualChangeKinds(_ diagnostics: HTMLDiagnostics) -> String {
        let kinds = (diagnostics.visualChangeItems ?? [])
            .map(\.kind)
            .filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let counts = Dictionary(grouping: kinds, by: { $0 }).mapValues(\.count)
        return counts
            .sorted { left, right in
                if left.value == right.value { return left.key < right.key }
                return left.value > right.value
            }
            .prefix(3)
            .map { "\($0.key) \($0.value)" }
            .joined(separator: "、")
    }

    private func chooseSaveURL(defaultName: String, contentTypes: [UTType]) -> URL? {
        let panel = NSSavePanel()
        panel.allowedContentTypes = contentTypes
        panel.nameFieldStringValue = defaultName
        return panel.runModal() == .OK ? panel.url : nil
    }

    private var deckJSON: String? {
        guard let deck else { return nil }
        guard let data = try? encoder.encode(deck) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private var deckContentTypes: [UTType] {
        [.json, UTType(filenameExtension: "aislide")].compactMap { $0 }
    }

    private var openContentTypes: [UTType] {
        [.json, .html, UTType(filenameExtension: "htm"), UTType(filenameExtension: "xhtml"), UTType(filenameExtension: "aislide")].compactMap { $0 }
    }

    private var pptxContentType: UTType {
        UTType(filenameExtension: "pptx") ?? .data
    }

    private var imageContentTypes: [UTType] {
        [
            .image,
            UTType(filenameExtension: "svg"),
            UTType(filenameExtension: "webp")
        ].compactMap { $0 }
    }

    private func imageMIMEType(for url: URL) -> String {
        if let mimeType = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType {
            return mimeType
        }

        switch url.pathExtension.lowercased() {
        case "svg":
            return "image/svg+xml"
        case "webp":
            return "image/webp"
        case "jpg", "jpeg":
            return "image/jpeg"
        case "gif":
            return "image/gif"
        default:
            return "image/png"
        }
    }

    private func jsStringLiteral(_ string: String) -> String? {
        guard let data = try? JSONEncoder().encode(string) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private var activeTabIndex: Int? {
        guard let activeTabID else { return nil }
        return tabs.firstIndex(where: { $0.id == activeTabID })
    }

    private func beginDocumentOperation() -> DocumentOperationContext? {
        guard hasOpenDocument, let index = activeTabIndex else {
            status = "请先打开项目或拖入 HTML 文件"
            return nil
        }
        guard isDocumentRuntimeReady,
              activeDocumentOperationToken == nil,
              openRequestToken == nil,
              !isDocumentOperationInProgress else {
            status = isDocumentRuntimeReady ? "请等待当前保存、导出或转换完成" : "编辑器文档尚未安全载入，请先重新打开"
            return nil
        }
        guard let sessionToken = documentSessionToken else {
            status = "编辑器文档会话已失效，请重新打开"
            return nil
        }

        let tab = tabs[index]
        let token = UUID()
        activeDocumentOperationToken = token
        isDocumentOperationInProgress = true
        return DocumentOperationContext(
            token: token,
            tabID: tab.id,
            url: tab.url,
            runtimeMode: tab.runtimeMode,
            title: tab.title,
            mutationRevision: documentMutationRevision,
            documentSessionToken: sessionToken
        )
    }

    private func isCurrentDocumentOperation(_ context: DocumentOperationContext) -> Bool {
        activeDocumentOperationToken == context.token
            && activeTabID == context.tabID
            && documentSessionToken == context.documentSessionToken
            && documentMutationRevision == context.mutationRevision
    }

    private func finishDocumentOperation(_ context: DocumentOperationContext) {
        guard activeDocumentOperationToken == context.token else { return }
        activeDocumentOperationToken = nil
        isDocumentOperationInProgress = false
    }

    private func captureActiveTabSnapshot(completion: @escaping () -> Void) {
        captureActiveTabSnapshot(force: true) { succeeded in
            if succeeded { completion() }
        }
    }

    private func captureActiveTabSnapshot(force: Bool, completion: @escaping (Bool) -> Void) {
        guard let index = activeTabIndex, webView != nil else {
            completion(true)
            return
        }

        guard !isCapturingTabSnapshot else { completion(false); return }
        guard force || tabs[index].needsSnapshot else {
            completion(true)
            return
        }

        isCapturingTabSnapshot = true
        tabs[index].visualSnapshots = htmlVisualSnapshotPair
        let mode = tabs[index].mode
        let tabID = tabs[index].id
        let sessionID = documentSessionToken
        let mutationRevision = documentMutationRevision
        let source: String
        if mode == "html" || documentMode == "html" {
            source = "JSON.stringify(window.ChiseloEditor?.exportHTMLSavePayload?.(true) ?? { html: window.ChiseloEditor?.exportHTML?.() ?? '', localStylesheets: [] });"
        } else {
            source = "JSON.stringify({ deck: window.ChiseloEditor?.getDeck?.(), historySnapshotBase64: window.ChiseloEditor?.getHistorySnapshotBase64?.() });"
        }

        webView?.evaluateJavaScript(source) { [weak self] result, error in
            Task { @MainActor in
                guard let self else { return }
                guard self.isCurrentDocumentSession(sessionID), self.activeTabID == tabID else {
                    self.isCapturingTabSnapshot = false
                    completion(false)
                    return
                }
                guard self.documentMutationRevision == mutationRevision else {
                    self.isCapturingTabSnapshot = false
                    self.captureActiveTabSnapshot(force: force, completion: completion)
                    return
                }

                defer { self.isCapturingTabSnapshot = false }
                if let error {
                    self.status = "Could not snapshot tab: \(error.localizedDescription)"
                    completion(false)
                    return
                }

                guard let currentIndex = self.tabs.firstIndex(where: { $0.id == tabID }) else {
                    completion(false)
                    return
                }

                if mode == "html" {
                    guard let json = result as? String,
                          let data = json.data(using: .utf8),
                          let payload = try? JSONDecoder().decode(HTMLDocumentSavePayload.self, from: data),
                          !payload.html.isEmpty else {
                        self.status = "Could not snapshot tab: no HTML returned"
                        completion(false)
                        return
                    }
                    self.tabs[currentIndex].content = payload.html
                    self.tabs[currentIndex].localStylesheets = payload.localStylesheets
                    self.tabs[currentIndex].dirtyStylesheetFileURLs = payload.dirtyStylesheetFileURLs ?? []
                    self.tabs[currentIndex].historySnapshotBase64 = payload.historySnapshotBase64
                    self.tabs[currentIndex].diagnostics = payload.diagnosticsJSON?.data(using: .utf8).flatMap {
                        try? JSONDecoder().decode(HTMLDiagnostics.self, from: $0)
                    }
                    self.tabs[currentIndex].hasUnsavedChanges = htmlDocumentSavePayloadHasChanges(
                        payload,
                        originalHTML: self.tabs[currentIndex].originalContent
                    )
                } else if let json = result as? String, json != "null", mode == "deck" {
                    guard let data = json.data(using: .utf8),
                          let envelope = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let deck = envelope["deck"],
                          let deckData = try? JSONSerialization.data(withJSONObject: deck),
                          let deckJSON = String(data: deckData, encoding: .utf8) else {
                        completion(false)
                        return
                    }
                    self.tabs[currentIndex].historySnapshotBase64 = envelope["historySnapshotBase64"] as? String
                    let content = self.prettyDeckJSON(from: deckJSON) ?? deckJSON
                    self.tabs[currentIndex].content = content
                    self.tabs[currentIndex].hasUnsavedChanges = content != self.tabs[currentIndex].originalContent
                } else if mode == "deck", let json = self.deckJSON {
                    self.tabs[currentIndex].content = json
                    self.tabs[currentIndex].hasUnsavedChanges = json != self.tabs[currentIndex].originalContent
                }

                self.tabs[currentIndex].needsSnapshot = false
                self.clearEditorDirtyFlag()
                completion(true)
            }
        }
    }

    private func resetToWelcome() {
        documentSessionToken = nil
        documentMutationRevision = 0
        isDocumentRuntimeReady = false
        activeTabID = nil
        openedURL = nil
        tabSafetyInfo.removeAll()
        deck = nil
        selectedElement = nil
        selectedSlideIndex = 0
        documentMode = "deck"
        selectionPath = nil
        htmlTree = []
        htmlDiagnostics = .empty
        resetEditorHistoryState()
        resetHTMLVisualSnapshots()
        refreshDocumentStats()
        status = "打开项目或拖入 HTML 文件开始"
    }

    private func loadTab(id: UUID) {
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return }

        isSwitchingTabs = true
        activeTabID = id
        tabs[index].needsSnapshot = false
        let tab = tabs[index]
        openedURL = tab.url
        selectedElement = nil
        selectionPath = nil
        resetEditorHistoryState()

        if tab.mode == "html" {
            importHTML(
                tab.content,
                from: tab.url,
                stylesheetOverrides: tab.localStylesheets,
                dirtyStylesheetFileURLs: tab.dirtyStylesheetFileURLs,
                historySnapshotBase64: tab.historySnapshotBase64,
                runtimeMode: tab.runtimeMode,
                originalHTML: tab.originalContent.isEmpty ? tab.content : tab.originalContent,
                documentModified: tab.hasUnsavedChanges
            )
            if tab.visualSnapshots.baseline != nil {
                htmlVisualBaselineImage = tab.visualSnapshots.baseline
                htmlVisualSnapshotPair = tab.visualSnapshots
                pendingHTMLVisualBaselineCapture = false
            }
        } else {
            loadDeckJSON(tab.content, historySnapshotBase64: tab.historySnapshotBase64)
        }

        isSwitchingTabs = false
    }

    private func resetEditorHistoryState() {
        updatePublished(\.canUndoEdit, to: false)
        updatePublished(\.canRedoEdit, to: false)
        updatePublished(\.undoDepth, to: 0)
        updatePublished(\.redoDepth, to: 0)
        updatePublished(\.nextUndoLabel, to: nil)
        updatePublished(\.nextRedoLabel, to: nil)
    }

    private func normalizedHistoryLabel(_ label: String?) -> String? {
        let trimmed = label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? nil : trimmed
    }

    private func canOpenURL(_ url: URL) -> Bool {
        guard url.isFileURL else { return false }
        let allowedExtensions: Set<String> = ["html", "htm", "xhtml", "json", "aislide"]
        return allowedExtensions.contains(url.pathExtension.lowercased())
    }

    private func applyOpenTabReadResults(_ results: [OpenTabReadResult]) {
        var lastID: UUID?
        var lastFailure: String?
        var lastSafetyWarning: String?
        var lastBackupURL: URL?
        var openedCount = 0
        var reusedCount = 0

        for result in results {
            switch result {
            case .success(let payload):
                if let existingID = existingTabID(for: payload.url) {
                    lastID = existingID
                    reusedCount += 1
                    continue
                }

                var safety = OpenTabSafetyInfo(backupURL: nil, backupCreated: false, warning: nil)
                do {
                    let backup = try safeFileHistory.backupOriginalIfNeeded(
                        at: payload.url,
                        fallbackExtension: payload.mode == "html" ? "html" : "aislide"
                    )
                    safety.backupURL = backup?.url
                    safety.backupCreated = backup?.created == true
                    lastBackupURL = backup?.url
                } catch {
                    let message = "安全备份失败：\(payload.url.lastPathComponent) \(error.localizedDescription)"
                    safety.warning = message
                    lastSafetyWarning = message
                }

                let id = UUID()
                tabs.append(EditorTab(
                    id: id,
                    title: payload.title,
                    url: payload.url,
                    mode: payload.mode,
                    content: payload.content,
                    originalContent: payload.content,
                    needsSnapshot: false,
                    hasUnsavedChanges: false
                ))
                tabSafetyInfo[id] = safety
                lastID = id
                openedCount += 1

            case .failure(_, let message):
                lastFailure = message
            }
        }

        if let lastID {
            loadTab(id: lastID)
            let title = tabs.first(where: { $0.id == lastID })?.title ?? "文件"
            if results.count == 1, reusedCount == 1, openedCount == 0 {
                status = "已切换到已打开的 \(title)"
            } else if results.count == 1 {
                status = "已打开 \(title)"
            } else if openedCount == 0, reusedCount > 0 {
                status = "这些文件已经打开，已切换到 \(title)"
            } else {
                status = "已打开 \(openedCount) 个新文件"
            }

            if let lastSafetyWarning {
                status += " · \(lastSafetyWarning)"
            } else if openedCount > 0, let lastBackupURL {
                status += " · 已准备原始备份 \(lastBackupURL.lastPathComponent)"
            }
        } else {
            status = lastFailure ?? "没有可打开的文件"
        }
    }

    private func existingTabID(for url: URL) -> UUID? {
        guard let targetPath = normalizedFilePath(for: url) else { return nil }
        return tabs.first { tab in
            normalizedFilePath(for: tab.url) == targetPath
        }?.id
    }

    private func normalizedFilePath(for url: URL?) -> String? {
        guard let url, url.isFileURL else { return nil }
        return url.standardizedFileURL.resolvingSymlinksInPath().path
    }

    private func updateActiveTabAfterSave(url: URL, mode: String, content: String) {
        guard let activeTabID else { return }
        updateTabAfterSave(id: activeTabID, url: url, mode: mode, content: content)
    }

    private func updateTabAfterSave(id: UUID, url: URL, mode: String, content: String) {
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[index].url = url
        tabs[index].title = tabTitle(for: url)
        tabs[index].mode = mode
        tabs[index].content = mode == "html" ? normalizeHTMLUTF8Declaration(content) : content
        tabs[index].originalContent = tabs[index].content
        tabs[index].localStylesheets = []
        tabs[index].dirtyStylesheetFileURLs = []
        tabs[index].needsSnapshot = false
        tabs[index].hasUnsavedChanges = false
        guard activeTabID == id else { return }
        if mode == "html" {
            markEditorSaved(tabs[index].content)
        } else {
            clearEditorDirtyFlag()
        }
    }

    private func tabTitle(for url: URL) -> String {
        let title = url.lastPathComponent
        return title.isEmpty ? "未命名" : title
    }

    private func frozenLayoutTitle(for baseTitle: String) -> String {
        let root = baseTitle
            .replacingOccurrences(of: " - 冻结版式", with: "")
            .replacingOccurrences(of: " - 可编辑版", with: "")
        var title = "\(root) - 可编辑版"
        var suffix = 2
        let existing = Set(tabs.map(\.title))
        while existing.contains(title) {
            title = "\(root) - 可编辑版 \(suffix)"
            suffix += 1
        }
        return title
    }

    private func prettyDeckJSON(from json: String) -> String? {
        guard let data = json.data(using: .utf8),
              let deck = try? JSONDecoder().decode(EditorDeck.self, from: data),
              let encoded = try? encoder.encode(deck) else {
            return nil
        }

        return String(data: encoded, encoding: .utf8)
    }

}

private enum RenderExportFormat {
    case pdf
    case pptx
}
