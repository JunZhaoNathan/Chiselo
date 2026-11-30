(() => {
  "use strict";

  const viewport = document.getElementById("viewport");
  const stageOuter = document.getElementById("stageOuter");
  const stage = document.getElementById("stage");
  const surface = document.getElementById("slideSurface");
  const layer = document.getElementById("elementLayer");
  const guideLayer = document.getElementById("guideLayer");
  const pageBoundaryLayer = document.getElementById("pageBoundaryLayer");
  const hoverBox = document.getElementById("hoverBox");
  const selectionBox = document.getElementById("selectionBox");

  const SNAP_DISTANCE = 6;
  const MIN_SIZE = 24;
  const DIRECT_DRAG_START_DISTANCE = 4;
  const MIN_USER_ZOOM = 0.2;
  const MAX_USER_ZOOM = 6;
  const MAX_HTML_TREE_NODES = 260;
  const MAX_HTML_DIAGNOSTIC_NODES = 520;
  const MAX_HTML_DIAGNOSTIC_ISSUES = 12;
  const MAX_VISUAL_CHANGE_PREVIEW_ITEMS = 48;
  const MAX_VISUAL_REVERT_TEXT_LENGTH = 10000;
  const MAX_VISUAL_SNAPSHOT_HTML_LENGTH = 12000;
  const MAX_VISUAL_SNAPSHOT_DESCENDANTS = 80;
  const MAX_SOURCE_SNIPPET_DESCENDANTS = 160;
  const DIRECT_FIXED_FRAME_SELECTOR = ".slide,.sheet,.page,[data-slide],[data-page],[role='doc-page'],[aria-roledescription='slide'],[class~='slide'],[class^='slide-'],[class*=' slide-'],[class~='page'],[class^='page-'],[class*=' page-'],[id^='slide'],[id*='-slide'],[id^='page'],[id*='-page']";
  const CAPTURE_PAGE_SELECTOR = DIRECT_FIXED_FRAME_SELECTOR;
  const DIRECT_RUNTIME_ROOT_SELECTOR = "#app,#root,#__next,#__nuxt,[data-reactroot],[data-v-app],[ng-version]";
  const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const DIRECT_TEXT_BLOCK_SELECTOR = "p,h1,h2,h3,h4,h5,h6,li,figcaption,caption,td,th,button,a,label,pre";
  const DIRECT_SAFE_INLINE_SELECTOR = "span";
  const DIRECT_FORMATTING_INLINE_SELECTOR = "strong,em,b,i,u,small,code,mark,time,sub,sup";
  const DIRECT_TEXT_INLINE_SELECTOR = `${DIRECT_SAFE_INLINE_SELECTOR},${DIRECT_FORMATTING_INLINE_SELECTOR}`;
  const DIRECT_TEXT_SELECTOR = `${DIRECT_TEXT_BLOCK_SELECTOR},${DIRECT_TEXT_INLINE_SELECTOR},div,section,article,header,footer,aside`;
  const DIRECT_NON_EDITABLE_TAGS = new Set(["script", "style", "meta", "link", "base", "title", "noscript", "template"]);
  const DIRECT_EDIT_MISSING_ATTR = "__chiselo_missing__";
  const DIRECT_IMAGE_REFERENCE_PATTERN = /(?:^|[\s"'(])(?:[\w~@.-]+\/)*[\w@.-]+\.(?:png|jpe?g|webp|gif|svg|avif|heic|pdf)(?:[\s"')]|$)/i;
  const DIRECT_EDIT_STYLE_VARS = [
    "--chiselo-edit-font-family",
    "--chiselo-edit-font-size",
    "--chiselo-edit-font-weight",
    "--chiselo-edit-line-height",
    "--chiselo-edit-letter-spacing",
    "--chiselo-edit-color"
  ];
  const DIRECT_PSEUDO_ATTR_HOVER = "data-chiselo-force-hover";
  const DIRECT_PSEUDO_ATTR_FOCUS = "data-chiselo-force-focus";
  const DIRECT_PSEUDO_ATTR_FOCUS_VISIBLE = "data-chiselo-force-focus-visible";
  const DIRECT_PSEUDO_ATTR_FOCUS_WITHIN = "data-chiselo-force-focus-within";
  const DIRECT_STYLESHEET_STYLE_KEYS = new Set([
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "color",
    "textAlign",
    "fill",
    "stroke",
    "strokeWidth",
    "radius",
    "shadow",
    "objectFit"
  ]);
  const DIRECT_LOCAL_FRAME_STYLE_KEYS = new Set([
    "fontFamily",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "letterSpacing",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "strokeWidth",
    "display",
    "flexDirection",
    "justifyContent",
    "alignItems",
    "gap",
    "flexWrap",
    "textTransform",
    "whiteSpace"
  ]);

  let deck = sampleDeck();
  let editorMode = "deck";
  let currentSlideIndex = 0;
  let selectedId = null;
  let selectedDeckGroupId = null;
  let directFrame = null;
  let directSelectedNode = null;
  let directSelectedNodes = [];
  let directHadDoctype = true;
  let directBaseHref = "";
  let directCanvasSize = null;
  let directPreviewWidth = null;
  let directPreviewRenderFrame = 0;
  let directLayoutMode = "transform";
  let pendingDirectTextEditNode = null;
  let activeDirectTextEditNode = null;
  let activeDirectTextEditFinish = null;
  // Text editing keeps the current canvas and selection geometry stable until
  // the edit is committed. Reflow is settled once when editing ends.
  let directTextEditSelectionRect = null;
  let htmlTreeTimer = null;
  let htmlTreeIdleId = null;
  let htmlDiagnosticsTimer = null;
  let htmlDiagnosticsIdleId = null;
  let directLayoutTimer = null;
  let suppressDirectMutationRefresh = false;
  let directMutationRefreshPending = false;
  let directTreeRefreshPending = false;
  let directHoverFrame = 0;
  let pendingDirectHoverNode = null;
  let lastHTMLTreeSignature = "";
  let lastHTMLDiagnosticsSignature = "";
  let directStylesheetWritebackCount = 0;
  // CSSOM serialization is lossy. Track only linked stylesheets that have
  // received an intentional edit so untouched files keep their source bytes.
  let directDirtyStylesheetKeys = new Set();
  let directVisualBaseline = null;
  let directVisualBaselineTimer = null;
  let htmlTreeTextCache = null;
  let selectionBridgeTimer = null;
  let selectionBoxFrame = 0;
  let directSelectionPayloadCache = null;
  let directSelectionPayloadCacheSignature = "";
  let pendingSelectionPayload = null;
  let directPseudoPreviewState = "none";
  let scale = 1;
  let fitScale = 1;
  let userZoom = 1;
  let activeGesture = null;
  let gestureListenerTargets = [];
  let gesturePointerCaptureTarget = null;
  let gesturePointerId = null;
  let historyPast = [];
  let historyFuture = [];
  let historyCoalesceKey = null;
  let historyCoalesceUntil = 0;
  let suppressHistory = false;
  let documentDirtyPosted = false;
  let documentDirtyRevision = 0;
  let directLoadRevision = 0;
  let cancelDirectFrameWrite = null;
  let bridgeSessionID = "";
  let directRuntimeMode = "safe";
  let directIntegrityToken = "";
  let directOriginalSource = "";
  let directDocumentModified = false;
  let directSaveRevision = 0;
  const editorGeometry = window.ChiseloEditorGeometry.create({
    minSize: MIN_SIZE,
    snapDistance: SNAP_DISTANCE
  });
  const {
    clampNumber,
    resizeRect,
    bestSnap,
    snapNumber,
    distanceToRect,
    formatTransformNumber,
    rectChanged: directRectChanged,
    elementArea,
    roundedRect,
    rectOverflowAmount,
    rectIntersection,
    rectArea
  } = editorGeometry;
  const directSourceMapping = window.ChiseloSourceMapping.create({
    directSourceNodeIsVisible,
    normalizedClassList,
    normalizedText,
    directNodeToken
  });
  const visualChangeLogic = window.ChiseloVisualChange.create({
    visualStylesheetRuleDiffers,
    truncateDiagnosticText,
    maxRevertTextLength: MAX_VISUAL_REVERT_TEXT_LENGTH
  });

  function sampleDeck() {
    return {
      version: 1,
      canvas: {
        width: 1280,
        height: 720,
        background: "#f8fafc"
      },
      slides: [
        {
          id: "slide-1",
          title: "HTML 精修页面",
          elements: [
            {
              id: "title",
              type: "text",
              x: 86,
              y: 64,
              w: 720,
              h: 86,
              rotation: 0,
              z: 20,
              text: "Chiselo",
              style: {
                fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif",
                fontSize: 58,
                fontWeight: 760,
                lineHeight: 1.05,
                color: "#111827",
                textAlign: "left"
              }
            },
            {
              id: "subtitle",
              type: "text",
              x: 90,
              y: 160,
              w: 600,
              h: 88,
              rotation: 0,
              z: 19,
              text: "HTML 精修、交付预检、多格式输出。",
              style: {
                fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                fontSize: 28,
                fontWeight: 420,
                lineHeight: 1.22,
                color: "#475569",
                textAlign: "left"
              }
            },
            {
              id: "panel",
              type: "rect",
              x: 770,
              y: 88,
              w: 380,
              h: 470,
              rotation: 0,
              z: 8,
              style: {
                fill: "#ffffff",
                stroke: "#d6dbe5",
                strokeWidth: 1,
                radius: 18
              }
            },
            {
              id: "accent",
              type: "rect",
              x: 818,
              y: 144,
              w: 284,
              h: 86,
              rotation: 0,
              z: 12,
              style: {
                fill: "#1769ff",
                stroke: "#1769ff",
                strokeWidth: 0,
                radius: 14
              }
            },
            {
              id: "metric",
              type: "text",
              x: 846,
              y: 161,
              w: 230,
              h: 54,
              rotation: 0,
              z: 16,
              text: "1280 x 720",
              style: {
                fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif",
                fontSize: 34,
                fontWeight: 720,
                lineHeight: 1.05,
                color: "#ffffff",
                textAlign: "center"
              }
            },
            {
              id: "note",
              type: "text",
              x: 816,
              y: 282,
              w: 290,
              h: 154,
              rotation: 0,
              z: 16,
              text: "Drag, resize, snap, adjust exact geometry, then save as schema or export clean HTML.",
              style: {
                fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
                fontSize: 24,
                fontWeight: 460,
                lineHeight: 1.28,
                color: "#334155",
                textAlign: "left"
              }
            }
          ]
        }
      ]
    };
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function currentSlide() {
    const index = Math.min(Math.max(currentSlideIndex, 0), deck.slides.length - 1);
    currentSlideIndex = index;
    return deck.slides[index];
  }

  function selectedElement() {
    if (editorMode === "html") return directSelectedElement();
    const groupSelection = deckGroupSelectionElement();
    if (groupSelection) return groupSelection;
    if (activeGesture?.mode === "deck" && activeGesture.selectionPayloadBase && activeGesture.lastRect) {
      return {
        ...activeGesture.selectionPayloadBase,
        x: activeGesture.lastRect.x,
        y: activeGesture.lastRect.y,
        w: activeGesture.lastRect.w,
        h: activeGesture.lastRect.h,
        rotation: activeGesture.lastRect.rotation || 0
      };
    }
    return currentSlide().elements.find((element) => element.id === selectedId) || null;
  }

  function deckGroupElements(groupId = selectedDeckGroupId) {
    if (!groupId || editorMode !== "deck") return [];
    return currentSlide().elements.filter((element) => element.groupId === groupId);
  }

  function deckGroupBounds(groupId = selectedDeckGroupId) {
    const elements = deckGroupElements(groupId);
    if (!elements.length) return null;

    const left = Math.min(...elements.map((element) => Number(element.x) || 0));
    const top = Math.min(...elements.map((element) => Number(element.y) || 0));
    const right = Math.max(...elements.map((element) => (Number(element.x) || 0) + (Number(element.w) || 0)));
    const bottom = Math.max(...elements.map((element) => (Number(element.y) || 0) + (Number(element.h) || 0)));
    return {
      x: Math.round(left),
      y: Math.round(top),
      w: Math.round(Math.max(1, right - left)),
      h: Math.round(Math.max(1, bottom - top)),
      rotation: 0
    };
  }

  function deckGroupMeta(groupId = selectedDeckGroupId) {
    const elements = deckGroupElements(groupId);
    const first = elements[0] || null;
    return {
      groupRole: first?.groupRole || "module",
      groupLabel: first?.groupLabel || "模块"
    };
  }

  function deckGroupSelectionBase(groupId = selectedDeckGroupId) {
    const bounds = deckGroupBounds(groupId);
    if (!bounds) return null;

    const meta = deckGroupMeta(groupId);
    const count = deckGroupElements(groupId).length;
    return {
      id: `chiselo-deck-group-${groupId}`,
      type: "deck-group",
      tagName: "group",
      htmlPath: `已选中模块：${meta.groupLabel}`,
      semanticRole: "module-group",
      semanticLabel: "模块组",
      groupId,
      groupRole: meta.groupRole,
      groupLabel: meta.groupLabel,
      sourceKind: "module-group-selection",
      editability: "group-editable",
      fidelity: "native",
      captureNote: `模块组包含 ${count} 个可编辑对象，可整组移动、对齐和吸附。`,
      x: bounds.x,
      y: bounds.y,
      w: bounds.w,
      h: bounds.h,
      rotation: 0,
      z: 0,
      text: `已选中模块：${meta.groupLabel}（${count} 个对象）`,
      style: null
    };
  }

  function deckGroupSelectionElement() {
    if (!selectedDeckGroupId || editorMode !== "deck") return null;

    if (activeGesture?.mode === "deck" && activeGesture.type === "group-drag" && activeGesture.selectionPayloadBase && activeGesture.lastRect) {
      return {
        ...activeGesture.selectionPayloadBase,
        x: activeGesture.lastRect.x,
        y: activeGesture.lastRect.y,
        w: activeGesture.lastRect.w,
        h: activeGesture.lastRect.h,
        rotation: 0
      };
    }

    return deckGroupSelectionBase(selectedDeckGroupId);
  }

  function isDeckGroupSelection() {
    return editorMode === "deck" && Boolean(selectedDeckGroupId && deckGroupBounds(selectedDeckGroupId));
  }

  function clearDeckGroupSelection() {
    selectedDeckGroupId = null;
  }

  function sanitizeBridgeValue(value, seen = new WeakSet()) {
    if (value === null) return null;

    const type = typeof value;
    if (type === "string" || type === "boolean") return value;
    if (type === "number") return Number.isFinite(value) ? value : null;
    if (type === "undefined" || type === "function" || type === "symbol") return undefined;

    if (Array.isArray(value)) {
      return value
        .map((item) => sanitizeBridgeValue(item, seen))
        .filter((item) => item !== undefined);
    }

    if (type === "object") {
      if (seen.has(value)) return undefined;
      seen.add(value);

      const output = {};
      for (const [key, item] of Object.entries(value)) {
        const sanitized = sanitizeBridgeValue(item, seen);
        if (sanitized !== undefined) output[key] = sanitized;
      }
      seen.delete(value);
      return output;
    }

    return undefined;
  }

  function postMessage(type, payload = {}) {
    const handler = window.webkit?.messageHandlers?.chiselo;
    if (!handler) return;

    const body = { type, sessionID: bridgeSessionID, ...payload };
    try {
      handler.postMessage(body);
    } catch {
      try {
        handler.postMessage(sanitizeBridgeValue(body) || { type, sessionID: bridgeSessionID });
      } catch {
        // Browser preview fallback.
      }
    }
  }

  function postDeckChanged() {
    if (editorMode === "html") return;
    postMessage("deckChanged", { deck, slideIndex: currentSlideIndex });
  }

  function selectionPayload() {
    const directNodes = editorMode === "html" ? directSelectionNodes() : [];
    const activePath = activeGesture?.mode === "html" ? activeGesture.selectionPayloadBase?.htmlPath : null;
    return {
      element: selectedElement(),
      slideIndex: currentSlideIndex,
      path: editorMode === "html" && directNodes.length > 1
        ? (activePath || `已选中 ${directNodes.length} 个对象`)
        : editorMode === "html" && directSelectedNode
          ? (activePath || directNodePath(directSelectedNode))
          : null
    };
  }

  function flushSelectionChanged() {
    const payload = pendingSelectionPayload || selectionPayload();
    pendingSelectionPayload = null;
    postMessage("selectionChanged", payload);
  }

  function postSelectionChanged(options = {}) {
    if (editorMode === "html" && directPseudoPreviewState !== "none") {
      applyDirectPseudoPreviewState();
    }
    pendingSelectionPayload = options.payload || null;

    if (options.immediate) {
      clearTimeout(selectionBridgeTimer);
      selectionBridgeTimer = null;
      flushSelectionChanged();
      return;
    }

    if (selectionBridgeTimer) return;
    selectionBridgeTimer = setTimeout(() => {
      selectionBridgeTimer = null;
      flushSelectionChanged();
    }, 32);
  }

  function historyState() {
    const nextUndo = historyPast[historyPast.length - 1] || null;
    const nextRedo = historyFuture[historyFuture.length - 1] || null;
    return {
      canUndo: historyPast.length > 0,
      canRedo: historyFuture.length > 0,
      undoDepth: historyPast.length,
      redoDepth: historyFuture.length,
      nextUndoLabel: nextUndo?.label || null,
      nextRedoLabel: nextRedo?.label || null
    };
  }

  function serializableVisualBaseline() {
    if (!directVisualBaseline) return null;
    return {
      capturedAt: directVisualBaseline.capturedAt || 0,
      entries: [...(directVisualBaseline.entries || new Map()).entries()],
      stylesheetRules: [...(directVisualBaseline.stylesheetRules || new Map()).entries()]
    };
  }

  function getHistorySnapshot() {
    return {
      past: historyPast,
      future: historyFuture,
      slideIndex: currentSlideIndex,
      saveRevision: directSaveRevision,
      visualBaseline: serializableVisualBaseline()
    };
  }

  function restoreHistorySnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object") return false;
    historyPast = Array.isArray(snapshot.past) ? snapshot.past : [];
    historyFuture = Array.isArray(snapshot.future) ? snapshot.future : [];
    resetHistoryCoalescing();
    if (editorMode === "deck" && Number.isInteger(snapshot.slideIndex)) selectSlide(snapshot.slideIndex);
    directSaveRevision = Number(snapshot.saveRevision) || 0;
    const baseline = snapshot.visualBaseline;
    if (baseline && Array.isArray(baseline.entries) && Array.isArray(baseline.stylesheetRules)) {
      directVisualBaseline = {
        capturedAt: Number(baseline.capturedAt) || 0,
        entries: new Map(Array.isArray(baseline.entries) ? baseline.entries : []),
        stylesheetRules: new Map(Array.isArray(baseline.stylesheetRules) ? baseline.stylesheetRules : [])
      };
    } else {
      directVisualBaseline = null;
    }
    postHistoryChanged();
    return true;
  }

  function postHistoryChanged() {
    postMessage("historyChanged", historyState());
  }

  function postHTMLTreeChanged(options = {}) {
    if (editorMode !== "html") return;
    const tree = buildHTMLTree();
    const signature = JSON.stringify(tree);
    if (signature === lastHTMLTreeSignature) return;
    lastHTMLTreeSignature = signature;
    if (options.includeDiagnostics === false) {
      postMessage("htmlTreeChanged", { tree });
      return;
    }
    const diagnostics = getImportDiagnostics();
    lastHTMLDiagnosticsSignature = JSON.stringify(diagnostics);
    postMessage("htmlTreeChanged", { tree, diagnostics });
  }

  function postHTMLDiagnosticsChanged() {
    if (editorMode !== "html") return;
    const diagnostics = getImportDiagnostics();
    const signature = JSON.stringify(diagnostics);
    if (signature === lastHTMLDiagnosticsSignature) return;
    lastHTMLDiagnosticsSignature = signature;
    postMessage("htmlDiagnosticsChanged", { diagnostics });
  }

  function scheduleHTMLTreeChanged(options = {}) {
    if (editorMode !== "html") return;
    clearTimeout(htmlTreeTimer);
    if (htmlTreeIdleId && window.cancelIdleCallback) {
      window.cancelIdleCallback(htmlTreeIdleId);
      htmlTreeIdleId = null;
    }
    const delay = Number.isFinite(options.delay) ? options.delay : 140;
    htmlTreeTimer = setTimeout(() => {
      if (window.requestIdleCallback) {
        htmlTreeIdleId = window.requestIdleCallback(() => {
          htmlTreeIdleId = null;
          postHTMLTreeChanged(options);
        }, { timeout: 500 });
      } else {
        postHTMLTreeChanged(options);
      }
    }, delay);
  }

  function scheduleHTMLDiagnosticsChanged(options = {}) {
    if (editorMode !== "html") return;
    clearTimeout(htmlDiagnosticsTimer);
    if (htmlDiagnosticsIdleId && window.cancelIdleCallback) {
      window.cancelIdleCallback(htmlDiagnosticsIdleId);
      htmlDiagnosticsIdleId = null;
    }
    const delay = Number.isFinite(options.delay) ? options.delay : 320;
    const idleTimeout = Number.isFinite(options.idleTimeout) ? options.idleTimeout : 1000;
    htmlDiagnosticsTimer = setTimeout(() => {
      htmlDiagnosticsTimer = null;
      if (window.requestIdleCallback) {
        htmlDiagnosticsIdleId = window.requestIdleCallback(() => {
          htmlDiagnosticsIdleId = null;
          postHTMLDiagnosticsChanged();
        }, { timeout: idleTimeout });
      } else {
        postHTMLDiagnosticsChanged();
      }
    }, delay);
  }

  function scheduleDirectLayoutRefresh() {
    if (editorMode !== "html") return;
    if (activeDirectTextEditNode?.isConnected || activeGesture?.mode === "html") {
      clearTimeout(directLayoutTimer);
      directLayoutTimer = null;
      return;
    }
    clearTimeout(directLayoutTimer);
    const delay = 40;
    directLayoutTimer = setTimeout(() => {
      if (activeDirectTextEditNode?.isConnected || activeGesture?.mode === "html") return;
      collapseDirectQuickActions();
      // Ordinary typing/style/geometry edits keep the stage and its origin.
      // A deliberate structural operation may invalidate the cached canvas.
      if (!directCanvasSize) fitStage({ preserveScale: true });
      updatePageBoundaryOverlay();
      updateSelectionBox();
    }, delay);
  }

  function cancelDirectDeferredWork() {
    clearTimeout(htmlTreeTimer);
    htmlTreeTimer = null;
    if (htmlTreeIdleId && window.cancelIdleCallback) {
      window.cancelIdleCallback(htmlTreeIdleId);
    }
    htmlTreeIdleId = null;

    clearTimeout(htmlDiagnosticsTimer);
    htmlDiagnosticsTimer = null;
    if (htmlDiagnosticsIdleId && window.cancelIdleCallback) {
      window.cancelIdleCallback(htmlDiagnosticsIdleId);
    }
    htmlDiagnosticsIdleId = null;

    clearTimeout(directLayoutTimer);
    directLayoutTimer = null;
    directTextEditSelectionRect = null;
    clearTimeout(directVisualBaselineTimer);
    directVisualBaselineTimer = null;
    clearTimeout(selectionBridgeTimer);
    selectionBridgeTimer = null;

    if (selectionBoxFrame) cancelAnimationFrame(selectionBoxFrame);
    selectionBoxFrame = 0;
    if (directPreviewRenderFrame) cancelAnimationFrame(directPreviewRenderFrame);
    directPreviewRenderFrame = 0;
    if (directHoverFrame) cancelAnimationFrame(directHoverFrame);
    directHoverFrame = 0;

    pendingSelectionPayload = null;
    pendingDirectHoverNode = null;
    clearDirectSelectionPayloadCache();
  }

  function mutationsAffectHTMLTree(mutations) {
    for (const mutation of mutations) {
      if (mutation.type === "childList" || mutation.type === "characterData") {
        return true;
      }

      if (mutation.type !== "attributes") continue;
      const name = mutation.attributeName || "";
      if (name.startsWith("data-chiselo")) continue;
      if (name === "id" || name === "class" || name === "src" || name === "alt" || name === "href" || name === "title" || name === "hidden" || name === "aria-label") {
        return true;
      }

      if (name.startsWith("data-") && !name.startsWith("data-chiselo")) {
        return true;
      }
    }

    return false;
  }

  function withSuppressedDirectMutationRefresh(callback) {
    suppressDirectMutationRefresh = true;
    try {
      return callback();
    } finally {
      setTimeout(() => {
        suppressDirectMutationRefresh = false;
      }, 0);
    }
  }

  function scheduleSelectionBoxUpdate() {
    if (selectionBoxFrame) return;
    selectionBoxFrame = requestAnimationFrame(() => {
      selectionBoxFrame = 0;
      updateSelectionBox();
    });
  }

  function pushHistory(options = {}) {
    if (suppressHistory) return;
    ensureDirectVisualBaseline();
    markDocumentDirty();

    const key = options.coalesceKey || null;
    const label = historyLabel(options.label);
    const interval = Number.isFinite(options.interval) ? options.interval : 700;
    const now = performance.now();
    if (key && historyCoalesceKey === key && now < historyCoalesceUntil) {
      historyCoalesceUntil = now + interval;
      const last = historyPast[historyPast.length - 1];
      if (last) last.label = label;
      postHistoryChanged();
      return;
    }

    historyCoalesceKey = key;
    historyCoalesceUntil = key ? now + interval : 0;
    historyPast.push({ snapshot: currentSnapshot(), label });
    directDocumentModified = true;
    if (historyPast.length > 100) historyPast.shift();
    historyFuture = [];
    postHistoryChanged();
  }

  function ensureDirectVisualBaseline() {
    if (editorMode !== "html" || directVisualBaseline?.entries) return;
    if (directVisualBaselineTimer) {
      clearTimeout(directVisualBaselineTimer);
      directVisualBaselineTimer = null;
    }
    const doc = directFrame?.contentDocument;
    if (!doc?.body) return;
    directVisualBaseline = captureDirectVisualSnapshot(doc);
  }

  function historyLabel(label) {
    return String(label || "编辑对象").trim() || "编辑对象";
  }

  function historyEntrySnapshot(entry) {
    return typeof entry === "string" ? entry : entry?.snapshot;
  }

  function historyEntryLabel(entry, fallback = "编辑对象") {
    return historyLabel(typeof entry === "string" ? fallback : entry?.label || fallback);
  }

  function resetHistoryCoalescing() {
    historyCoalesceKey = null;
    historyCoalesceUntil = 0;
  }

  function markDocumentDirty() {
    documentDirtyPosted = true;
    documentDirtyRevision += 1;
    postMessage("documentDirty", { revision: documentDirtyRevision });
  }

  function clearDirty() {
    documentDirtyPosted = false;
  }

  function markSavedFromBase64(base64) {
    directOriginalSource = decodeBase64(base64);
    directSaveRevision += 1;
    directDocumentModified = false;
    directDirtyStylesheetKeys.clear();
    clearDirty();
  }

  function currentSnapshot() {
    if (editorMode === "html") {
      return JSON.stringify({
        mode: "html",
        html: exportDirectHTML({ session: true }),
        dirtyStylesheetKeys: [...directDirtyStylesheetKeys],
        originalSource: directOriginalSource,
        saveRevision: directSaveRevision,
        baseHref: directBaseHref,
        integrityToken: directIntegrityToken,
        documentModified: directDocumentModified
      });
    }

    return JSON.stringify({ mode: "deck", deck });
  }

  async function restoreFromSnapshot(snapshot) {
    suppressHistory = true;
    resetHistoryCoalescing();
    const parsed = JSON.parse(snapshot);

    if (parsed.mode === "html") {
      const restored = await loadDirectHTML(parsed.html, parsed.baseHref || directBaseHref, {
        resetView: false,
        preserveDirty: true,
        preserveBaseline: true,
        preserveHistory: true,
        preserveCanvasSize: true,
        preserveOriginalSource: true,
        integrityToken: parsed.integrityToken || directIntegrityToken,
        documentModified: Boolean(parsed.documentModified) || parsed.saveRevision !== directSaveRevision || parsed.originalSource !== directOriginalSource,
        dirtyStylesheetKeys: parsed.dirtyStylesheetKeys || []
      });
      if (!restored) {
        suppressHistory = false;
        resetHistoryCoalescing();
        return false;
      }
      // Undo must restore the linked file even when the target snapshot was
      // taken before that stylesheet received its first edit or was saved.
      if (parsed.saveRevision !== directSaveRevision) {
        for (const node of directFrame.contentDocument.querySelectorAll("style[data-chiselo-linked-stylesheet-file]")) {
          if (!isWritableDirectMirror(node)) continue;
          directDirtyStylesheetKeys.add(`link:${node.getAttribute("data-chiselo-linked-stylesheet-file")}`);
        }
      }
    } else {
      deck = parsed.deck || parsed;
      editorMode = "deck";
      currentSlideIndex = Math.min(currentSlideIndex, deck.slides.length - 1);
      selectedId = null;
      clearDeckGroupSelection();
      directSelectedNode = null;
      render();
      postDeckChanged();
      postSelectionChanged({ immediate: true });
    }

    suppressHistory = false;
    if (editorMode === "html" && !directDocumentModified) {
      clearDirty();
      postMessage("documentClean");
    }
    postHistoryChanged();
    return true;
  }

  function undo() {
    if (!historyPast.length) return;
    resetHistoryCoalescing();
    const entry = historyPast.pop();
    historyFuture.push({ snapshot: currentSnapshot(), label: historyEntryLabel(entry) });
    markDocumentDirty();
    postHistoryChanged();
    return restoreFromSnapshot(historyEntrySnapshot(entry));
  }

  function redo() {
    if (!historyFuture.length) return;
    resetHistoryCoalescing();
    const entry = historyFuture.pop();
    historyPast.push({ snapshot: currentSnapshot(), label: historyEntryLabel(entry) });
    markDocumentDirty();
    postHistoryChanged();
    return restoreFromSnapshot(historyEntrySnapshot(entry));
  }

  function fitStage(options = {}) {
    const canvas = editorMode === "html" ? directCanvas() : deck.canvas;
    const responsivePreviewBorder = editorMode === "html" && directPreviewWidth ? 2 : 0;
    const bounds = viewport.getBoundingClientRect();
    const pad = 68;
    const previousScale = scale;
    const fitX = Math.max(0.1, (bounds.width - pad) / canvas.width);
    const fitY = Math.max(0.1, (bounds.height - pad) / canvas.height);
    // An imported HTML document is a CSS-pixel document, not a slide. Never
    // resize it to follow the editor window: only an explicit zoom action may
    // change its scale. Overflow is intentionally handled by the viewport.
    fitScale = editorMode === "html"
      ? 1
      : Math.min(fitX, fitY, 1.35);
    if (options.preserveScale && Number.isFinite(previousScale) && previousScale > 0) {
      scale = clampNumber(previousScale, 0.05, 8);
      userZoom = scale / Math.max(fitScale, 0.001);
    } else {
      scale = clampNumber(fitScale * userZoom, 0.05, 8);
    }

    stage.style.width = `${canvas.width}px`;
    stage.style.height = `${canvas.height}px`;
    stage.style.transform = `scale(${scale})`;
    stageOuter.style.width = `${(canvas.width + responsivePreviewBorder) * scale}px`;
    stageOuter.style.height = `${(canvas.height + responsivePreviewBorder) * scale}px`;
    applyOverlayScaleVariables();
    const overflowsX = (canvas.width + responsivePreviewBorder) * scale + pad > bounds.width;
    const overflowsY = (canvas.height + responsivePreviewBorder) * scale + pad > bounds.height;
    viewport.classList.toggle("is-scrollable", overflowsX || overflowsY);
    viewport.classList.toggle("is-overflow-x", overflowsX);
    viewport.classList.toggle("is-overflow-y", overflowsY);
  }

  function resetZoom() {
    userZoom = 1;
  }

  function setHTMLZoomPreset(preset) {
    if (editorMode !== "html") return null;

    const canvas = directCanvas();
    if (preset === "fit-width") {
      const bounds = viewport.getBoundingClientRect();
      userZoom = clampNumber(Math.max(0.1, (bounds.width - 68) / canvas.width), MIN_USER_ZOOM, MAX_USER_ZOOM);
    } else {
      userZoom = 1;
    }
    fitStage();
    updateSelectionBox();
    return { scale, fitScale, userZoom };
  }

  function applyOverlayScaleVariables() {
    const inverse = 1 / Math.max(scale, 0.05);
    stage.style.setProperty("--selection-border-width", `${Math.max(1, 2 * inverse)}px`);
    stage.style.setProperty("--selection-radius", `${8 * inverse}px`);
    const handleSize = Math.max(12, 14 * inverse);
    stage.style.setProperty("--handle-size", `${handleSize}px`);
    stage.style.setProperty("--handle-half", `${handleSize / 2}px`);
    stage.style.setProperty("--handle-offset", `${-(handleSize / 2)}px`);
    stage.style.setProperty("--toolbar-offset", `${-42 * inverse}px`);
    stage.style.setProperty("--hover-label-offset", `${-28 * inverse}px`);
    stage.style.setProperty("--overlay-scale", `${inverse}`);
  }

  function viewportPointFromEvent(event) {
    if (directFrame?.contentWindow && event.view === directFrame.contentWindow) {
      const frameRect = directFrame.getBoundingClientRect();
      return {
        x: frameRect.left + event.clientX * scale,
        y: frameRect.top + event.clientY * scale
      };
    }

    return { x: event.clientX, y: event.clientY };
  }

  function zoomAtPoint(nextUserZoom, point) {
    const stageRect = stage.getBoundingClientRect();
    const localPoint = {
      x: (point.x - stageRect.left) / scale,
      y: (point.y - stageRect.top) / scale
    };

    userZoom = clampNumber(nextUserZoom, MIN_USER_ZOOM, MAX_USER_ZOOM);
    fitStage();

    const nextStageRect = stage.getBoundingClientRect();
    const nextPoint = {
      x: nextStageRect.left + localPoint.x * scale,
      y: nextStageRect.top + localPoint.y * scale
    };
    viewport.scrollLeft += nextPoint.x - point.x;
    viewport.scrollTop += nextPoint.y - point.y;
    updateSelectionBox();
  }

  function handleViewportWheel(event) {
    if (!(event.metaKey || event.ctrlKey)) return;

    event.preventDefault();
    event.stopPropagation();
    const point = viewportPointFromEvent(event);
    const zoomFactor = Math.exp(-event.deltaY * 0.002);
    zoomAtPoint(userZoom * zoomFactor, point);
  }

  function directCanvas() {
    if (!directCanvasSize) directCanvasSize = measureDirectCanvas();
    return directCanvasSize;
  }

  function measureDirectCanvas() {
    const doc = directFrame?.contentDocument;
    const root = doc?.documentElement;
    const body = doc?.body;
    const contentBounds = directTopLevelContentBounds(doc);
    const bodyRect = body?.getBoundingClientRect?.();
    const rootRect = root?.getBoundingClientRect?.();
    const width = directPreviewWidth || Math.max(
      640,
      contentBounds.width || 0,
      body?.scrollWidth && !contentBounds.width ? body.scrollWidth : 0,
      root?.scrollWidth && !contentBounds.width ? root.scrollWidth : 0,
      bodyRect?.width && !contentBounds.width ? bodyRect.width : 0,
      rootRect?.width && !contentBounds.width ? rootRect.width : 0,
      directFrame?.offsetWidth || 0
    );
    const height = Math.max(
      360,
      contentBounds.height || 0,
      body?.scrollHeight && !contentBounds.height ? body.scrollHeight : 0,
      root?.scrollHeight && !contentBounds.height ? root.scrollHeight : 0,
      bodyRect?.height && !contentBounds.height ? bodyRect.height : 0,
      rootRect?.height && !contentBounds.height ? rootRect.height : 0,
      directFrame?.offsetHeight || 0
    );
    return { width: Math.ceil(width), height: Math.ceil(height), background: "#ffffff" };
  }

  function directTopLevelContentBounds(doc) {
    if (!doc?.body) return { width: 0, height: 0 };
    const win = doc.defaultView;
    let width = 0;
    let bottom = 0;

    for (const node of doc.body.children || []) {
      if (!node || node.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = node.tagName?.toLowerCase?.() || "";
      if (["script", "style", "meta", "link", "base", "title", "noscript"].includes(tag)) continue;
      if (node.hasAttribute?.("data-chiselo-style")) continue;
      const style = win.getComputedStyle(node);
      if (!isVisibleStyle(style)) continue;
      if (style.position === "fixed") continue;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) continue;
      const marginX = (parseFloat(style.marginLeft) || 0) + (parseFloat(style.marginRight) || 0);
      const marginBottom = parseFloat(style.marginBottom) || 0;
      width = Math.max(width, rect.width + marginX);
      bottom = Math.max(bottom, rect.bottom + (win.scrollY || 0) + marginBottom);
    }

    return {
      width: Math.ceil(width),
      height: Math.ceil(bottom)
    };
  }

  function render() {
    if (editorMode === "html") {
      renderDirectHTML({ preserveScale: true });
      return;
    }

    stage.classList.remove("is-html-document");
    hoverBox.hidden = true;
    fitStage();
    surface.style.background = deck.canvas.background || "#ffffff";
    surface.innerHTML = "";
    layer.innerHTML = "";
    updatePageBoundaryOverlay();

    const elements = [...currentSlide().elements].sort((a, b) => a.z - b.z);
    for (const element of elements) {
      layer.appendChild(createElementNode(element));
    }

    updateSelectionBox();
    postDeckChanged();
  }

  function renderDirectHTML(options = {}) {
    stage.classList.add("is-html-document");
    stage.classList.toggle("is-responsive-preview", Boolean(directPreviewWidth));
    fitStage({ preserveScale: Boolean(options.preserveScale) });
    surface.style.background = "#ffffff";
    layer.innerHTML = "";
    updatePageBoundaryOverlay();
    updateSelectionBox();
  }

  function createElementNode(element) {
    const node = document.createElement("div");
    node.className = "element";
    node.dataset.id = element.id;
    node.dataset.type = element.type;
    if (element.locked) node.classList.add("is-locked");
    applyElementStyle(node, element);

    if (element.type === "text") {
      const content = document.createElement("div");
      content.className = "text-content";
      content.textContent = element.text || "";
      applyTextStyle(content, element.style || {});
      content.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        beginTextEdit(element.id, content);
      });
      node.appendChild(content);
    } else if (element.type === "image") {
      const image = document.createElement("img");
      image.className = "image-content";
      image.alt = element.imageAlt || "";
      image.draggable = false;
      image.src = element.imageSource || "";
      applyImageStyle(image, element.style || {});
      node.appendChild(image);
    } else {
      const shape = document.createElement("div");
      shape.className = "shape-content";
      applyShapeStyle(shape, element.style || {});
      node.appendChild(shape);
    }

    node.addEventListener("pointerdown", (event) => beginDrag(event, element.id));
    return node;
  }

  function applyElementStyle(node, element) {
    node.style.left = `${element.x}px`;
    node.style.top = `${element.y}px`;
    node.style.width = `${element.w}px`;
    node.style.height = `${element.h}px`;
    node.style.zIndex = `${element.z}`;
    node.style.transform = `rotate(${element.rotation || 0}deg)`;
  }

  function applyTextStyle(node, style) {
    node.style.fontFamily = style.fontFamily || "-apple-system, BlinkMacSystemFont, sans-serif";
    node.style.fontSize = `${style.fontSize || 28}px`;
    node.style.fontWeight = `${style.fontWeight || 400}`;
    node.style.lineHeight = `${style.lineHeight || 1.2}`;
    node.style.color = style.color || "#111827";
    node.style.textAlign = style.textAlign || "left";
    node.style.background = style.fill || "transparent";
    node.style.border = `${style.strokeWidth || 0}px solid ${style.stroke || "transparent"}`;
    node.style.borderRadius = `${style.radius || 0}px`;
    node.style.boxShadow = shadowValue(style.shadow);
  }

  function applyShapeStyle(node, style) {
    node.style.background = style.fill || "#ffffff";
    node.style.border = `${style.strokeWidth || 0}px solid ${style.stroke || "transparent"}`;
    node.style.borderRadius = `${style.radius || 0}px`;
    node.style.boxShadow = shadowValue(style.shadow);
  }

  function applyImageStyle(node, style) {
    node.style.width = "100%";
    node.style.height = "100%";
    node.style.display = "block";
    node.style.objectFit = objectFitValue(style.objectFit, "cover");
    node.style.border = `${style.strokeWidth || 0}px solid ${style.stroke || "transparent"}`;
    node.style.borderRadius = `${style.radius || 0}px`;
    node.style.boxShadow = shadowValue(style.shadow);
  }

  function updateSelectionBox() {
    if (editorMode === "html") {
      updateDirectSelectionBox();
      return;
    }

    const element = selectedElement();
    if (!element) {
      selectionBox.hidden = true;
      selectionBox.innerHTML = "";
      delete selectionBox.dataset.selectedId;
      delete selectionBox.dataset.locked;
      delete selectionBox.dataset.group;
      selectionBox.classList.remove("is-group");
      return;
    }

    const locked = Boolean(element.locked);
    const groupSelected = isDeckGroupSelection();
    const shouldRebuildChrome = selectionBox.dataset.selectedId !== element.id
      || selectionBox.dataset.locked !== String(locked)
      || selectionBox.dataset.group !== String(groupSelected);
    selectionBox.hidden = false;
    selectionBox.classList.toggle("is-locked", locked);
    selectionBox.classList.toggle("is-group", groupSelected);
    selectionBox.style.left = `${element.x}px`;
    selectionBox.style.top = `${element.y}px`;
    selectionBox.style.width = `${element.w}px`;
    selectionBox.style.height = `${element.h}px`;
    selectionBox.style.transform = `rotate(${element.rotation || 0}deg)`;

    if (!shouldRebuildChrome) return;

    selectionBox.dataset.selectedId = element.id;
    selectionBox.dataset.locked = String(locked);
    selectionBox.dataset.group = String(groupSelected);
    selectionBox.innerHTML = "";

    if (groupSelected) {
      const badge = document.createElement("div");
      badge.className = "group-badge";
      badge.textContent = element.groupLabel || "模块组";
      selectionBox.appendChild(badge);
    } else {
      for (const handle of handles) {
        const grip = document.createElement("div");
        grip.className = "resize-handle";
        grip.dataset.handle = handle;
        grip.addEventListener("pointerdown", (event) => beginResize(event, handle));
        selectionBox.appendChild(grip);
      }
    }

    if (element.locked) {
      const badge = document.createElement("div");
      badge.className = "lock-badge";
      badge.textContent = "Locked";
      selectionBox.appendChild(badge);
    }
  }

  function selectElement(id, options = {}) {
    const preserveGroup = options.preserveGroup && selectedDeckGroupId;
    const hadGroupSelection = Boolean(selectedDeckGroupId);
    if (!preserveGroup) clearDeckGroupSelection();
    if (selectedId === id && (preserveGroup || !hadGroupSelection)) return;
    selectedId = id;
    updateSelectionBox();
    postSelectionChanged({ immediate: true });
  }

  function selectElementById(id) {
    if (editorMode !== "deck") return null;
    const element = currentSlide().elements.find((item) => item.id === id);
    if (!element) return null;
    selectElement(id);
    return selectedElement();
  }

  function selectGroupById(groupId) {
    if (editorMode !== "deck") return null;
    const elements = deckGroupElements(groupId);
    if (!groupId || !elements.length) return null;
    const previousSelected = elements.find((element) => element.id === selectedId);
    selectedDeckGroupId = groupId;
    selectedId = previousSelected?.id || elements[0].id;
    updateSelectionBox();
    postSelectionChanged({ immediate: true });
    return selectedElement();
  }

  function selectCurrentGroup() {
    if (editorMode !== "deck") return null;
    const element = currentSlide().elements.find((item) => item.id === selectedId);
    if (!element?.groupId) return selectedElement();
    return selectGroupById(element.groupId);
  }

  function clearSelection() {
    if (editorMode === "html") {
      finishActiveDirectTextEdit({ defer: false });
      directSelectedNode = null;
      directSelectedNodes = [];
      selectedId = null;
      clearDeckGroupSelection();
      updateSelectionBox();
      postSelectionChanged();
      return;
    }

    selectedId = null;
    clearDeckGroupSelection();
    updateSelectionBox();
    postSelectionChanged({ immediate: true });
  }

  function pointFromEvent(event) {
    const rect = stage.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale
    };
  }

  function beginDrag(event, id) {
    if (event.button !== 0) return;

    const element = currentSlide().elements.find((item) => item.id === id);
    if (!element) return;
    const dragGroupId = selectedDeckGroupId && element.groupId === selectedDeckGroupId ? selectedDeckGroupId : null;
    const dragGroupElements = dragGroupId ? deckGroupElements(dragGroupId) : [];
    const shouldDragGroup = dragGroupId && dragGroupElements.length > 1;

    selectElement(id, { preserveGroup: shouldDragGroup });
    if (element.locked || event.target.closest("[contenteditable='true']")) return;
    if (shouldDragGroup && deckGroupHasLocked(dragGroupId)) return;

    event.preventDefault();
    pushHistory({ label: "移动对象" });

    if (shouldDragGroup) {
      const startRect = deckGroupBounds(dragGroupId);
      if (!startRect) return;

      activeGesture = {
        mode: "deck",
        type: "group-drag",
        id,
        groupId: dragGroupId,
        groupElementIds: dragGroupElements.map((item) => item.id),
        startPoint: pointFromEvent(event),
        startRect,
        startRects: dragGroupElements.map((item) => ({ id: item.id, rect: rectOf(item) })),
        lastRect: startRect,
        selectionPayloadBase: deckGroupSelectionBase(dragGroupId)
      };

      startGestureListeners(event, document);
      return;
    }

    const startRect = rectOf(element);
    activeGesture = {
      mode: "deck",
      type: "drag",
      id,
      startPoint: pointFromEvent(event),
      startRect,
      lastRect: startRect,
      selectionPayloadBase: clone(element)
    };

    startGestureListeners(event, document);
  }

  function beginResize(event, handle) {
    if (editorMode === "html") {
      beginDirectResize(event, handle);
      return;
    }

    if (event.button !== 0) return;
    const element = selectedElement();
    if (!element || element.locked) return;
    if (isDeckGroupSelection()) return;

    event.preventDefault();
    event.stopPropagation();
    pushHistory({ label: "调整大小" });

    const startRect = rectOf(element);
    activeGesture = {
      mode: "deck",
      type: "resize",
      id: element.id,
      handle,
      startPoint: pointFromEvent(event),
      startRect,
      lastRect: startRect,
      selectionPayloadBase: clone(element),
      ratio: element.w / element.h
    };

    startGestureListeners(event, document);
  }

  function continueGesture(event) {
    if (!activeGesture) return;

    if (activeGesture.mode === "html") {
      continueDirectGesture(event);
      return;
    }

    const point = pointFromEvent(event);
    const dx = point.x - activeGesture.startPoint.x;
    const dy = point.y - activeGesture.startPoint.y;

    if (activeGesture.type === "group-drag") {
      const groupId = activeGesture.groupId;
      if (!groupId) return;

      const nextRect = {
        ...activeGesture.startRect,
        x: activeGesture.startRect.x + dx,
        y: activeGesture.startRect.y + dy
      };
      const snapped = snapRect(nextRect, activeGesture.groupElementIds || []);
      activeGesture.lastRect = snapped.rect;
      applyDeckGroupRect(groupId, snapped.rect, {
        startBounds: activeGesture.startRect,
        startRects: activeGesture.startRects,
        history: false,
        postDeck: false,
        render: false
      });
      scheduleSelectionBoxUpdate();
      showGuides(snapped.guides);
      postSelectionChanged();
      return;
    }

    const element = currentSlide().elements.find((item) => item.id === activeGesture.id);
    if (!element) return;

    let nextRect = rectOf(element);

    if (activeGesture.type === "drag") {
      nextRect = {
        ...activeGesture.startRect,
        x: activeGesture.startRect.x + dx,
        y: activeGesture.startRect.y + dy
      };
    }

    if (activeGesture.type === "resize") {
      nextRect = resizeRect(activeGesture.startRect, activeGesture.handle, dx, dy, event.shiftKey ? activeGesture.ratio : null);
    }

    const snapped = snapRect(nextRect, element.id);
    activeGesture.lastRect = snapped.rect;
    Object.assign(element, snapped.rect);
    updateDeckElementNode(element);
    scheduleSelectionBoxUpdate();
    showGuides(snapped.guides);
    postSelectionChanged();
  }

  function startGestureListeners(event, ...targets) {
    stopGestureListeners();

    gesturePointerId = event?.pointerId ?? null;
    gesturePointerCaptureTarget = activeGesture?.mode === "html" ? null : pointerCaptureTarget(event);
    try {
      if (gesturePointerCaptureTarget && gesturePointerId !== null) {
        gesturePointerCaptureTarget.setPointerCapture?.(gesturePointerId);
      }
    } catch {
      // Synthetic pointer events and some WebKit edge cases can reject capture.
    }

    for (const target of targets) {
      addGestureListenerTarget(target);
    }

    window.addEventListener("blur", endGesture);
    directFrame?.contentWindow?.addEventListener("blur", endGesture);
  }

  function pointerCaptureTarget(event) {
    if (event?.target?.setPointerCapture) return event.target;
    if (event?.currentTarget?.setPointerCapture) return event.currentTarget;
    return null;
  }

  function addGestureListenerTarget(target) {
    if (!target || gestureListenerTargets.includes(target)) return;
    target.addEventListener("pointermove", continueGesture);
    target.addEventListener("pointerup", endGesture);
    target.addEventListener("pointercancel", endGesture);
    target.addEventListener("mouseup", endGesture);
    gestureListenerTargets.push(target);
  }

  function stopGestureListeners(options = {}) {
    for (const target of gestureListenerTargets) {
      target.removeEventListener("pointermove", continueGesture);
      target.removeEventListener("pointerup", endGesture);
      target.removeEventListener("pointercancel", endGesture);
      target.removeEventListener("mouseup", endGesture);
    }
    gestureListenerTargets = [];

    window.removeEventListener("blur", endGesture);
    directFrame?.contentWindow?.removeEventListener("blur", endGesture);

    try {
      if (options.releasePointerCapture !== false && gesturePointerCaptureTarget && gesturePointerId !== null) {
        gesturePointerCaptureTarget.releasePointerCapture?.(gesturePointerId);
      }
    } catch {
      // Capture may already be gone after a cancel or cross-document release.
    }

    gesturePointerCaptureTarget = null;
    gesturePointerId = null;
  }

  function endGesture(event = null) {
    const shouldReleasePointerCapture = event?.type !== "pointerup" && event?.type !== "pointercancel";
    if (!activeGesture) {
      stopGestureListeners({ releasePointerCapture: shouldReleasePointerCapture });
      hideGuides();
      return;
    }
    const wasDirect = activeGesture.mode === "html";
    const directGestureHandledOwnLayout = wasDirect && activeGesture.handledOwnLayout;
    const finalSelectionPayload = directFinalGestureSelectionPayload(activeGesture);
    activeGesture = null;
    stopGestureListeners({ releasePointerCapture: shouldReleasePointerCapture });
    hideGuides();
    if (!wasDirect) postDeckChanged();
    if (wasDirect && directMutationRefreshPending) {
      directMutationRefreshPending = false;
      if (directGestureHandledOwnLayout) {
        updatePageBoundaryOverlay();
      } else {
        scheduleDirectLayoutRefresh();
      }
      if (directTreeRefreshPending) {
        directTreeRefreshPending = false;
        scheduleHTMLTreeChanged();
      }
    }
    if (selectionBoxFrame) {
      cancelAnimationFrame(selectionBoxFrame);
      selectionBoxFrame = 0;
    }
    updateSelectionBox();
    postSelectionChanged({ immediate: true, payload: finalSelectionPayload });
  }

  function directFinalGestureSelectionPayload(gesture) {
    if (gesture?.mode !== "html" || !gesture.selectionPayloadBase || !gesture.lastRect) return null;
    const element = {
      ...gesture.selectionPayloadBase,
      x: gesture.lastRect.x,
      y: gesture.lastRect.y,
      w: gesture.lastRect.w,
      h: gesture.lastRect.h
    };
    const nodes = (gesture.nodes || []).filter((node) => node?.isConnected);
    if (gesture.node?.isConnected && nodes.length <= 1) {
      cacheDirectSelectionPayload(gesture.node, element);
    }
    return {
      element,
      slideIndex: currentSlideIndex,
      path: element.htmlPath || null
    };
  }

  function rectOf(element) {
    return {
      x: Number(element.x),
      y: Number(element.y),
      w: Number(element.w),
      h: Number(element.h),
      rotation: Number(element.rotation || 0)
    };
  }

  function deckGroupHasLocked(groupId = selectedDeckGroupId) {
    return deckGroupElements(groupId).some((element) => element.locked);
  }

  function moveDeckGroupBy(groupId, dx, dy, options = {}) {
    const elements = deckGroupElements(groupId);
    if (!elements.length || deckGroupHasLocked(groupId)) return false;

    if (options.history !== false) pushHistory({ label: "移动对象", ...(options.historyOptions || {}) });
    for (const element of elements) {
      element.x = Math.round((Number(element.x) || 0) + dx);
      element.y = Math.round((Number(element.y) || 0) + dy);
      updateDeckElementNode(element);
    }
    updateSelectionBox();
    postSelectionChanged();
    if (options.postDeck !== false) postDeckChanged();
    return true;
  }

  function applyDeckGroupRect(groupId, nextBounds, options = {}) {
    const elements = deckGroupElements(groupId);
    if (!elements.length || deckGroupHasLocked(groupId)) return false;

    const startBounds = options.startBounds || deckGroupBounds(groupId);
    if (!startBounds) return false;

    const startRects = options.startRects || elements.map((element) => ({ id: element.id, rect: rectOf(element) }));
    const startRectMap = new Map(startRects.map((item) => [item.id, item.rect]));
    const scaleX = startBounds.w ? nextBounds.w / startBounds.w : 1;
    const scaleY = startBounds.h ? nextBounds.h / startBounds.h : 1;

    if (options.history !== false) pushHistory({ label: "调整大小", ...(options.historyOptions || {}) });
    for (const element of elements) {
      const startRect = startRectMap.get(element.id) || rectOf(element);
      element.x = Math.round(nextBounds.x + (startRect.x - startBounds.x) * scaleX);
      element.y = Math.round(nextBounds.y + (startRect.y - startBounds.y) * scaleY);
      element.w = Math.max(1, Math.round(startRect.w * scaleX));
      element.h = Math.max(1, Math.round(startRect.h * scaleY));
      updateDeckElementNode(element);
    }

    if (options.render) render();
    else updateSelectionBox();
    postSelectionChanged();
    if (!options.render && options.postDeck !== false) postDeckChanged();
    return true;
  }

  function deckGroupAnchorElement(groupId = selectedDeckGroupId) {
    const elements = deckGroupElements(groupId);
    return elements.find((element) => element.id === selectedId) || elements[0] || null;
  }

  function finishDeckGroupInternalEdit(elements, options = {}) {
    if (options.render) {
      render();
    } else {
      for (const element of elements) updateDeckElementNode(element);
      updateSelectionBox();
    }
    postSelectionChanged();
    if (!options.render && options.postDeck !== false) postDeckChanged();
  }

  function matchDeckGroupInternalSize(mode) {
    if (!isDeckGroupSelection()) return false;
    const groupId = selectedDeckGroupId;
    const elements = deckGroupElements(groupId).filter((element) => !element.locked);
    if (elements.length < 2 || deckGroupHasLocked(groupId)) return false;

    const anchor = deckGroupAnchorElement(groupId);
    if (!anchor) return false;

    pushHistory({ label: "统一尺寸" });
    for (const element of elements) {
      if (mode === "width") element.w = Math.max(1, Math.round(anchor.w));
      if (mode === "height") element.h = Math.max(1, Math.round(anchor.h));
    }
    finishDeckGroupInternalEdit(elements);
    return true;
  }

  function distributeDeckGroupInternal(axis) {
    if (!isDeckGroupSelection()) return false;
    const groupId = selectedDeckGroupId;
    const elements = deckGroupElements(groupId);
    if (elements.length < 3 || deckGroupHasLocked(groupId)) return false;

    const horizontal = axis === "horizontal";
    const sorted = [...elements].sort((left, right) => {
      const leftPrimary = horizontal ? left.x : left.y;
      const rightPrimary = horizontal ? right.x : right.y;
      if (leftPrimary === rightPrimary) return (left.z || 0) - (right.z || 0);
      return leftPrimary - rightPrimary;
    });
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const start = horizontal ? first.x : first.y;
    const end = horizontal ? last.x + last.w : last.y + last.h;
    const totalSize = sorted.reduce((sum, element) => sum + (horizontal ? element.w : element.h), 0);
    const gap = (end - start - totalSize) / (sorted.length - 1);

    pushHistory({ label: "分布对象" });
    let cursor = start;
    for (const element of sorted) {
      if (horizontal) element.x = Math.round(cursor);
      else element.y = Math.round(cursor);
      cursor += (horizontal ? element.w : element.h) + gap;
    }
    finishDeckGroupInternalEdit(sorted);
    return true;
  }

  function snapRect(inputRect, activeId) {
    const rect = { ...inputRect };
    const guides = [];
    const canvas = deck.canvas;
    const activeIds = new Set(Array.isArray(activeId) ? activeId : activeId ? [activeId] : []);

    const xCandidates = [
      { value: 0, label: "页面左边" },
      { value: canvas.width / 2, label: "页面中线" },
      { value: canvas.width, label: "页面右边" }
    ];
    const yCandidates = [
      { value: 0, label: "页面顶部" },
      { value: canvas.height / 2, label: "页面中线" },
      { value: canvas.height, label: "页面底部" }
    ];

    for (const element of currentSlide().elements) {
      if (activeIds.has(element.id)) continue;
      xCandidates.push({ value: element.x, label: "对象左边" });
      xCandidates.push({ value: element.x + element.w / 2, label: "对象中线" });
      xCandidates.push({ value: element.x + element.w, label: "对象右边" });
      yCandidates.push({ value: element.y, label: "对象顶部" });
      yCandidates.push({ value: element.y + element.h / 2, label: "对象中线" });
      yCandidates.push({ value: element.y + element.h, label: "对象底部" });
    }

    const xEdges = [
      { value: () => rect.x, apply: (value) => { rect.x = value; } },
      { value: () => rect.x + rect.w / 2, apply: (value) => { rect.x = value - rect.w / 2; } },
      { value: () => rect.x + rect.w, apply: (value) => { rect.x = value - rect.w; } }
    ];
    const yEdges = [
      { value: () => rect.y, apply: (value) => { rect.y = value; } },
      { value: () => rect.y + rect.h / 2, apply: (value) => { rect.y = value - rect.h / 2; } },
      { value: () => rect.y + rect.h, apply: (value) => { rect.y = value - rect.h; } }
    ];

    const xSnap = bestSnap(xEdges, xCandidates);
    if (xSnap) {
      xSnap.edge.apply(xSnap.candidate.value);
      guides.push({ axis: "x", value: xSnap.candidate.value, label: xSnap.candidate.label });
    }

    const ySnap = bestSnap(yEdges, yCandidates);
    if (ySnap) {
      ySnap.edge.apply(ySnap.candidate.value);
      guides.push({ axis: "y", value: ySnap.candidate.value, label: ySnap.candidate.label });
    }

    rect.x = Math.round(rect.x);
    rect.y = Math.round(rect.y);
    rect.w = Math.round(rect.w);
    rect.h = Math.round(rect.h);

    return { rect, guides };
  }

  function showGuides(guides) {
    guideLayer.innerHTML = "";

    for (const guide of guides) {
      const node = document.createElement("div");
      node.className = `guide ${guide.axis}`;
      if (guide.axis === "x") node.style.left = `${guide.value}px`;
      if (guide.axis === "y") node.style.top = `${guide.value}px`;
      guideLayer.appendChild(node);

      if (guide.label) {
        const label = document.createElement("div");
        label.className = `guide-label ${guide.axis}`;
        label.textContent = guide.label;
        if (guide.axis === "x") {
          label.style.left = `${Math.round(guide.value) + 6}px`;
          label.style.top = "8px";
        } else {
          label.style.left = "8px";
          label.style.top = `${Math.round(guide.value) + 6}px`;
        }
        guideLayer.appendChild(label);
      }
    }
  }

  function hideGuides() {
    guideLayer.innerHTML = "";
  }

  function updatePageBoundaryOverlay() {
    if (!pageBoundaryLayer) return;
    pageBoundaryLayer.innerHTML = "";

    const frames = pageFramesForCurrentMode().slice(0, 80);
    for (const frame of frames) {
      const rect = frame.rect;
      if (!rect || rect.w < 24 || rect.h < 24) continue;

      const boundary = document.createElement("div");
      boundary.className = "page-boundary";
      boundary.style.left = `${Math.round(rect.x)}px`;
      boundary.style.top = `${Math.round(rect.y)}px`;
      boundary.style.width = `${Math.round(rect.w)}px`;
      boundary.style.height = `${Math.round(rect.h)}px`;
      boundary.dataset.pageIndex = String(frame.index + 1);

      const label = document.createElement("div");
      label.className = "page-boundary-label";
      label.textContent = boundaryLabelForFrame(frame, rect);
      boundary.appendChild(label);

      addBoundaryCenterLine(boundary, "x", rect.w / 2);
      addBoundaryCenterLine(boundary, "y", rect.h / 2);
      addBoundaryTicks(boundary, rect);
      pageBoundaryLayer.appendChild(boundary);
    }
  }

  function addBoundaryCenterLine(boundary, axis, value) {
    const line = document.createElement("div");
    line.className = `page-boundary-center ${axis}`;
    if (axis === "x") line.style.left = `${Math.round(value)}px`;
    if (axis === "y") line.style.top = `${Math.round(value)}px`;
    boundary.appendChild(line);
  }

  function boundaryLabelForFrame(frame, rect) {
    const width = Math.round(rect.w);
    const height = Math.round(rect.h);
    if (editorMode === "html") {
      return `${frame.label === "页面" ? "内容边界" : frame.label} · ${width}×${height}`;
    }
    return `画布 · ${width}×${height}`;
  }

  function addBoundaryTicks(boundary, rect) {
    const step = rect.w > 1400 || rect.h > 1400 ? 200 : 100;
    const maxTicks = 36;
    for (let x = step, count = 0; x < rect.w && count < maxTicks; x += step, count += 1) {
      const tick = document.createElement("div");
      tick.className = "page-boundary-tick x";
      tick.style.left = `${Math.round(x)}px`;
      boundary.appendChild(tick);
    }
    for (let y = step, count = 0; y < rect.h && count < maxTicks; y += step, count += 1) {
      const tick = document.createElement("div");
      tick.className = "page-boundary-tick y";
      tick.style.top = `${Math.round(y)}px`;
      boundary.appendChild(tick);
    }
  }

  function pageFramesForCurrentMode() {
    if (editorMode === "html") return directPageFrames();
    const canvas = deck.canvas;
    return [{
      index: currentSlideIndex,
      label: `Slide ${currentSlideIndex + 1}`,
      rect: { x: 0, y: 0, w: canvas.width, h: canvas.height }
    }];
  }

  function renderWithoutBridge() {
    suppressHistory = true;
    const previousSelected = selectedId;
    const previousGroup = selectedDeckGroupId;
    fitStage();
    surface.style.background = deck.canvas.background || "#ffffff";
    layer.innerHTML = "";
    const elements = [...currentSlide().elements].sort((a, b) => a.z - b.z);
    for (const element of elements) layer.appendChild(createElementNode(element));
    selectedId = previousSelected;
    selectedDeckGroupId = previousGroup;
    updateSelectionBox();
    updatePageBoundaryOverlay();
    suppressHistory = false;
  }

  function updateDeckElementNode(element) {
    const node = layer.querySelector(`[data-id="${cssEscape(element.id)}"]`);
    if (!node) {
      renderWithoutBridge();
      return;
    }
    applyElementStyle(node, element);
  }

  function beginTextEdit(id, content) {
    const element = currentSlide().elements.find((item) => item.id === id);
    if (!element || element.locked) return;

    selectElement(id);
    pushHistory({ label: "修改文字" });
    content.contentEditable = "true";
    content.focus();
    document.execCommand("selectAll", false, null);

    const finish = () => {
      content.contentEditable = "false";
      element.text = content.textContent || "";
      postDeckChanged();
      postSelectionChanged({ immediate: true });
      content.removeEventListener("blur", finish);
    };

    content.addEventListener("blur", finish);
  }

  function updateElement(nextElement) {
    if (editorMode === "html") {
      updateDirectElement(nextElement);
      return;
    }

    if (nextElement?.type === "deck-group") {
      const groupId = nextElement.groupId || selectedDeckGroupId;
      if (!groupId) return;
      const bounds = deckGroupBounds(groupId);
      if (!bounds) return;
      const nextBounds = {
        ...bounds,
        x: Number.isFinite(Number(nextElement.x)) ? Number(nextElement.x) : bounds.x,
        y: Number.isFinite(Number(nextElement.y)) ? Number(nextElement.y) : bounds.y,
        w: Math.max(1, Number.isFinite(Number(nextElement.w)) ? Number(nextElement.w) : bounds.w),
        h: Math.max(1, Number.isFinite(Number(nextElement.h)) ? Number(nextElement.h) : bounds.h),
        rotation: 0
      };
      applyDeckGroupRect(groupId, nextBounds, { render: true });
      return;
    }

    const elements = currentSlide().elements;
    const index = elements.findIndex((element) => element.id === nextElement.id);
    if (index < 0) return;

    pushHistory({ label: "调整对象" });
    elements[index] = { ...elements[index], ...nextElement };
    selectedId = nextElement.id;
    clearDeckGroupSelection();
    render();
    postSelectionChanged({ immediate: true });
  }

  function command(name) {
    switch (name) {
      case "undo":
        return undo();
      case "redo":
        return redo();
      case "delete":
        deleteSelected();
        return;
      case "duplicate":
        duplicateSelected();
        return;
      case "bringToFront":
        arrangeSelected("front");
        return;
      case "sendToBack":
        arrangeSelected("back");
        return;
      case "bringForward":
        arrangeSelected("forward");
        return;
      case "sendBackward":
        arrangeSelected("backward");
        return;
      case "toggleLock":
        toggleLock();
        return;
      case "selectModuleGroup":
        selectCurrentGroup();
        return;
      case "alignLeft":
        alignSelected("left");
        return;
      case "alignCenter":
        alignSelected("center");
        return;
      case "alignRight":
        alignSelected("right");
        return;
      case "alignTop":
        alignSelected("top");
        return;
      case "alignMiddle":
        alignSelected("middle");
        return;
      case "alignBottom":
        alignSelected("bottom");
        return;
      case "matchWidth":
        matchSelectedSize("width");
        return;
      case "matchHeight":
        matchSelectedSize("height");
        return;
      case "distributeHorizontal":
        distributeSelected("horizontal");
        return;
      case "distributeVertical":
        distributeSelected("vertical");
        return;
      case "fitWidth":
        fitSelected("width");
        return;
      case "fitHeight":
        fitSelected("height");
        return;
      case "fitPage":
        fitSelected("page");
        return;
      case "snapToGrid":
        snapSelectedToGrid();
        return;
      case "nudgeLeft":
        nudgeSelected(-1, 0);
        return;
      case "nudgeRight":
        nudgeSelected(1, 0);
        return;
      case "nudgeUp":
        nudgeSelected(0, -1);
        return;
      case "nudgeDown":
        nudgeSelected(0, 1);
        return;
      case "nudgeLeftBig":
        nudgeSelected(-10, 0);
        return;
      case "nudgeRightBig":
        nudgeSelected(10, 0);
        return;
      case "nudgeUpBig":
        nudgeSelected(0, -10);
        return;
      case "nudgeDownBig":
        nudgeSelected(0, 10);
        return;
      case "selectParent":
        selectDirectRelative("parent");
        return;
      case "selectFirstChild":
        selectDirectRelative("child");
        return;
      case "selectPreviousSibling":
        selectDirectRelative("previous");
        return;
      case "selectNextSibling":
        selectDirectRelative("next");
        return;
      case "selectVisibleChildren":
        selectDirectVisibleChildren();
        return;
      case "selectSameClass":
        selectDirectSameClass();
        return;
      case "selectTable":
        selectDirectTable();
        return;
      case "editText":
        if (editorMode === "html" && directSelectedNode) beginDirectTextEdit(directSelectedNode);
        return;
      case "clearSelection":
        clearSelection();
        return;
      case "insertDiv":
        insertHTMLElement("div");
        return;
      case "insertParagraph":
        insertHTMLElement("p");
        return;
      case "insertImage":
        insertHTMLElement("img");
        return;
      case "insertLink":
        insertHTMLElement("a");
        return;
      case "insertTable":
        insertHTMLElement("table");
        return;
      case "setLayoutFree":
        setDirectLayoutMode("free");
        return;
      case "setLayoutTransform":
        setDirectLayoutMode("transform");
        return;
      case "tableAddRowAfter":
        tableAddRowAfter();
        return;
      case "tableDeleteRow":
        tableDeleteRow();
        return;
      case "tableAddColumnAfter":
        tableAddColumnAfter();
        return;
      case "tableDeleteColumn":
        tableDeleteColumn();
        return;
      case "cellAlignLeft":
        styleSelectedTableCell({ textAlign: "left" });
        return;
      case "cellAlignCenter":
        styleSelectedTableCell({ textAlign: "center" });
        return;
      case "cellAlignRight":
        styleSelectedTableCell({ textAlign: "right" });
        return;
      case "cellStyleHeader":
        styleSelectedTableCell({
          fill: "rgb(243, 244, 246)",
          color: "rgb(17, 24, 39)",
          fontWeight: 700,
          stroke: "rgb(209, 213, 219)",
          strokeWidth: 1
        });
        return;
      case "cellStyleSoft":
        styleSelectedTableCell({
          fill: "rgb(239, 246, 255)",
          color: "rgb(30, 64, 175)",
          stroke: "rgb(147, 197, 253)",
          strokeWidth: 1
        });
        return;
      default:
        return;
    }
  }

  function insertHTMLElement(kind) {
    if (editorMode !== "html") return null;
    const doc = directFrame?.contentDocument;
    if (!doc?.body) return null;

    const node = createInsertedHTMLElement(doc, kind);
    if (!node) return null;

    const selected = directSelectedNode?.isConnected ? directSelectedNode : null;
    const selectedTag = selected?.tagName?.toLowerCase?.() || "";
    const insertInside = selected && ["td", "th", "caption"].includes(selectedTag);
    const parent = insertInside
      ? selected
      : (selected && selected !== doc.body && selected.parentElement ? selected.parentElement : doc.body);

    pushHistory({ label: "插入 HTML 元素" });
    withSuppressedDirectMutationRefresh(() => {
      prepareDirectSubtree(node);
      if (insertInside || !selected || selected === doc.body || selected.parentElement !== parent) {
        parent.appendChild(node);
      } else {
        parent.insertBefore(node, selected.nextSibling);
      }
    });

    selectDirectNode(node);
    scheduleDirectLayoutRefresh();
    scheduleHTMLTreeChanged();
    scheduleHTMLDiagnosticsChanged();
    postSelectionChanged({ immediate: true });
    revealDirectNode(node, { immediate: true });
    return selectedElement();
  }

  function createInsertedHTMLElement(doc, kind) {
    switch (String(kind || "").toLowerCase()) {
      case "div": {
        const node = doc.createElement("div");
        node.textContent = "新建模块";
        node.setAttribute("style", "padding:16px;min-height:56px;border:1px dashed #0a84ff;background:rgba(10,132,255,.08);color:#111827;");
        return node;
      }
      case "p":
      case "paragraph": {
        const node = doc.createElement("p");
        node.textContent = "新段落文字";
        node.setAttribute("style", "margin:12px 0;color:#111827;line-height:1.55;");
        return node;
      }
      case "a":
      case "link": {
        const node = doc.createElement("a");
        node.href = "#";
        node.textContent = "新链接";
        node.setAttribute("style", "color:#0a84ff;text-decoration:underline;");
        return node;
      }
      case "img":
      case "image": {
        const node = doc.createElement("img");
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" rx="14" fill="#f3f6fb"/><path d="M54 126l58-54 44 36 34-30 76 68H54z" fill="#c7d2fe"/><circle cx="228" cy="58" r="18" fill="#93c5fd"/><text x="160" y="154" text-anchor="middle" font-family="Arial,sans-serif" font-size="15" font-weight="700" fill="#475569">Replace image</text></svg>`;
        node.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        node.alt = "新图片";
        node.setAttribute("style", "display:block;width:320px;max-width:100%;height:auto;");
        return node;
      }
      case "table": {
        const table = doc.createElement("table");
        table.setAttribute("style", "border-collapse:collapse;width:100%;max-width:520px;margin:12px 0;color:#111827;");
        table.innerHTML = `<tbody><tr><td style="border:1px solid #d9e1e8;padding:10px;">单元格</td><td style="border:1px solid #d9e1e8;padding:10px;">单元格</td></tr><tr><td style="border:1px solid #d9e1e8;padding:10px;">单元格</td><td style="border:1px solid #d9e1e8;padding:10px;">单元格</td></tr></tbody>`;
        return table;
      }
      default:
        return null;
    }
  }

  function deleteSelected() {
    if (editorMode === "html") {
      deleteDirectSelected();
      return;
    }

    if (isDeckGroupSelection()) {
      const groupId = selectedDeckGroupId;
      const ids = new Set(deckGroupElements(groupId).map((element) => element.id));
      if (!ids.size) return;
      pushHistory({ label: "删除对象" });
      currentSlide().elements = currentSlide().elements.filter((element) => !ids.has(element.id));
      clearSelection();
      render();
      return;
    }

    if (!selectedId) return;
    pushHistory({ label: "删除对象" });
    currentSlide().elements = currentSlide().elements.filter((element) => element.id !== selectedId);
    clearSelection();
    render();
  }

  function duplicateSelected() {
    if (editorMode === "html") {
      duplicateDirectSelected();
      return;
    }

    if (isDeckGroupSelection()) {
      const groupId = selectedDeckGroupId;
      const elements = deckGroupElements(groupId);
      if (!elements.length) return;

      pushHistory({ label: "复制对象" });
      const nextGroupId = uniqueDeckGroupId(`${groupId}-copy`);
      const nextZ = Math.max(...currentSlide().elements.map((item) => item.z), 0) + 1;
      const copies = elements.map((element, index) => {
        const copy = clone(element);
        copy.id = uniqueDeckElementId(`${element.id}-copy`);
        copy.groupId = nextGroupId;
        copy.x = Math.round(copy.x + 18);
        copy.y = Math.round(copy.y + 18);
        copy.z = nextZ + index;
        return copy;
      });
      currentSlide().elements.push(...copies);
      selectedDeckGroupId = nextGroupId;
      selectedId = copies[0]?.id || null;
      render();
      postSelectionChanged({ immediate: true });
      return;
    }

    const element = selectedElement();
    if (!element) return;

    pushHistory({ label: "复制对象" });
    const copy = clone(element);
    copy.id = uniqueDeckElementId(`${element.id}-copy`);
    copy.x = Math.round(copy.x + 18);
    copy.y = Math.round(copy.y + 18);
    copy.z = Math.max(...currentSlide().elements.map((item) => item.z), 0) + 1;
    currentSlide().elements.push(copy);
    selectedId = copy.id;
    clearDeckGroupSelection();
    render();
    postSelectionChanged({ immediate: true });
  }

  function uniqueDeckElementId(base) {
    const ids = new Set(currentSlide().elements.map((element) => element.id));
    let id = base;
    let index = 2;
    while (ids.has(id)) {
      id = `${base}-${index}`;
      index += 1;
    }
    return id;
  }

  function uniqueDeckGroupId(base) {
    const ids = new Set(currentSlide().elements.map((element) => element.groupId).filter(Boolean));
    let id = base;
    let index = 2;
    while (ids.has(id)) {
      id = `${base}-${index}`;
      index += 1;
    }
    return id;
  }

  function arrangeSelected(mode) {
    if (editorMode === "html") {
      arrangeDirectSelected(mode);
      return;
    }

    if (isDeckGroupSelection()) {
      const elements = deckGroupElements(selectedDeckGroupId);
      if (!elements.length) return;
      pushHistory({ label: "调整层级" });
      const allElements = currentSlide().elements;
      const zValues = allElements.map((item) => item.z);
      const minZ = Math.min(...zValues);
      const maxZ = Math.max(...zValues);
      const sorted = [...elements].sort((a, b) => a.z - b.z);

      if (mode === "front") sorted.forEach((element, index) => { element.z = maxZ + 1 + index; });
      if (mode === "back") sorted.forEach((element, index) => { element.z = minZ - sorted.length + index; });
      if (mode === "forward") sorted.forEach((element) => { element.z += 1; });
      if (mode === "backward") sorted.forEach((element) => { element.z -= 1; });

      normalizeZ();
      render();
      postSelectionChanged();
      return;
    }

    const element = selectedElement();
    if (!element) return;

    pushHistory({ label: "调整层级" });
    const elements = currentSlide().elements;
    const zValues = elements.map((item) => item.z);
    const minZ = Math.min(...zValues);
    const maxZ = Math.max(...zValues);

    if (mode === "front") element.z = maxZ + 1;
    if (mode === "back") element.z = minZ - 1;
    if (mode === "forward") element.z += 1;
    if (mode === "backward") element.z -= 1;

    normalizeZ();
    render();
    postSelectionChanged();
  }

  function normalizeZ() {
    const sorted = [...currentSlide().elements].sort((a, b) => a.z - b.z);
    sorted.forEach((element, index) => {
      element.z = index + 1;
    });
  }

  function toggleLock() {
    if (isDeckGroupSelection()) {
      const elements = deckGroupElements(selectedDeckGroupId);
      if (!elements.length) return;
      const nextLocked = !elements.every((element) => element.locked);
      pushHistory({ label: "锁定对象" });
      for (const element of elements) element.locked = nextLocked;
      render();
      postSelectionChanged();
      return;
    }

    const element = selectedElement();
    if (!element) return;

    pushHistory({ label: "锁定对象" });
    element.locked = !element.locked;
    render();
    postSelectionChanged();
  }

  function alignSelected(edge) {
    if (editorMode === "html") {
      alignDirectSelected(edge);
      return;
    }

    if (isDeckGroupSelection()) {
      const groupId = selectedDeckGroupId;
      const bounds = deckGroupBounds(groupId);
      if (!bounds || deckGroupHasLocked(groupId)) return;
      const canvas = deck.canvas;
      let dx = 0;
      let dy = 0;
      if (edge === "left") dx = -bounds.x;
      if (edge === "center") dx = Math.round((canvas.width - bounds.w) / 2) - bounds.x;
      if (edge === "right") dx = Math.round(canvas.width - bounds.w) - bounds.x;
      if (edge === "top") dy = -bounds.y;
      if (edge === "middle") dy = Math.round((canvas.height - bounds.h) / 2) - bounds.y;
      if (edge === "bottom") dy = Math.round(canvas.height - bounds.h) - bounds.y;
      moveDeckGroupBy(groupId, dx, dy);
      return;
    }

    const element = selectedElement();
    if (!element || element.locked) return;

    pushHistory({ label: "对齐对象" });
    const canvas = deck.canvas;
    if (edge === "left") element.x = 0;
    if (edge === "center") element.x = Math.round((canvas.width - element.w) / 2);
    if (edge === "right") element.x = Math.round(canvas.width - element.w);
    if (edge === "top") element.y = 0;
    if (edge === "middle") element.y = Math.round((canvas.height - element.h) / 2);
    if (edge === "bottom") element.y = Math.round(canvas.height - element.h);
    render();
    postSelectionChanged();
  }

  function fitSelected(mode) {
    if (editorMode === "html") {
      fitDirectSelected(mode);
      return;
    }

    if (isDeckGroupSelection()) {
      const groupId = selectedDeckGroupId;
      const bounds = deckGroupBounds(groupId);
      if (!bounds || deckGroupHasLocked(groupId)) return;
      const canvas = deck.canvas;
      const nextBounds = { ...bounds };
      if (mode === "width" || mode === "page") {
        nextBounds.x = 0;
        nextBounds.w = canvas.width;
      }
      if (mode === "height" || mode === "page") {
        nextBounds.y = 0;
        nextBounds.h = canvas.height;
      }
      applyDeckGroupRect(groupId, nextBounds, { render: true });
      return;
    }

    const element = selectedElement();
    if (!element || element.locked) return;

    pushHistory({ label: "适配尺寸" });
    const canvas = deck.canvas;
    if (mode === "width" || mode === "page") {
      element.x = 0;
      element.w = canvas.width;
    }
    if (mode === "height" || mode === "page") {
      element.y = 0;
      element.h = canvas.height;
    }
    render();
    postSelectionChanged();
  }

  function matchSelectedSize(mode) {
    if (editorMode === "html") {
      matchDirectSelectedSize(mode);
      return;
    }

    matchDeckGroupInternalSize(mode);
  }

  function distributeSelected(axis) {
    if (editorMode === "html") {
      distributeDirectSelected(axis);
      return;
    }

    distributeDeckGroupInternal(axis);
  }

  function snapSelectedToGrid(grid = 8) {
    if (editorMode === "html") {
      snapDirectSelectedToGrid(grid);
      return;
    }

    if (isDeckGroupSelection()) {
      const groupId = selectedDeckGroupId;
      const bounds = deckGroupBounds(groupId);
      if (!bounds || deckGroupHasLocked(groupId)) return;
      moveDeckGroupBy(groupId, snapNumber(bounds.x, grid) - bounds.x, snapNumber(bounds.y, grid) - bounds.y);
      return;
    }

    const element = selectedElement();
    if (!element || element.locked) return;
    pushHistory({ label: "吸附网格" });
    element.x = snapNumber(element.x, grid);
    element.y = snapNumber(element.y, grid);
    element.w = Math.max(MIN_SIZE, snapNumber(element.w, grid));
    element.h = Math.max(MIN_SIZE, snapNumber(element.h, grid));
    render();
    postSelectionChanged();
  }

  function nudgeSelected(dx, dy) {
    if (editorMode === "html") {
      const nodes = directSelectionNodes();
      if (!nodes.length) return;
      pushHistory({ label: "移动对象" });
      for (const node of nodes) {
        const rect = directNodeRect(node);
        rect.x += dx;
        rect.y += dy;
        applyDirectRect(node, rect);
      }
      updateSelectionBox();
      postSelectionChanged();
      return;
    }

    if (isDeckGroupSelection()) {
      moveDeckGroupBy(selectedDeckGroupId, dx, dy);
      return;
    }

    const element = selectedElement();
    if (!element || element.locked) return;
    pushHistory({ label: "移动对象" });
    element.x = Math.round(element.x + dx);
    element.y = Math.round(element.y + dy);
    render();
    postSelectionChanged();
  }

  function directSelectedElement() {
    if (activeGesture?.mode === "html" && activeGesture.selectionPayloadBase && activeGesture.lastRect) {
      return {
        ...activeGesture.selectionPayloadBase,
        x: activeGesture.lastRect.x,
        y: activeGesture.lastRect.y,
        w: activeGesture.lastRect.w,
        h: activeGesture.lastRect.h
      };
    }

    const nodes = directSelectionNodes();
    if (nodes.length > 1) {
      const rect = directNodesBounds(nodes);
      return directSelectionPayloadBase(nodes, rect);
    }

    if (!directSelectedNode || !directSelectedNode.isConnected) return null;

    const cached = cachedDirectSelectionPayload(directSelectedNode);
    if (cached) return cached;

    const rect = directNodeRect(directSelectedNode);
    return cacheDirectSelectionPayload(directSelectedNode, directElementPayloadForNode(directSelectedNode, rect));
  }

  function directSelectionPayloadBase(nodes, rect) {
    const frame = directElementFramePayload(nodes[0]);
    if (nodes.length > 1) {
      return {
        id: "chiselo-selection-group",
        type: "html-group",
        tagName: "group",
        htmlPath: `已选中 ${nodes.length} 个对象`,
        semanticRole: "selection-group",
        semanticLabel: "多选对象",
        editSafetyLevel: "caution",
        editSafetyTitle: "多选对象",
        editSafetyDetail: "整组移动、对齐和分布前，请确认所有对象都属于同一视觉模块；跨容器对象可能受父级布局或裁剪影响。",
        editSafetyOperations: ["整组移动", "整组对齐", "分布间距", "拆开复核"],
        editSafetyTargetId: null,
        editSafetyContainerId: null,
        layoutMode: directLayoutMode,
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        frame,
        rotation: 0,
        z: 0,
        text: `已选中 ${nodes.length} 个对象`,
        style: null
      };
    }

    const node = nodes[0];
    if (!node || !node.isConnected) return null;
    return directElementPayloadForNode(node, rect || directNodeRect(node));
  }

  function directElementPayloadForNode(node, rect) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    const semantic = directSemanticForNode(node);
    const frame = directElementFramePayload(node);
    const image = selectedImageNodeFor(node);
    const imageReference = !image && isImageReferenceNode(node);
    const imageReferenceSource = imageReference ? directImageReferenceSource(node) : "";
    const link = directLinkNodeForAttributes(node);
    const editSafety = directEditSafetyForNode(node, { imageReference });
    const payloadStyle = {
      fontFamily: style.fontFamily || "-apple-system, BlinkMacSystemFont, sans-serif",
      fontSize: parseFloat(style.fontSize) || 16,
      fontWeight: fontWeightNumber(style.fontWeight),
      lineHeight: style.lineHeight === "normal" ? 1.2 : Math.max(0.8, (parseFloat(style.lineHeight) || 19.2) / (parseFloat(style.fontSize) || 16)),
      color: style.color || "#111827",
      fill: isTransparent(style.backgroundColor) ? "transparent" : style.backgroundColor,
      stroke: firstBorderColor(style),
      strokeWidth: firstBorderWidth(style),
      radius: parseFloat(style.borderTopLeftRadius) || 0,
      textAlign: textAlignValue(style.textAlign)
    };
    const shadow = shadowValue(style.boxShadow);
    if (shadow !== "none") payloadStyle.shadow = shadow;
    if (image) {
      const imageStyle = image.ownerDocument.defaultView.getComputedStyle(image);
      payloadStyle.objectFit = objectFitValue(imageStyle.objectFit, "fill");
    }
    // Box model
    payloadStyle.paddingTop = parseFloat(style.paddingTop) || 0;
    payloadStyle.paddingRight = parseFloat(style.paddingRight) || 0;
    payloadStyle.paddingBottom = parseFloat(style.paddingBottom) || 0;
    payloadStyle.paddingLeft = parseFloat(style.paddingLeft) || 0;
    payloadStyle.marginTop = parseFloat(style.marginTop) || 0;
    payloadStyle.marginRight = parseFloat(style.marginRight) || 0;
    payloadStyle.marginBottom = parseFloat(style.marginBottom) || 0;
    payloadStyle.marginLeft = parseFloat(style.marginLeft) || 0;
    // Layout
    payloadStyle.display = style.display || "block";
    if (style.display.includes("flex") || style.display.includes("grid")) {
      payloadStyle.flexDirection = style.flexDirection || "row";
      payloadStyle.justifyContent = style.justifyContent || "normal";
      payloadStyle.alignItems = style.alignItems || "normal";
      payloadStyle.gap = parseFloat(style.gap) || 0;
      payloadStyle.flexWrap = style.flexWrap || "nowrap";
    }
    // Position & misc
    payloadStyle.position = style.position || "static";
    payloadStyle.overflow = style.overflow || "visible";
    payloadStyle.opacity = Math.round((parseFloat(style.opacity) || 1) * 100) / 100;
    const ls = parseFloat(style.letterSpacing);
    if (ls && Number.isFinite(ls)) payloadStyle.letterSpacing = Math.round(ls * 100) / 100;
    if (style.textDecoration && style.textDecoration !== "none") payloadStyle.textDecoration = style.textDecoration;
    if (style.textTransform && style.textTransform !== "none") payloadStyle.textTransform = style.textTransform;
    if (style.whiteSpace && style.whiteSpace !== "normal") payloadStyle.whiteSpace = style.whiteSpace;
    Object.assign(payloadStyle, directStyleWritebackPreview(node));
    const sourceSnippet = directSourceSnippetForNode(node);
    const sourceAncestorItems = directSourceAncestorItemsForNode(node);
    const sourceSiblingItems = directSourceSiblingItemsForNode(node);
    const sourceChildItems = directSourceChildItemsForNode(node);

    return {
      id: ensureDirectId(node),
      type: "html",
      tagName: node.tagName.toLowerCase(),
      htmlPath: directNodePath(node),
      className: node.getAttribute("class") || "",
      inlineStyle: node.getAttribute("style") || "",
      linkHref: link ? (link.getAttribute("href") || "") : null,
      linkTarget: link ? (link.getAttribute("target") || "") : null,
      semanticRole: semantic.role,
      semanticLabel: semantic.label,
      sourceKind: "html-source",
      sourceSnippet: sourceSnippet.text,
      sourceSnippetLineCount: sourceSnippet.lineCount,
      sourceAncestorItems,
      sourceSiblingItems,
      sourceChildItems,
      ...editSafety,
      editability: imageReference ? "reference" : directGeometryLockedNode(node) ? "table-structure" : directNeedsTransformableDisplay(node) ? "inline-flow" : null,
      captureNote: imageReference
        ? imageReferenceSource
          ? `这是 HTML 里的图片引用或占位（${imageReferenceSource}），不是可替换的 <img> 节点。需要替换图片时，请改源码或插入真实图片节点。`
          : "这是 HTML 里的图片图标或占位，不是可替换的 <img> 节点。需要替换图片时，请改源码或插入真实图片节点。"
        : directGeometryLockReason(node),
      layoutMode: directGeometryLockedNode(node) ? "table-cell" : directLayoutMode,
      imageSource: image ? directImageSourceForPayload(image) : null,
      imageAlt: image ? (image.getAttribute("alt") || "") : null,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      frame,
      rotation: rotationFromTransform(style.transform),
      z: parseFloat(style.zIndex) || 0,
      text: normalizedText(node),
      style: payloadStyle
    };
  }

  function directElementFramePayload(node) {
    if (!node || !node.isConnected) return null;
    const frameNode = directPageFrameNodeFor(node);
    const rect = frameNode ? directNodeRect(frameNode) : directCanvasRect();
    return {
      label: frameNode ? pageFrameLabel(frameNode, 0, 1) : "画布",
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h
    };
  }

  function directImageSourceForPayload(image) {
    if (!image) return "";
    const attrSource = image.getAttribute("src") || "";
    if (attrSource.startsWith("data:")) return attrSource;
    return image.currentSrc || attrSource;
  }

  function updateDirectSelectionBox() {
    const nodes = directSelectionNodes();
    if (!nodes.length) {
      selectionBox.hidden = true;
      selectionBox.innerHTML = "";
      delete selectionBox.dataset.directSignature;
      delete selectionBox.dataset.directGeometryState;
      return;
    }

    const isActiveTextSelection = activeDirectTextEditNode?.isConnected
      && nodes.length === 1
      && nodes[0] === activeDirectTextEditNode
      && directTextEditSelectionRect;
    const rect = isActiveTextSelection
      ? { ...directTextEditSelectionRect }
      : nodes.length > 1 ? directNodesBounds(nodes) : directNodeRect(nodes[0]);
    const geometryLocked = !directSelectionAllowsGeometry(nodes);
    const signature = nodes.map((node) => node.dataset.chiseloId || ensureDirectId(node)).join("|");
    const geometryState = geometryLocked ? "locked" : "free";
    const shouldRebuildChrome = selectionBox.dataset.directSignature !== signature
      || selectionBox.dataset.directGeometryState !== geometryState;
    selectionBox.hidden = false;
    selectionBox.classList.remove("is-locked");
    selectionBox.classList.toggle("is-group", nodes.length > 1);
    selectionBox.classList.toggle("is-geometry-locked", geometryLocked);
    const overlayRect = alignDirectSelectionBox(rect);
    selectionBox.style.transform = "none";

    if (!shouldRebuildChrome) {
      if (activeGesture?.mode === "html") return;
      collapseDirectQuickActions();
      const chip = selectionBox.querySelector(".quick-action-menu .quick-chip");
      if (chip) chip.textContent = directQuickLabel(nodes, rect);
      const bar = selectionBox.querySelector(".quick-action-bar");
      if (bar) requestAnimationFrame(() => placeDirectQuickActions(bar, overlayRect));
      return;
    }

    selectionBox.dataset.directSignature = signature;
    selectionBox.dataset.directGeometryState = geometryState;
    selectionBox.innerHTML = "";

    if (!geometryLocked) {
      for (const handle of handles) {
        const grip = document.createElement("div");
        grip.className = "resize-handle";
        grip.dataset.handle = handle;
        grip.addEventListener("pointerdown", (event) => beginResize(event, handle));
        selectionBox.appendChild(grip);
      }
    }

    appendDirectQuickActions(nodes, overlayRect);
  }

  async function openHTMLFromBase64(base64, baseHref = "", options = {}) {
    const html = decodeBase64(base64);
    return await loadDirectHTML(html, baseHref, options);
  }

  async function loadDirectHTML(html, baseHref = "", options = {}) {
    const loadRevision = ++directLoadRevision;
    cancelDirectFrameWrite?.();
    cancelDirectFrameWrite = null;
    if (typeof options.sessionID === "string" && options.sessionID) bridgeSessionID = options.sessionID;
    const normalized = normalizeDirectHTMLSource(html);
    cancelDirectDeferredWork();
    stopGestureListeners();
    activeGesture = null;
    editorMode = "html";
    directRuntimeMode = options.runtimeMode === "live" ? "live" : (options.runtimeMode === "safe" ? "safe" : directRuntimeMode);
    directIntegrityToken = typeof options.integrityToken === "string" && options.integrityToken.length > 0
      ? options.integrityToken
      : (options.preserveOriginalSource && directIntegrityToken ? directIntegrityToken : window.ChiseloRuntimeSafety.createToken());
    if (Object.prototype.hasOwnProperty.call(options, "previewWidth")) {
      directPreviewWidth = options.previewWidth !== null && options.previewWidth !== undefined && Number.isFinite(Number(options.previewWidth))
        ? clampNumber(Math.round(Number(options.previewWidth)), 320, 2560)
        : null;
    }
    if (!options.preserveOriginalSource) {
      directOriginalSource = typeof options.originalSourceBase64 === "string"
        ? decodeBase64(options.originalSourceBase64)
        : html;
    }
    directDocumentModified = options.documentModified === true;
    if (options.resetView !== false) {
      resetZoom();
      fitScale = 1;
      scale = 1;
    }
    directHadDoctype = normalized.hadDoctype;
    directBaseHref = baseHref || directBaseHref || "";
    const previousDirectCanvasSize = directCanvasSize;
    directCanvasSize = options.preserveCanvasSize ? previousDirectCanvasSize : null;
    lastHTMLTreeSignature = "";
    lastHTMLDiagnosticsSignature = "";
    directStylesheetWritebackCount = 0;
    directDirtyStylesheetKeys = new Set([...(options.dirtyStylesheetKeys || []), ...(
      (Array.isArray(options.dirtyStylesheetFileURLs) ? options.dirtyStylesheetFileURLs : [])
        .map((fileURL) => `link:${String(fileURL || "").trim()}`)
        .filter((key) => key !== "link:")
    )]);
    directMutationRefreshPending = false;
    directTreeRefreshPending = false;
    activeDirectTextEditNode = null;
    pendingDirectTextEditNode = null;
    if (!options.preserveDirty) clearDirty();
    if (!options.preserveBaseline) {
      directVisualBaseline = null;
    }
    resetHistoryCoalescing();
    if (!options.preserveHistory) {
      directSaveRevision = 0;
      historyPast = [];
      historyFuture = [];
      postHistoryChanged();
    }
    directSelectedNode = null;
    directSelectedNodes = [];
    selectedId = null;
    clearDeckGroupSelection();
    layer.innerHTML = "";
    hideGuides();

    if (directFrame) directFrame.remove();
    hoverBox.hidden = true;
    directFrame = document.createElement("iframe");
    directFrame.className = "html-frame";
    directFrame.setAttribute(
      "sandbox",
      directRuntimeMode === "live" ? "allow-scripts allow-same-origin allow-forms" : "allow-scripts allow-same-origin"
    );
    directFrame.dataset.runtimeMode = directRuntimeMode;
    surface.innerHTML = "";
    surface.appendChild(directFrame);

    const runtimeHTML = directRuntimeMode === "safe" ? window.ChiseloRuntimeSafety.prepareHTML(normalized.html, directIntegrityToken) : normalized.html;
    await writeDirectFrameHTML(directFrame, withBaseElement(runtimeHTML, directBaseHref), (cancellation) => {
      cancelDirectFrameWrite = cancellation;
    });
    if (loadRevision !== directLoadRevision) return false;
    window.ChiseloCSSWriteback.register(directFrame.contentDocument, directIntegrityToken);
    setupDirectDocument();
    renderDirectHTML({ preserveScale: options.resetView === false });
    scheduleHTMLTreeChanged({ includeDiagnostics: false, delay: 40 });
    scheduleHTMLDiagnosticsChanged({ delay: 80, idleTimeout: 1200 });
    postSelectionChanged();
    if (options.historySnapshotBase64) {
      try {
        const snapshot = JSON.parse(decodeBase64(options.historySnapshotBase64));
        restoreHistorySnapshot(snapshot);
      } catch {
        // Stale history must never prevent the document from loading.
      }
    }
    if (!options.preserveBaseline && !directVisualBaseline) {
      scheduleDirectVisualBaselineCapture();
    }
    return true;
  }

  function scheduleDirectVisualBaselineCapture(delay = 250) {
    if (directVisualBaselineTimer) clearTimeout(directVisualBaselineTimer);
    directVisualBaselineTimer = setTimeout(() => {
      directVisualBaselineTimer = null;
      const doc = directFrame?.contentDocument;
      if (editorMode !== "html" || !doc?.body) return;
      directVisualBaseline = captureDirectVisualSnapshot(doc);
    }, delay);
  }

  function captureDirectVisualSnapshot(doc) {
    const entries = new Map();
    for (const node of diagnosticLayoutNodes(doc)) {
      const key = directVisualSnapshotKey(node);
      if (!key || entries.has(key)) continue;
      entries.set(key, directVisualSnapshotEntry(node));
    }
    return {
      capturedAt: Date.now(),
      entries,
      stylesheetRules: captureDirectStylesheetSnapshot(doc)
    };
  }

  function captureDirectStylesheetSnapshot(doc) {
    const rules = new Map();
    const selectorCounts = new Map();
    for (const entry of localDirectStyleRules(doc)) {
      const selector = String(entry.selector || "").trim();
      if (!selector) continue;
      const selectorKey = `${entry.sheetInfo.key}::${selector}`;
      const occurrence = (selectorCounts.get(selectorKey) || 0) + 1;
      selectorCounts.set(selectorKey, occurrence);
      rules.set(`${selectorKey}#${occurrence}`, {
        selector,
        styleText: entry.rule.style?.cssText || ""
      });
    }
    return rules;
  }

  function directVisualSnapshotKey(node) {
    return directNodePath(node);
  }

  function directVisualSnapshotEntry(node) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    const rect = directNodeRect(node);
    const image = node.matches?.("img") ? node : null;
    const text = normalizedText(node);
    const childElementCount = node.children?.length || 0;
    return {
      elementId: optionalDirectId(node),
      label: diagnosticNodeLabel(node),
      tagName: node.tagName.toLowerCase(),
      parentKey: node.parentElement ? directVisualSnapshotKey(node.parentElement) : null,
      previousSiblingKey: directVisualSiblingKey(node.previousElementSibling),
      nextSiblingKey: directVisualSiblingKey(node.nextElementSibling),
      outerHTML: directVisualSnapshotHTML(node),
      childElementCount,
      text,
      imageSource: image ? (image.getAttribute("src") || image.currentSrc || "") : "",
      styleAttr: node.getAttribute("style") || "",
      localFrameLocked: node.dataset.chiseloLocalFrameLocked === "true",
      stylesheetRule: directVisualStylesheetRuleSnapshot(node),
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h)
      },
      style: {
        color: style.color || "",
        background: cssBackground(style),
        borderColor: firstBorderColor(style),
        borderWidth: Math.round(firstBorderWidth(style) * 10) / 10,
        radius: Math.round((parseFloat(style.borderTopLeftRadius) || 0) * 10) / 10,
        fontSize: Math.round((parseFloat(style.fontSize) || 0) * 10) / 10,
        fontWeight: `${fontWeightNumber(style.fontWeight)}`,
        textAlign: textAlignValue(style.textAlign),
        objectFit: image ? objectFitValue(style.objectFit, "fill") : "",
        opacity: Math.round((parseFloat(style.opacity) || 1) * 100) / 100,
        shadow: shadowValue(style.boxShadow)
      }
    };
  }

  function directVisualSiblingKey(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    return directVisualSnapshotKey(node);
  }

  function directVisualSnapshotHTML(node) {
    if (!node || node.matches?.("html,body")) return "";
    if (directElementDescendantCount(node, MAX_VISUAL_SNAPSHOT_DESCENDANTS + 1) > MAX_VISUAL_SNAPSHOT_DESCENDANTS) {
      return "";
    }
    const clone = node.cloneNode(true);
    for (const child of [clone, ...clone.querySelectorAll?.("*") || []]) {
      cleanDirectExportNode(child);
      stripChiseloAttributes(child);
    }
    const html = clone.outerHTML || "";
    return html.length <= MAX_VISUAL_SNAPSHOT_HTML_LENGTH ? html : "";
  }

  function directElementDescendantCount(node, limit = Infinity) {
    if (!node?.children) return 0;
    let count = 0;
    const stack = [...node.children];
    while (stack.length) {
      const current = stack.pop();
      count += 1;
      if (count >= limit) return count;
      if (current?.children?.length) {
        stack.push(...current.children);
      }
    }
    return count;
  }

  function directSourceSnippetForNode(node) {
    const descendantCount = directElementDescendantCount(node, MAX_SOURCE_SNIPPET_DESCENDANTS + 1);
    if (descendantCount > MAX_SOURCE_SNIPPET_DESCENDANTS) {
      return directLargeSourceSnippetForNode(node, descendantCount);
    }
    const html = directSourceSnapshotHTML(node);
    if (!html) return { text: "", lineCount: 0 };
    const formatted = formatHTMLSnippet(html);
    const lines = formatted.split("\n");
    const maxLines = 36;
    const visibleLines = lines.slice(0, maxLines);
    const truncated = lines.length > maxLines || formatted.length > 5000;
    let text = visibleLines.join("\n");
    if (text.length > 5000) {
      text = `${text.slice(0, 5000)}\n...`;
    } else if (truncated) {
      text = `${text}\n...`;
    }
    return { text, lineCount: lines.length };
  }

  function directSourceSnapshotHTML(node) {
    if (!node || node.matches?.("html,body")) return "";
    const clone = node.cloneNode(true);
    for (const child of [clone, ...clone.querySelectorAll?.("*") || []]) {
      cleanDirectExportNode(child);
      stripChiseloAttributes(child);
    }
    return clone.outerHTML || "";
  }

  function directLargeSourceSnippetForNode(node, descendantCount) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return { text: "", lineCount: 0 };
    const tag = node.tagName.toLowerCase();
    const open = directOpeningTagForSnippet(node);
    const close = `</${tag}>`;
    return {
      text: `${open}\n  ... ${descendantCount} nested elements omitted in preview ...\n${close}`,
      lineCount: descendantCount + 2
    };
  }

  function directOpeningTagForSnippet(node) {
    const tag = node.tagName.toLowerCase();
    const attrs = [];
    for (const attr of [...node.attributes]) {
      if (attr.name.startsWith("data-chiselo")) continue;
      if (attr.name === "style" && !String(attr.value || "").trim()) continue;
      attrs.push(`${attr.name}="${escapeHTML(attr.value || "")}"`);
      if (attrs.length >= 8) break;
    }
    return attrs.length ? `<${tag} ${attrs.join(" ")}>` : `<${tag}>`;
  }

  function directSourceChildItemsForNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return [];

    const items = [];
    const maxItems = 24;
    const maxDepth = 4;
    const blockedTags = new Set(["script", "style", "meta", "link", "base", "title", "noscript"]);

    const visit = (current, depth) => {
      if (!current || depth > maxDepth || items.length >= maxItems) return;
      for (const child of current.children || []) {
        if (items.length >= maxItems) break;
        const tagName = child.tagName?.toLowerCase?.() || "";
        if (!tagName || blockedTags.has(tagName) || child.hasAttribute?.("data-chiselo-style")) continue;

        items.push(directSourceNodeItem(child, depth));

        visit(child, depth + 1);
      }
    };

    visit(node, 1);
    return items;
  }

  function directSourceSiblingItemsForNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE || !node.parentElement) return [];

    const siblings = [...node.parentElement.children]
      .filter((child) => directSourceNodeIsVisible(child));
    const index = siblings.indexOf(node);
    if (index < 0) return [];

    const radius = 4;
    const start = Math.max(0, index - radius);
    const end = Math.min(siblings.length, index + radius + 1);
    return siblings.slice(start, end).map((sibling, offset) => directSourceNodeItem(sibling, start + offset));
  }

  function directSourceAncestorItemsForNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return [];

    const nodes = [];
    const maxItems = 20;
    let current = node;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== current.ownerDocument.documentElement) {
      nodes.unshift(current);
      current = current.parentElement;
    }

    const visibleNodes = nodes.length > maxItems ? nodes.slice(nodes.length - maxItems) : nodes;
    return visibleNodes.map((current, depth) => directSourceNodeItem(current, depth, { compactLabel: true }));
  }

  function directSourceNodeItem(node, depth, options = {}) {
    const textPreview = normalizedText(node).slice(0, 72);
    return {
      id: ensureDirectId(node),
      tagName: node.tagName.toLowerCase(),
      label: options.compactLabel ? directNodeToken(node) : htmlTreeLabel(node),
      path: directNodePath(node),
      canEditText: directNodeAllowsTextEdit(node),
      textPreview,
      depth
    };
  }

  function directSourceNodeIsVisible(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
    const tagName = node.tagName?.toLowerCase?.() || "";
    if (!tagName) return false;
    if (["script", "style", "meta", "link", "base", "title", "noscript"].includes(tagName)) return false;
    if (node.hasAttribute?.("data-chiselo-style")) return false;
    return true;
  }

  function formatHTMLSnippet(html) {
    const tokens = String(html || "")
      .replace(/></g, ">\n<")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    let depth = 0;
    const lines = [];
    for (const token of tokens) {
      const isClosing = /^<\//.test(token);
      const isDoctype = /^<!/i.test(token);
      if (isClosing) depth = Math.max(0, depth - 1);
      lines.push(`${"  ".repeat(depth)}${token}`);
      if (!isClosing && !isDoctype && /^<[^!?/][^>]*[^/]?>$/.test(token) && !isVoidHTMLTag(token)) {
        depth += 1;
      }
    }
    return lines.join("\n");
  }

  function isVoidHTMLTag(token) {
    const match = String(token || "").match(/^<([a-z0-9-]+)/i);
    if (!match) return false;
    return new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]).has(match[1].toLowerCase());
  }

  function parseSingleHTMLSourceElement(html, doc) {
    const source = String(html || "").trim();
    if (!source) return { ok: false, reason: "源码片段为空。" };
    const template = doc.createElement("template");
    try {
      template.innerHTML = source;
    } catch (error) {
      return { ok: false, reason: `源码片段无法解析：${error?.message || error}` };
    }
    const elements = [...template.content.children];
    if (elements.length !== 1) return { ok: false, reason: "源码片段必须只有一个顶层 HTML 对象。" };
    const extraText = [...template.content.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0);
    if (extraText.length) return { ok: false, reason: "顶层对象外不能包含额外文本。" };
    const element = elements[0];
    if (element.matches?.("html,head,body,script,style,link,meta,title,iframe,frame,frameset")) {
      return { ok: false, reason: "当前安全编辑只支持替换页面正文对象。" };
    }
    return { ok: true, element };
  }

  function validateHTMLSourceReplacement(currentNode, replacement) {
    const warnings = [];
    const errors = [];

    if (!currentNode || !replacement) {
      return { ok: false, reason: "请先选中一个 HTML 对象。", warnings };
    }

    const forbiddenSelector = "script,style,link,meta,base,title,object,embed,applet,iframe,frame,frameset";
    if (replacement.matches?.(forbiddenSelector) || replacement.querySelector?.(forbiddenSelector)) {
      errors.push("源码片段包含脚本、样式表、嵌入对象或子页面，已阻止应用。");
    }

    const nodes = [replacement, ...(replacement.querySelectorAll?.("*") || [])];
    for (const node of nodes) {
      for (const attribute of [...node.attributes || []]) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on")) {
          errors.push("源码片段包含事件处理属性，已阻止应用。");
        }
        if (name === "srcdoc") {
          errors.push("源码片段不能包含 srcdoc 子页面。");
        }
        if (["href", "src", "xlink:href", "action", "formaction", "data"].includes(name)
            && window.ChiseloRuntimeSafety.isUnsafeURL(attribute.value)) {
          errors.push("源码片段包含不安全 URL，已阻止应用。");
        }
      }
    }

    const beforeTag = currentNode.tagName?.toLowerCase?.() || "";
    const afterTag = replacement.tagName?.toLowerCase?.() || "";
    if (beforeTag && afterTag && beforeTag !== afterTag) {
      warnings.push(`顶层标签将从 <${beforeTag}> 变为 <${afterTag}>。`);
    }

    const beforeId = currentNode.getAttribute("id") || "";
    const afterId = replacement.getAttribute("id") || "";
    if (beforeId !== afterId) {
      warnings.push(beforeId || afterId ? `ID 将从「${beforeId || "无"}」变为「${afterId || "无"}」。` : "ID 将发生变化。");
    }

    const beforeClass = normalizedClassList(currentNode);
    const afterClass = normalizedClassList(replacement);
    if (beforeClass !== afterClass) {
      warnings.push(`class 将从「${beforeClass || "无"}」变为「${afterClass || "无"}」。`);
    }

    const uniqueErrors = [...new Set(errors)];
    return {
      ok: uniqueErrors.length === 0,
      reason: uniqueErrors[0] || "",
      warnings: [...new Set(warnings)]
    };
  }

  function normalizedClassList(node) {
    return [...node?.classList || []]
      .filter((name) => !name.startsWith("chiselo"))
      .sort()
      .join(" ");
  }

  function validateSelectedHTMLSource(html) {
    if (editorMode !== "html") return { ok: false, reason: "当前不是 HTML 文档模式。" };
    if (!directSelectedNode || !directSelectedNode.isConnected) return { ok: false, reason: "请先选中一个 HTML 对象。" };
    if (directSelectionNodes().length > 1) return { ok: false, reason: "源码片段编辑暂不支持多选对象。" };
    if (directSelectedNode.matches?.("html,body")) return { ok: false, reason: "不能直接替换 html/body 根对象。" };

    const doc = directSelectedNode.ownerDocument;
    const parsed = parseSingleHTMLSourceElement(html, doc);
    if (!parsed.ok) return parsed;
    const validation = validateHTMLSourceReplacement(directSelectedNode, parsed.element);
    return {
      ...validation,
      element: parsed.element,
      tagName: parsed.element.tagName?.toLowerCase?.() || "",
      mappingSummary: validation.ok ? sourceDraftMappingSummary(directSelectedNode, parsed.element) : null
    };
  }

  function applySelectedHTMLSource(html) {
    const validation = validateSelectedHTMLSource(html);
    if (!validation.ok) return validation;

    const replacement = validation.element;
    const previousId = ensureDirectId(directSelectedNode);
    if (!replacement.dataset.chiseloId) replacement.dataset.chiseloId = previousId;
    preserveDirectSourceChildIds(directSelectedNode, replacement);
    prepareDirectSubtree(replacement);

    const parent = directSelectedNode.parentElement;
    if (!parent) return { ok: false, reason: "当前对象没有可替换的父级。" };

    pushHistory({ label: "编辑源码片段" });
    parent.replaceChild(replacement, directSelectedNode);
    selectDirectNode(replacement);
    updateSelectionBox();
    scheduleDirectLayoutRefresh();
    scheduleHTMLTreeChanged();
    scheduleHTMLDiagnosticsChanged();
    postSelectionChanged({ immediate: true });
    return { ok: true, element: selectedElement(), sourceSnippet: replacement.outerHTML || "", warnings: validation.warnings || [] };
  }

  function applySelectedHTMLAttributes(attributes = {}) {
    if (editorMode !== "html") return { ok: false, reason: "当前不是 HTML 文档模式。" };
    if (!directSelectedNode || !directSelectedNode.isConnected) return { ok: false, reason: "请先选中一个 HTML 对象。" };
    if (directSelectionNodes().length > 1) return { ok: false, reason: "HTML 属性编辑一次只作用于一个对象。" };

    const inlineStyle = String(attributes.inlineStyle ?? "");
    const cssValidation = validateDirectInlineCSSText(inlineStyle);
    if (!cssValidation.ok) return cssValidation;

    const linkHref = String(attributes.linkHref ?? "");
    if (window.ChiseloRuntimeSafety.isUnsafeURL(linkHref)) {
      return { ok: false, reason: "链接地址包含不安全协议。" };
    }

    const linkTarget = String(attributes.linkTarget ?? "").trim();
    const link = directLinkNodeForAttributes(directSelectedNode);
    if ((linkHref.trim() || linkTarget) && !link) {
      return { ok: false, reason: "当前对象不是链接；请直接选中 <a> 后再编辑 href/target。" };
    }

    pushHistory({ label: "编辑 HTML 属性" });
    withSuppressedDirectMutationRefresh(() => {
      const className = String(attributes.className ?? "").trim().replace(/\s+/g, " ");
      if (className) directSelectedNode.setAttribute("class", className);
      else directSelectedNode.removeAttribute("class");

      if (inlineStyle.trim()) {
        directSelectedNode.style.cssText = inlineStyle.trim();
      } else {
        directSelectedNode.removeAttribute("style");
      }

      if (link) {
        if (linkHref.trim()) window.ChiseloRuntimeSafety.setURLAttribute(link, "href", linkHref.trim());
        else window.ChiseloRuntimeSafety.removeURLAttribute(link, "href");

        if (linkTarget) link.setAttribute("target", linkTarget);
        else link.removeAttribute("target");
      }
    });

    clearDirectSelectionPayloadCache();
    updateSelectionBox();
    scheduleDirectLayoutRefresh();
    scheduleHTMLTreeChanged();
    scheduleHTMLDiagnosticsChanged();
    postSelectionChanged({ immediate: true });
    return { ok: true, element: selectedElement() };
  }

  function validateDirectInlineCSSText(cssText) {
    const text = String(cssText || "");
    if (/[<>]/.test(text)) return { ok: false, reason: "Inline CSS 不能包含 < 或 >。" };
    if (/expression\s*\(/i.test(text) || /javascript\s*:/i.test(text)) {
      return { ok: false, reason: "Inline CSS 包含不安全表达式或 javascript: URL。" };
    }
    return { ok: true };
  }

  function validateSelectedStylesheetRule(ruleText) {
    if (editorMode !== "html") return { ok: false, reason: "当前不是 HTML 文档模式。" };
    if (!directSelectedNode || !directSelectedNode.isConnected) return { ok: false, reason: "请先选中一个 HTML 对象。" };
    if (directSelectionNodes().length > 1) return { ok: false, reason: "CSS 规则编辑一次只作用于一个对象。" };

    const match = uniqueDirectStylesheetRule(directSelectedNode);
    if (!match?.rule?.style) return { ok: false, reason: "当前对象没有唯一可写回的 CSS 规则。" };

    const parsed = parseSingleStylesheetRule(ruleText, directSelectedNode.ownerDocument);
    if (!parsed.ok) return parsed;
    if (String(parsed.selector || "").trim() !== String(match.selector || "").trim()) {
      return { ok: false, reason: `规则选择器必须保持为 ${match.selector}。` };
    }
    return {
      ok: true,
      selector: match.selector,
      ruleSnippet: `${match.selector} { ${parsed.style.cssText || ""} }`,
      ruleLine: directStylesheetRuleLocator(match).ruleLine
    };
  }

  function applySelectedStylesheetRule(ruleText) {
    const validation = validateSelectedStylesheetRule(ruleText);
    if (!validation.ok) return validation;

    const match = uniqueDirectStylesheetRule(directSelectedNode);
    if (!match?.rule?.style) return { ok: false, reason: "当前对象没有唯一可写回的 CSS 规则。" };
    const parsed = parseSingleStylesheetRule(ruleText, directSelectedNode.ownerDocument);
    if (!parsed.ok) return parsed;

    pushHistory({ label: "编辑 CSS 规则" });
    match.rule.style.cssText = parsed.style.cssText || "";
    markDirectStylesheetDirty(match.sheetInfo);
    directStylesheetWritebackCount += 1;
    clearDirectSelectionPayloadCache();
    updateSelectionBox();
    scheduleDirectLayoutRefresh();
    scheduleHTMLTreeChanged();
    scheduleHTMLDiagnosticsChanged();
    postSelectionChanged({ immediate: true });
    return {
      ok: true,
      selector: match.selector,
      element: selectedElement(),
      ruleSnippet: `${match.selector} { ${parsed.style.cssText || ""} }`
    };
  }

  function parseSingleStylesheetRule(ruleText, doc) {
    const text = String(ruleText || "").trim();
    if (!text) return { ok: false, reason: "CSS 规则不能为空。" };
    if (/[<>]/.test(text)) return { ok: false, reason: "CSS 规则不能包含 < 或 >。" };
    if (/@import\b|@media\b|@supports\b|@container\b|@layer\b|@keyframes\b/i.test(text)) {
      return { ok: false, reason: "这里只支持编辑单条普通 CSS 规则。" };
    }
    if (/expression\s*\(/i.test(text) || /javascript\s*:/i.test(text)) {
      return { ok: false, reason: "CSS 规则包含不安全表达式或 javascript: URL。" };
    }

    const style = doc.createElement("style");
    style.setAttribute("data-chiselo-style", "");
    style.textContent = text;
    (doc.head || doc.body || doc.documentElement).appendChild(style);
    try {
      const rules = [...(style.sheet?.cssRules || [])];
      if (rules.length !== 1 || rules[0].type !== CSSRule.STYLE_RULE) {
        return { ok: false, reason: "这里只支持编辑单条普通 CSS 规则。" };
      }
      const rule = rules[0];
      const selector = String(rule.selectorText || "").trim();
      if (!selector) return { ok: false, reason: "CSS 规则缺少选择器。" };
      return {
        ok: true,
        selector,
        style: rule.style
      };
    } catch {
      return { ok: false, reason: "CSS 规则语法无效。" };
    } finally {
      style.remove();
    }
  }

  function directLinkNodeForAttributes(node) {
    if (!node?.matches) return null;
    if (node.matches("a")) return node;
    return null;
  }

  function preserveDirectSourceChildIds(previousRoot, replacementRoot) {
    return directSourceMapping.preserveDirectSourceChildIds(previousRoot, replacementRoot);
  }

  function sourceDraftMappingSummary(previousRoot, replacementRoot) {
    return directSourceMapping.sourceDraftMappingSummary(previousRoot, replacementRoot);
  }

  function normalizeDirectHTMLSource(input) {
    return directSourceMapping.normalizeDirectHTMLSource(input);
  }

  function waitForFrame(frame) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        setTimeout(resolve, 120);
      };
      frame.addEventListener("load", finish, { once: true });
      setTimeout(finish, 700);
    });
  }

  function writeDirectFrameHTML(frame, html, registerCancellation = null) {
    return new Promise((resolve) => {
      let settled = false;
      let objectURL = "";
      let fallbackTimer = null;
      let resolveTimer = null;
      let revokeTimer = null;
      const clearTimers = () => {
        clearTimeout(fallbackTimer);
        clearTimeout(resolveTimer);
        clearTimeout(revokeTimer);
      };
      const clearCancellation = () => {
        if (cancelDirectFrameWrite === cancel) cancelDirectFrameWrite = null;
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimers();
        frame.removeEventListener("load", finish);
        clearCancellation();
        if (objectURL) revokeTimer = setTimeout(() => URL.revokeObjectURL(objectURL), 1200);
        resolveTimer = setTimeout(resolve, 220);
      };
      function cancel() {
        if (settled) return;
        settled = true;
        clearTimers();
        frame.removeEventListener("load", finish);
        clearCancellation();
        if (objectURL) URL.revokeObjectURL(objectURL);
        resolve();
      }
      registerCancellation?.(cancel);

      frame.addEventListener("load", finish, { once: true });
      fallbackTimer = setTimeout(finish, 1400);

      try {
        objectURL = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
        frame.src = objectURL;
      } catch {
        frame.srcdoc = html;
      }
    });
  }

  function setupDirectDocument() {
    const doc = directFrame.contentDocument;
    if (!doc) return;
    const win = doc.defaultView;

    const style = doc.createElement("style");
    style.setAttribute("data-chiselo-style", "");
    style.textContent = `
      [data-chiselo-id] { cursor: grab; }
      [data-chiselo-id]:active { cursor: grabbing; }
      img[data-chiselo-id], [data-chiselo-id] img { cursor: grab; }
      [data-chiselo-selection-pass-through="true"] { pointer-events: none !important; }
      [contenteditable="true"] {
        outline: 2px solid #1769ff !important;
        outline-offset: 2px !important;
        cursor: text !important;
        -webkit-user-select: text !important;
        user-select: text !important;
      }
      [contenteditable="true"][data-chiselo-edit-font-lock="true"] {
        font-family: var(--chiselo-edit-font-family) !important;
        font-size: var(--chiselo-edit-font-size) !important;
        font-weight: var(--chiselo-edit-font-weight) !important;
        line-height: var(--chiselo-edit-line-height) !important;
        letter-spacing: var(--chiselo-edit-letter-spacing) !important;
        color: var(--chiselo-edit-color) !important;
      }
    `;
    doc.head?.appendChild(style);

    prepareDirectSubtree(doc.body);

    doc.addEventListener("paste", handleDirectPlainTextPaste, true);

    doc.addEventListener("click", (event) => {
      const link = event.target.closest?.("a");
      if (link) event.preventDefault();
    }, true);

    doc.addEventListener("contextmenu", (event) => {
      if (event.target.closest?.("[contenteditable='true']")) return;
      const node = directSelectionTargetFromEvent(event);
      if (!node) return;
      event.preventDefault();
      event.stopPropagation();
      selectDirectNode(node);
    }, true);

    doc.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      const node = directSelectionTargetFromEvent(event);
      if (!node) return;
      if (event.shiftKey || event.metaKey || event.ctrlKey) {
        event.preventDefault();
        event.stopPropagation();
        selectDirectNode(node);
        return;
      }
      const editableTarget = event.target.closest?.("[contenteditable='true']");
      if (activeDirectTextEditNode?.isConnected && editableTarget !== activeDirectTextEditNode) {
        finishActiveDirectTextEdit({ defer: false });
      }

      if (editableTarget) {
        const editableNode = directEditableTarget(editableTarget);
        const dragNode = isDirectSelected(editableNode) ? editableNode : node;
        if (dragNode && isDirectSelected(dragNode)) {
          beginDirectDrag(event, dragNode, {
            preventDefault: false,
            stopPropagation: false,
            finishTextEditOnStart: true
          });
        }
        return;
      }

      if (event.detail >= 2) {
        const textNode = directTextEditTargetFromEvent(event);
        if (textNode) {
          event.preventDefault();
          event.stopPropagation();
          scheduleDirectTextEdit(textNode);
          return;
        }
      }

      beginDirectDrag(event, node);
    }, true);

    doc.addEventListener("mousemove", (event) => {
      if (activeGesture) {
        cancelDirectHover();
        return;
      }
      const node = directSelectionTargetFromEvent(event);
      if (!node || isDirectSelected(node)) {
        cancelDirectHover();
        return;
      }
      scheduleDirectHover(node);
    }, true);

    doc.addEventListener("mouseleave", () => {
      cancelDirectHover();
    });

    doc.addEventListener("dblclick", (event) => {
      if (pendingDirectTextEditNode) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.target.closest?.("[contenteditable='true']")) return;
      const node = directTextEditTargetFromEvent(event);
      if (!node) return;
      event.preventDefault();
      event.stopPropagation();
      scheduleDirectTextEdit(node);
    }, true);

    doc.addEventListener("keydown", handleEditorKeydown);
    doc.addEventListener("wheel", handleViewportWheel, { passive: false });

    win.addEventListener("scroll", () => {
      scheduleSelectionBoxUpdate();
    });

    win.addEventListener("resize", () => {
      scheduleSelectionBoxUpdate();
    });

    const observer = new MutationObserver((mutations) => {
      let sawAddedEditableNodes = false;
      let sawRelevantMutations = false;
      let sawStructuralCanvasMutation = false;
      for (const mutation of mutations) {
        if (mutation.type === "attributes" && (mutation.attributeName || "").startsWith("data-chiselo")) {
          continue;
        }
        sawRelevantMutations = true;
        if (mutation.type === "childList") {
          const changedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
          const inTextEdit = activeDirectTextEditNode?.contains(mutation.target);
          const protectedFrame = mutation.target?.nodeType === Node.ELEMENT_NODE
            ? mutation.target.closest("[data-chiselo-local-frame-locked]") : mutation.target?.parentElement?.closest("[data-chiselo-local-frame-locked]");
          if (!inTextEdit && !protectedFrame && activeGesture?.mode !== "html"
            && changedNodes.some((node) => node.nodeType === Node.ELEMENT_NODE)) {
            sawStructuralCanvasMutation = true;
          }
        }
        if (mutation.type === "attributes" && mutation.target?.nodeType === Node.ELEMENT_NODE) {
          applyDirectEditingAssist(mutation.target);
        }
        for (const node of mutation.addedNodes || []) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          prepareDirectSubtree(node);
          sawAddedEditableNodes = true;
        }
      }
      if (!sawRelevantMutations) return;
      if (sawStructuralCanvasMutation) directCanvasSize = null;
      const affectsTree = mutationsAffectHTMLTree(mutations);
      if (suppressDirectMutationRefresh && !affectsTree) return;
      clearDirectSelectionPayloadCache();
      if (activeGesture?.mode === "html") {
        directMutationRefreshPending = true;
        if (affectsTree) directTreeRefreshPending = true;
        return;
      }
      if (activeDirectTextEditNode?.isConnected) {
        scheduleDirectLayoutRefresh();
        if (affectsTree) directTreeRefreshPending = true;
        return;
      }
      scheduleDirectLayoutRefresh();
      if (affectsTree) scheduleHTMLTreeChanged();
      if (sawAddedEditableNodes) scheduleHTMLDiagnosticsChanged();
    });
    observer.observe(doc.body, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function directEditableTarget(target) {
    if (!target || target.nodeType !== Node.ELEMENT_NODE) return null;
    if (isDirectRootNode(target) || isDirectNonEditableElement(target)) return null;
    const doc = target.ownerDocument;
    const node = target.closest("body *") || doc.body;
    return isDirectRootNode(node) || isDirectNonEditableElement(node) ? null : node;
  }

  function prepareDirectSubtree(root) {
    if (!root || root.nodeType !== Node.ELEMENT_NODE) return;
    const nodes = [root, ...(root.querySelectorAll?.("*") || [])];
    for (const node of nodes) {
      if (isDirectNonEditableElement(node)) continue;
      ensureDirectId(node);
      applyDirectEditingAssist(node);
    }
    setupDirectResourceTracking(root);
    normalizeDirectTablesForEditing(root);
  }

  function isDirectNonEditableElement(node) {
    const tagName = node?.tagName?.toLowerCase?.() || "";
    return DIRECT_NON_EDITABLE_TAGS.has(tagName) || node?.hasAttribute?.("data-chiselo-style");
  }

  function isDirectRootNode(node) {
    return Boolean(node?.matches?.("html,body"));
  }

  function applyDirectEditingAssist(node) {
    if (!node || node.matches?.("html,body")) return;
    if (isLikelySelectionBlockingOverlay(node)) {
      if (node.dataset.chiseloSelectionPassThrough !== "true") {
        node.dataset.chiseloSelectionPassThrough = "true";
      }
    } else if (node.dataset.chiseloSelectionPassThrough === "true") {
      delete node.dataset.chiseloSelectionPassThrough;
    }
  }

  function directSelectionTargetFromEvent(event) {
    const targetNode = directEditableTarget(event.target);
    if (!targetNode) return null;

    if (!shouldResolveSelectionTargetFromPoint(targetNode) && !isSelectionPassThroughCandidate(targetNode)) {
      return targetNode;
    }

    const resolvedNode = directSelectableElementAtPoint(event, targetNode);
    if (resolvedNode) return resolvedNode;
    return isSelectionPassThroughCandidate(targetNode) ? null : targetNode;
  }

  function shouldResolveSelectionTargetFromPoint(node) {
    if (!node || !node.matches) return true;
    if (node.matches("html,body")) return true;
    if (isDecorativeDirectNode(node)) return true;

    const rect = node.getBoundingClientRect();
    const canvas = directCanvas();
    const coversMostCanvas = rect.width > canvas.width * 0.72 && rect.height > canvas.height * 0.28;
    return coversMostCanvas && !normalizedText(node);
  }

  function isLikelySelectionBlockingOverlay(node) {
    if (!node || !node.matches || node.matches("html,body,dialog,iframe,canvas,video,audio,svg,img,picture,button,a,input,textarea,select,table")) {
      return false;
    }
    if (node.closest?.("[contenteditable='true']")) return false;
    if (normalizedText(node)) return false;
    if (node.querySelector?.("img,svg,canvas,video,audio,iframe,table,button,a,input,textarea,select,[role='button'],[role='dialog']")) return false;

    const doc = node.ownerDocument;
    const win = doc.defaultView;
    const style = win.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
    if (style.pointerEvents === "none" && node.dataset.chiseloSelectionPassThrough !== "true") return false;
    const overlayName = `${node.id || ""} ${typeof node.className === "string" ? node.className : ""} ${node.getAttribute("role") || ""}`.toLowerCase();
    const namedOverlay = /overlay|backdrop|scrim|mask|hit-layer|hitlayer|blocker|shield/.test(overlayName);
    const hiddenOverlay = node.getAttribute("aria-hidden") === "true";
    if (style.position !== "fixed" && style.position !== "absolute" && style.position !== "sticky" && !namedOverlay) return false;

    const rect = overlayDiagnosticRect(node, style, win);
    const viewportArea = Math.max(1, win.innerWidth * win.innerHeight);
    const overlayRatio = (rect.width * rect.height) / viewportArea;
    if (!namedOverlay && !hiddenOverlay && (rect.width < win.innerWidth * 0.35 || rect.height < win.innerHeight * 0.25 || overlayRatio < 0.28)) return false;

    const visualOpacity = Number(style.opacity || 1);
    const emptyBackground = !style.backgroundImage || style.backgroundImage === "none";
    const transparentFill = isTransparentColor(style.backgroundColor);
    const borderWidth = firstBorderWidth(style);
    const hasVisiblePaint = !emptyBackground || !transparentFill || borderWidth > 0 || !isTransparentColor(firstBorderColor(style));

    return visualOpacity <= 0.18 || !hasVisiblePaint;
  }

  function overlayDiagnosticRect(node, style, win) {
    const rect = node.getBoundingClientRect();
    let width = rect.width;
    let height = rect.height;
    const fillsHorizontal = style.left === "0px" && style.right === "0px";
    const fillsVertical = style.top === "0px" && style.bottom === "0px";
    if (style.position === "fixed" && fillsHorizontal && width < win.innerWidth * 0.35) {
      width = win.innerWidth;
    }
    if (style.position === "fixed" && fillsVertical && height < win.innerHeight * 0.25) {
      height = win.innerHeight;
    }
    return { width, height };
  }

  function directSelectableElementAtPoint(event, fallbackNode = null) {
    const doc = event.target?.ownerDocument || directFrame?.contentDocument;
    if (!doc) return null;

    const elements = doc.elementsFromPoint?.(event.clientX, event.clientY) || [];
    const candidates = uniqueElements(elements.map((node) => directEditableTarget(node)));
    const fallback = fallbackNode && fallbackNode !== doc.body && !isSelectionPassThroughCandidate(fallbackNode) ? fallbackNode : null;

    const meaningful = candidates
      .filter((node) => node && node !== doc.body && isDirectNodeVisible(node) && !isDecorativeDirectNode(node) && !isSelectionPassThroughCandidate(node))
      .sort((a, b) => directSelectionScore(a) - directSelectionScore(b));

    return meaningful[0] || fallback;
  }

  function isSelectionPassThroughCandidate(node) {
    return Boolean(node?.dataset?.chiseloSelectionPassThrough === "true" || isLikelySelectionBlockingOverlay(node));
  }

  function directSelectionScore(node) {
    const tag = node.tagName.toLowerCase();
    const rect = node.getBoundingClientRect();
    const area = rect.width * rect.height;
    const semanticBonus = node.matches?.("td,th,p,h1,h2,h3,h4,h5,h6,li,img,table,button,a") ? -120000 : 0;
    const textBonus = normalizedText(node) ? -60000 : 0;
    const depthBonus = -directTextEditDepth(node) * 1200;
    return area + semanticBonus + textBonus + depthBonus;
  }

  function isDecorativeDirectNode(node) {
    if (!node || !node.matches) return false;
    if (node.hasAttribute("data-chiselo-style")) return true;
    if (node.getAttribute("aria-hidden") === "true" && !normalizedText(node)) return true;

    const tag = node.tagName.toLowerCase();
    const svg = node.closest?.("svg");
    if (svg) {
      const svgClass = typeof svg.className === "object" ? svg.className.baseVal : String(svg.className || "");
      const nodeClass = typeof node.className === "object" ? node.className.baseVal : String(node.className || "");
      const names = `${svg.id || ""} ${svgClass} ${node.id || ""} ${nodeClass}`.toLowerCase();
      const graphicOnly = !normalizedText(svg);
      const explicitDecor = /watermark|decor|decoration|background|bg|ornament|cap|hero-cap/.test(names);
      if (explicitDecor || graphicOnly || ["path", "line", "circle", "rect", "ellipse", "polygon", "polyline", "g", "defs", "use"].includes(tag)) {
        return true;
      }
    }

    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    return style.pointerEvents === "none" || style.visibility === "hidden" || style.display === "none";
  }

  function directTextEditTarget(target) {
    return directTextEditTargetFromNode(directEditableTarget(target));
  }

  function directTextEditTargetFromEvent(event) {
    const targetNode = directEditableTarget(event.target);
    if (isDirectNonTextMediaTarget(targetNode)) return null;

    const eventTarget = directTextEditTargetFromNode(targetNode);
    if (eventTarget && !shouldResolveTextTargetFromPoint(targetNode)) return eventTarget;

    const caretNode = directTextElementAtPoint(event);
    const caretTarget = directTextEditTargetFromNode(caretNode);

    if (caretTarget && !shouldResolveTextTargetFromPoint(caretNode)) return caretTarget;

    const pointTarget = nearestDirectTextEditTargetAtPoint(event, targetNode);
    if (pointTarget) return pointTarget;

    if (caretTarget) return caretTarget;
    return eventTarget || directTextEditTarget(event.target);
  }

  function shouldResolveTextTargetFromPoint(node) {
    if (!node || !node.matches) return true;
    if (node.matches(`${DIRECT_TEXT_BLOCK_SELECTOR},${DIRECT_SAFE_INLINE_SELECTOR},${DIRECT_FORMATTING_INLINE_SELECTOR}`)) return false;
    return node.matches("div,section,article,header,footer,aside,body");
  }

  function directTextElementAtPoint(event) {
    const doc = event.target?.ownerDocument || directFrame?.contentDocument;
    if (!doc) return null;

    const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
    let node = range?.startContainer || null;

    if (!node && doc.caretPositionFromPoint) {
      node = doc.caretPositionFromPoint(event.clientX, event.clientY)?.offsetNode || null;
    }

    if (node?.nodeType === Node.TEXT_NODE && normalizedText(node.parentElement).length > 0) {
      return node.parentElement;
    }

    return node?.nodeType === Node.ELEMENT_NODE ? node : null;
  }

  function nearestDirectTextEditTargetAtPoint(event, targetNode) {
    const doc = event.target?.ownerDocument || directFrame?.contentDocument;
    if (!doc) return null;

    const x = event.clientX;
    const y = event.clientY;
    const pointElements = doc.elementsFromPoint?.(x, y) || [];
    const roots = uniqueElements([
      targetNode,
      ...pointElements,
      ...pointElements.map((node) => node.closest?.("section,article,header,footer,aside,main,div,td,th")).filter(Boolean)
    ]);

    const candidates = [];
    for (const root of roots) {
      collectDirectTextCandidates(root, candidates);
    }

    const scored = uniqueElements(candidates)
      .filter((node) => isDirectNodeVisible(node) && directNodeAllowsTextEdit(node) && shouldEditNodeDirectly(node))
      .map((node) => {
        const rect = node.getBoundingClientRect();
        const distance = distanceToRect(x, y, rect);
        const inside = distance === 0;
        const depthBonus = Math.min(directTextEditDepth(node), 12) * 0.35;
        const areaPenalty = Math.min(rect.width * rect.height, 120000) / 120000;
        const maxDistance = inside ? 0 : Math.max(28, Math.min(88, Math.max(rect.height * 1.4, 34)));
        return {
          node,
          distance,
          score: distance - depthBonus + areaPenalty,
          allowed: inside || distance <= maxDistance
        };
      })
      .filter((item) => item.allowed)
      .sort((a, b) => a.score - b.score);

    return scored[0]?.node || null;
  }

  function collectDirectTextCandidates(root, output) {
    if (!root || root.nodeType !== Node.ELEMENT_NODE) return;

    const direct = directTextEditTargetFromNode(root);
    if (direct) output.push(direct);

    const searchRoot = root.matches?.("body") ? root : root.closest?.("body *") || root;
    for (const node of searchRoot.querySelectorAll?.(DIRECT_TEXT_SELECTOR) || []) {
      const candidate = directTextEditTargetFromNode(node);
      if (candidate) output.push(candidate);
    }
  }

  function uniqueElements(nodes) {
    const unique = [];
    const seen = new Set();
    for (const node of nodes) {
      if (!node || node.nodeType !== Node.ELEMENT_NODE || seen.has(node)) continue;
      seen.add(node);
      unique.push(node);
    }
    return unique;
  }

  function directTextEditTargetFromNode(node) {
    if (!node) return null;

    const blockParent = node.closest?.(DIRECT_TEXT_BLOCK_SELECTOR);
    if (blockParent && directNodeAllowsTextEdit(blockParent)) return blockParent;

    if (node.matches?.(DIRECT_FORMATTING_INLINE_SELECTOR) && directNodeAllowsTextEdit(node)) return node;

    const inlineParent = node.closest?.(DIRECT_SAFE_INLINE_SELECTOR);
    if (inlineParent && directNodeAllowsTextEdit(inlineParent)) return inlineParent;

    if (directNodeAllowsTextEdit(node) && shouldEditNodeDirectly(node)) return node;

    const childCandidate = deepestVisibleTextChild(node);
    if (childCandidate) return childCandidate;

    const textCandidate = node.closest?.(DIRECT_TEXT_SELECTOR);
    if (textCandidate && directNodeAllowsTextEdit(textCandidate)) {
      if (shouldEditNodeDirectly(textCandidate)) return textCandidate;
      return deepestVisibleTextChild(textCandidate);
    }

    return directNodeAllowsTextEdit(node) && shouldEditNodeDirectly(node) ? node : null;
  }

  function shouldEditNodeDirectly(node) {
    if (!node || !directNodeAllowsTextEdit(node)) return false;
    const tag = node.tagName.toLowerCase();
    if (node.matches?.(`${DIRECT_TEXT_BLOCK_SELECTOR},${DIRECT_TEXT_INLINE_SELECTOR}`)) return true;
    if (hasMeaningfulDirectText(node)) return true;
    if (hasMixedMediaChildren(node)) return false;

    const visibleTextChildren = [...node.children].filter((child) => isDirectNodeVisible(child) && directNodeAllowsTextEdit(child));
    return ["div", "section", "article", "header", "footer", "aside"].includes(tag) && visibleTextChildren.length <= 1;
  }

  function hasMixedMediaChildren(node) {
    return Boolean(node?.querySelector?.("img,picture,svg,canvas,video,audio,iframe,table"));
  }

  function deepestVisibleTextChild(node) {
    const candidates = [...node.querySelectorAll(DIRECT_TEXT_SELECTOR)]
      .filter((child) => isDirectNodeVisible(child) && directNodeAllowsTextEdit(child));

    if (!candidates.length) return null;
    return candidates
      .sort((a, b) => directTextEditDepth(b) - directTextEditDepth(a))
      .find((child) => shouldEditNodeDirectly(child)) || candidates[0];
  }

  function directTextEditDepth(node) {
    let depth = 0;
    let current = node;
    while (current?.parentElement) {
      depth += 1;
      current = current.parentElement;
    }
    return depth;
  }

  function hasMeaningfulDirectText(node) {
    return [...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent.trim().length > 0);
  }

  function ensureDirectId(node) {
    if (!node.dataset.chiseloId) {
      node.dataset.chiseloId = `html-${Math.random().toString(36).slice(2, 9)}`;
    }
    return node.dataset.chiseloId;
  }

  function optionalDirectId(node) {
    return node ? ensureDirectId(node) : null;
  }

  function directNodePath(node) {
    const doc = node.ownerDocument;
    const parts = [];
    let current = node;

    while (current && current.nodeType === Node.ELEMENT_NODE && current !== doc.documentElement) {
      const tag = current.tagName.toLowerCase();
      const id = current.id ? `#${current.id}` : "";
      const className = [...current.classList || []]
        .filter((name) => !name.startsWith("chiselo"))
        .slice(0, 2)
        .map((name) => `.${name}`)
        .join("");
      const siblingIndex = elementSiblingIndex(current);
      parts.unshift(`${tag}${id}${className}${siblingIndex > 1 ? `:nth-of-type(${siblingIndex})` : ""}`);
      current = current.parentElement;
    }

    return parts.join(" > ");
  }

  function buildHTMLTree() {
    const doc = directFrame?.contentDocument;
    if (!doc?.body) return [];

    const budget = { remaining: MAX_HTML_TREE_NODES };
    htmlTreeTextCache = new WeakMap();
    try {
      const roots = visibleTreeChildren(doc.body).slice(0, 18);
      return roots.map((node) => htmlTreeNode(node, 0, budget)).filter(Boolean);
    } finally {
      htmlTreeTextCache = null;
    }
  }

  function htmlTreeNode(node, depth, budget) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    if (budget.remaining <= 0) return null;
    budget.remaining -= 1;

    const children = [];
    if (!isDirectTreeLeafNode(node) && depth < 6 && budget.remaining > 0) {
      const childLimit = depth === 0 ? 14 : 10;
      for (const child of visibleTreeChildren(node)) {
        if (children.length >= childLimit || budget.remaining <= 0) break;
        const childNode = htmlTreeNode(child, depth + 1, budget);
        if (childNode) children.push(childNode);
      }
    }

    return {
      id: ensureDirectId(node),
      label: htmlTreeLabel(node),
      path: directNodePath(node),
      tagName: node.tagName.toLowerCase(),
      semanticRole: directSemanticForNode(node).role,
      semanticLabel: directSemanticForNode(node).label,
      children: children.length ? children : null
    };
  }

  function directSemanticForNode(node) {
    if (!node || !node.matches) return { role: "object", label: "对象" };

    const tag = node.tagName.toLowerCase();
    const names = `${node.id || ""} ${[...node.classList || []].join(" ")}`.toLowerCase();

    if (tag === "body") return { role: "page", label: "页面" };
    if (tag === "main") return { role: "main", label: "正文区" };
    if (tag === "header") return { role: "header", label: "标题区" };
    if (tag === "footer") return { role: "footer", label: "页脚" };
    if (tag === "nav") return { role: "navigation", label: "导航" };
    if (tag === "aside") return { role: "sidebar", label: "侧栏" };
    if (/^(h[1-6])$/.test(tag)) return { role: "heading", label: `标题 ${tag.toUpperCase()}` };
    if (tag !== "img" && tag !== "picture" && isImageReferenceNode(node)) return { role: "image-reference", label: "图片引用" };
    if (tag === "p") return { role: "paragraph", label: "段落" };
    if (tag === "span" || tag === "strong" || tag === "em" || tag === "small") return { role: "text", label: "文本" };
    if (tag === "ul" || tag === "ol") return { role: "list", label: "列表" };
    if (tag === "li") return { role: "list-item", label: "列表项" };
    if (tag === "img" || tag === "picture") return { role: "image", label: "图片" };
    if (tag === "figure") return { role: "figure", label: "图文组" };
    if (tag === "figcaption") return { role: "caption", label: "图注" };
    if (tag === "table") return { role: "table", label: "表格" };
    if (tag === "thead" || tag === "tbody" || tag === "tfoot") return { role: "table-section", label: "表格区域" };
    if (tag === "tr") return { role: "table-row", label: "表格行" };
    if (tag === "th") return { role: "table-header-cell", label: "表头单元格" };
    if (tag === "td") return { role: "table-cell", label: "单元格" };
    if (tag === "a") return { role: "link", label: "链接" };
    if (tag === "button") return { role: "button", label: "按钮" };
    if (tag === "form") return { role: "form", label: "表单" };
    if (["input", "textarea", "select", "label"].includes(tag)) return { role: "form-control", label: "表单项" };
    if (["video", "audio", "iframe"].includes(tag)) return { role: "media", label: "媒体" };
    if (["svg", "canvas"].includes(tag)) return { role: "graphic", label: "图形" };

    if (/slide|page|sheet|canvas|screen|cover/.test(names)) return { role: "page", label: "页面" };
    if (/hero|banner|masthead|title/.test(names)) return { role: "header", label: "标题区" };
    if (/card|panel|tile|box/.test(names)) return { role: "card", label: "卡片" };
    if (/table|matrix|grid/.test(names)) return { role: "table-like", label: "表格/矩阵" };
    if (/chart|graph|figure|visual/.test(names)) return { role: "visual", label: "图表" };
    if (/module|block|section|content|item/.test(names)) return { role: "module", label: "模块" };

    if (tag === "section" || tag === "article") return { role: "module", label: "模块" };
    if (tag === "div") return { role: "container", label: "容器" };
    return { role: "object", label: "对象" };
  }

  function visibleTreeChildren(node) {
    return [...node.children].filter((child) => {
      const tag = child.tagName.toLowerCase();
      if (["script", "style", "meta", "link", "base", "title", "noscript"].includes(tag)) return false;
      if (child.hasAttribute("data-chiselo-style")) return false;
      if (isDecorativeDirectTreeNode(child)) return false;

      const style = child.ownerDocument.defaultView.getComputedStyle(child);
      const rect = child.getBoundingClientRect();
      const hasText = htmlTreeText(child).length > 0;
      return isVisibleStyle(style) && (rect.width > 3 || rect.height > 3 || hasText);
    });
  }

  function isDirectTreeLeafNode(node) {
    if (!node?.matches) return false;
    if (node.matches("button,[role='button'],input,textarea,select,option,svg,canvas,video,audio,iframe")) return true;
    return isCompactDirectTreeComponent(node);
  }

  function isCompactDirectTreeComponent(node) {
    if (!node?.children?.length) return false;
    const tag = node.tagName.toLowerCase();
    if (!["div", "span", "p", "li", "a", "label"].includes(tag)) return false;
    if (!htmlTreeText(node)) return false;

    const rect = node.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8 || rect.height > 58) return false;
    const children = [...node.children].filter((child) => !isDecorativeDirectTreeNode(child));
    if (children.length > 6) return false;
    return children.every((child) => {
      const childRect = child.getBoundingClientRect();
      return childRect.height <= rect.height + 6 && childRect.width <= rect.width + 8;
    });
  }

  function isDecorativeDirectTreeNode(node) {
    if (!node?.matches) return false;
    const text = normalizedText(node);
    if (text) return false;
    return node.matches("i[data-lucide],svg.lucide,[aria-hidden='true'].lucide,[class~='icon']");
  }

  function htmlTreeLabel(node) {
    const id = node.id ? `#${node.id}` : "";
    const className = [...node.classList || []]
      .slice(0, 2)
      .map((name) => `.${name}`)
      .join("");
    const text = htmlTreeText(node).slice(0, 42);
    return `${id}${className}${text ? ` ${text}` : ""}`.trim() || node.tagName.toLowerCase();
  }

  function htmlTreeText(node) {
    if (!htmlTreeTextCache) return normalizedText(node);
    if (!htmlTreeTextCache.has(node)) {
      htmlTreeTextCache.set(node, normalizedText(node));
    }
    return htmlTreeTextCache.get(node);
  }

  function elementSiblingIndex(node) {
    let index = 1;
    let sibling = node.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === node.tagName) index += 1;
      sibling = sibling.previousElementSibling;
    }
    return index;
  }

  function selectDirectNode(node) {
    setDirectSelection([node], node);
  }

  function setDirectSelection(nodes, activeNode = null, options = {}) {
    const uniqueNodes = [];
    const seen = new Set();

    for (const node of nodes || []) {
      if (!node || !node.isConnected || node.nodeType !== Node.ELEMENT_NODE
        || isDirectRootNode(node) || isDirectNonEditableElement(node)) continue;
      if (seen.has(node)) continue;
      seen.add(node);
      uniqueNodes.push(node);
      ensureDirectId(node);
    }

    const nextActiveNode = activeNode && uniqueNodes.includes(activeNode) ? activeNode : uniqueNodes[uniqueNodes.length - 1] || uniqueNodes[0] || null;
    const activeTextNode = activeDirectTextEditNode?.isConnected ? activeDirectTextEditNode : null;
    const keepsOnlyActiveTextNode = activeTextNode && uniqueNodes.length === 1 && uniqueNodes[0] === activeTextNode;
    if (activeTextNode && !keepsOnlyActiveTextNode) {
      finishActiveDirectTextEdit({ defer: false });
    }
    if (directSelectionMatches(uniqueNodes, nextActiveNode)) return;

    clearDirectSelectionPayloadCache();
    directSelectedNodes = uniqueNodes;
    directSelectedNode = nextActiveNode;
    hoverBox.hidden = true;
    selectedId = directSelectedNode ? ensureDirectId(directSelectedNode) : null;
    updateSelectionBox();
    postSelectionChanged(options);
  }

  function directSelectionMatches(nodes, activeNode) {
    if (directSelectedNode !== activeNode) return false;
    if (directSelectedNodes.length !== nodes.length) return false;
    return nodes.every((node, index) => directSelectedNodes[index] === node);
  }

  function setPseudoPreviewState(state) {
    const normalized = String(state || "none").trim().toLowerCase();
    if (!["none", "hover", "focus"].includes(normalized)) {
      return { ok: false, reason: "不支持的伪类预览状态。" };
    }
    directPseudoPreviewState = normalized;
    applyDirectPseudoPreviewState();
    updateSelectionBox();
    postSelectionChanged({ immediate: true });
    return { ok: true, state: directPseudoPreviewState, element: selectedElement() };
  }

  function applyDirectPseudoPreviewState() {
    const doc = directFrame?.contentDocument;
    if (!doc?.body) return;

    clearDirectPseudoPreviewAttributes(doc);
    const styleNode = ensureDirectPseudoPreviewStyle(doc);
    if (styleNode) {
      const cssText = buildDirectPseudoPreviewCSS(doc);
      const nextText = cssText ? `\n${cssText}\n` : "";
      if (styleNode.textContent !== nextText) styleNode.textContent = nextText;
    }

    if (directPseudoPreviewState === "none") return;
    if (directSelectionNodes().length !== 1 || !directSelectedNode?.isConnected) return;

    if (directPseudoPreviewState === "hover") {
      directSelectedNode.setAttribute(DIRECT_PSEUDO_ATTR_HOVER, "true");
      return;
    }

    if (directPseudoPreviewState === "focus") {
      directSelectedNode.setAttribute(DIRECT_PSEUDO_ATTR_FOCUS, "true");
      directSelectedNode.setAttribute(DIRECT_PSEUDO_ATTR_FOCUS_VISIBLE, "true");
      directSelectedNode.setAttribute(DIRECT_PSEUDO_ATTR_FOCUS_WITHIN, "true");
    }
  }

  function clearDirectPseudoPreviewAttributes(doc) {
    for (const name of [DIRECT_PSEUDO_ATTR_HOVER, DIRECT_PSEUDO_ATTR_FOCUS, DIRECT_PSEUDO_ATTR_FOCUS_VISIBLE, DIRECT_PSEUDO_ATTR_FOCUS_WITHIN]) {
      for (const node of doc.querySelectorAll(`[${name}]`)) {
        node.removeAttribute(name);
      }
    }
  }

  function ensureDirectPseudoPreviewStyle(doc) {
    let style = doc.querySelector("style[data-chiselo-pseudo-preview]");
    if (style) return style;
    style = doc.createElement("style");
    style.setAttribute("data-chiselo-style", "");
    style.setAttribute("data-chiselo-pseudo-preview", "");
    (doc.head || doc.body || doc.documentElement).appendChild(style);
    return style;
  }

  function buildDirectPseudoPreviewCSS(doc) {
    const rules = [];
    const seen = new Set();
    for (const entry of localDirectStyleRules(doc)) {
      const styleText = String(entry.rule?.style?.cssText || "").trim();
      if (!styleText) continue;
      for (const selector of pseudoPreviewSelectors(entry.selector || "")) {
        const key = `${selector} { ${styleText} }`;
        if (seen.has(key)) continue;
        seen.add(key);
        rules.push(key);
      }
    }
    return rules.join("\n");
  }

  function pseudoPreviewSelectors(selectorText) {
    const selectors = [];
    for (const selector of splitSelectorList(selectorText)) {
      const hover = transformSelectorForPseudoPreview(selector, "hover");
      if (hover) selectors.push(hover);
      const focus = transformSelectorForPseudoPreview(selector, "focus");
      if (focus) selectors.push(focus);
    }
    return uniqueIds(selectors);
  }

  function transformSelectorForPseudoPreview(selector, mode) {
    if (!selector) return null;
    let output = String(selector);
    let changed = false;
    if (mode === "hover") {
      output = output.replace(/:hover(?![-\w])/g, () => {
        changed = true;
        return `[${DIRECT_PSEUDO_ATTR_HOVER}]`;
      });
      return changed ? output : null;
    }

    output = output.replace(/:focus-visible(?![-\w])/g, () => {
      changed = true;
      return `[${DIRECT_PSEUDO_ATTR_FOCUS_VISIBLE}]`;
    });
    output = output.replace(/:focus-within(?![-\w])/g, () => {
      changed = true;
      return `[${DIRECT_PSEUDO_ATTR_FOCUS_WITHIN}]`;
    });
    output = output.replace(/:focus(?![-\w])/g, () => {
      changed = true;
      return `[${DIRECT_PSEUDO_ATTR_FOCUS}]`;
    });
    return changed ? output : null;
  }

  function splitSelectorList(selectorText) {
    const output = [];
    let current = "";
    let depthParen = 0;
    let depthBracket = 0;
    let quote = "";
    for (const char of String(selectorText || "")) {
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
      if (char === "(") depthParen += 1;
      else if (char === ")") depthParen = Math.max(0, depthParen - 1);
      else if (char === "[") depthBracket += 1;
      else if (char === "]") depthBracket = Math.max(0, depthBracket - 1);
      if (char === "," && depthParen === 0 && depthBracket === 0) {
        const trimmed = current.trim();
        if (trimmed) output.push(trimmed);
        current = "";
        continue;
      }
      current += char;
    }
    const trimmed = current.trim();
    if (trimmed) output.push(trimmed);
    return output;
  }

  function directSelectionSignature(nodes = directSelectionNodes()) {
    return nodes
      .filter((node) => node?.isConnected)
      .map((node) => node.dataset.chiseloId || ensureDirectId(node))
      .join("|");
  }

  function clearDirectSelectionPayloadCache() {
    directSelectionPayloadCache = null;
    directSelectionPayloadCacheSignature = "";
  }

  function cacheDirectSelectionPayload(node, payload) {
    if (!node || !payload || directSelectionNodes().length !== 1 || directSelectedNode !== node) return payload;
    directSelectionPayloadCacheSignature = directSelectionSignature([node]);
    directSelectionPayloadCache = payload;
    return payload;
  }

  function cachedDirectSelectionPayload(node) {
    if (!node || !node.isConnected || !directSelectionPayloadCache) return null;
    if (directSelectionNodes().length !== 1 || directSelectedNode !== node) return null;
    if (directSelectionPayloadCacheSignature !== directSelectionSignature([node])) return null;
    const rect = directNodeRect(node);
    return {
      ...directSelectionPayloadCache,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      text: normalizedText(node)
    };
  }

  function updateDirectSelectionPayloadCache(nextElement = {}) {
    const node = directSelectedNode;
    if (!node || !node.isConnected || !directSelectionPayloadCache) return;
    if (directSelectionNodes().length !== 1) return;
    if (directSelectionPayloadCacheSignature !== directSelectionSignature([node])) return;

    const rect = directNodeRect(node);
    const nextStyle = nextElement.style
      ? { ...(directSelectionPayloadCache.style || {}), ...nextElement.style }
      : directSelectionPayloadCache.style;
    const image = selectedImageNodeFor(node);
    const imageReference = !image && isImageReferenceNode(node);
    directSelectionPayloadCache = {
      ...directSelectionPayloadCache,
      ...directEditSafetyForNode(node, { imageReference }),
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      text: normalizedText(node),
      style: nextStyle,
      imageSource: image ? directImageSourceForPayload(image) : directSelectionPayloadCache.imageSource,
      imageAlt: image ? (image.getAttribute("alt") || "") : directSelectionPayloadCache.imageAlt
    };
  }

  function revealDirectNode(node, options = {}) {
    if (!node || editorMode !== "html") return;

    const behavior = options.immediate ? "auto" : "smooth";
    node.scrollIntoView?.({ block: "center", inline: "center", behavior });

    requestAnimationFrame(() => {
      const rect = directNodeRect(node);
      const targetCenterX = (rect.x + rect.w / 2) * scale;
      const targetCenterY = (rect.y + rect.h / 2) * scale;
      const nextLeft = Math.max(0, targetCenterX - viewport.clientWidth / 2);
      const nextTop = Math.max(0, targetCenterY - viewport.clientHeight / 2);
      viewport.scrollTo({ left: nextLeft, top: nextTop, behavior });
      pingDirectSelection();
    });
  }

  function pingDirectSelection() {
    selectionBox.classList.remove("is-revealing");
    void selectionBox.offsetWidth;
    selectionBox.classList.add("is-revealing");
    setTimeout(() => selectionBox.classList.remove("is-revealing"), 900);
  }

  function directHistoryCoalesceKey(prefix, nodes) {
    return `${prefix}:${(nodes || []).map((node) => ensureDirectId(node)).join("|")}`;
  }

  function directSelectionNodes() {
    directSelectedNodes = directSelectedNodes.filter((node) => node?.isConnected
      && !isDirectRootNode(node) && !isDirectNonEditableElement(node));

    if (directSelectedNode?.isConnected && !directSelectedNodes.includes(directSelectedNode)) {
      directSelectedNodes = [directSelectedNode];
    }

    if (!directSelectedNodes.length) {
      directSelectedNode = null;
      selectedId = null;
    } else if (!directSelectedNode || !directSelectedNode.isConnected || !directSelectedNodes.includes(directSelectedNode)) {
      directSelectedNode = directSelectedNodes[directSelectedNodes.length - 1];
      selectedId = ensureDirectId(directSelectedNode);
    }

    return directSelectedNodes;
  }

  function isDirectSelected(node) {
    return directSelectionNodes().includes(node);
  }

  function toggleDirectSelection(node) {
    const nodes = directSelectionNodes();
    if (nodes.includes(node)) {
      setDirectSelection(nodes.filter((item) => item !== node));
      return;
    }

    setDirectSelection([...nodes, node], node);
  }

  function selectDirectVisibleChildren() {
    if (editorMode !== "html" || !directSelectedNode) return;
    const children = visibleTreeChildren(directSelectedNode).filter((node) => isDirectNodeVisible(node));
    if (children.length) setDirectSelection(children, children[children.length - 1]);
  }

  function selectDirectSameClass() {
    if (editorMode !== "html" || !directSelectedNode) return;
    const doc = directSelectedNode.ownerDocument;
    const className = [...directSelectedNode.classList || []].find((name) => !name.startsWith("chiselo"));
    const parent = directSelectedNode.parentElement;
    const selector = className ? `.${cssEscape(className)}` : directSelectedNode.tagName.toLowerCase();
    const scope = parent && parent !== doc.documentElement ? parent : doc.body;
    const nodes = [...scope.querySelectorAll(selector)].filter((node) => isDirectNodeVisible(node));
    if (nodes.length > 1) setDirectSelection(nodes, directSelectedNode);
  }

  function selectDirectTable() {
    if (editorMode !== "html" || !directSelectedNode) return;
    const table = directSelectedNode.matches?.("table")
      ? directSelectedNode
      : directSelectedNode.closest?.("table");
    if (table) selectDirectNode(table);
  }

  function selectNodesForSelectedStylesheetRule() {
    if (editorMode !== "html") return { ok: false, reason: "当前不是 HTML 文档模式。" };
    if (!directSelectedNode || !directSelectedNode.isConnected) return { ok: false, reason: "请先选中一个 HTML 对象。" };
    if (directSelectionNodes().length > 1) return { ok: false, reason: "请先只选中一个对象，再定位 CSS 规则命中的对象。" };

    const match = uniqueDirectStylesheetRule(directSelectedNode);
    if (!match?.selector) return { ok: false, reason: "当前对象没有唯一可定位的 CSS 规则。" };

    const selector = String(match.selector || "").trim();
    if (!selector) return { ok: false, reason: "当前对象没有唯一可定位的 CSS 规则。" };

    let nodes = [];
    try {
      nodes = [...directSelectedNode.ownerDocument.querySelectorAll(selector)]
        .filter((node) => node?.nodeType === Node.ELEMENT_NODE)
        .filter((node) => !isDirectNonEditableElement(node))
        .filter((node) => isDirectNodeVisible(node));
    } catch {
      return { ok: false, reason: `CSS 规则 ${selector} 无法用于定位对象。` };
    }

    if (!nodes.length) {
      return { ok: false, reason: `CSS 规则 ${selector} 在当前文档没有命中可选对象。` };
    }

    setDirectSelection(nodes, nodes.includes(directSelectedNode) ? directSelectedNode : nodes[nodes.length - 1], { immediate: true });
    return {
      ok: true,
      selector,
      count: nodes.length,
      element: selectedElement()
    };
  }

  function updateHoverBox(node) {
    if (!node || !node.isConnected) {
      hoverBox.hidden = true;
      return;
    }

    const rect = directNodeRect(node);
    if (rect.w < 3 || rect.h < 3) {
      hoverBox.hidden = true;
      return;
    }

    hoverBox.hidden = false;
    alignDirectOverlayBox(hoverBox, rect);
    hoverBox.innerHTML = `<div class="hover-label">${escapeHTML(directHoverLabel(node, rect))}</div>`;
  }

  function scheduleDirectHover(node) {
    pendingDirectHoverNode = node;
    if (directHoverFrame) return;

    directHoverFrame = requestAnimationFrame(() => {
      directHoverFrame = 0;
      const nextNode = pendingDirectHoverNode;
      pendingDirectHoverNode = null;

      if (!nextNode || isDirectSelected(nextNode)) {
        hoverBox.hidden = true;
        return;
      }

      updateHoverBox(nextNode);
    });
  }

  function cancelDirectHover() {
    pendingDirectHoverNode = null;
    if (directHoverFrame) {
      cancelAnimationFrame(directHoverFrame);
      directHoverFrame = 0;
    }
    hoverBox.hidden = true;
  }

  function directHoverLabel(node, rect) {
    const tag = node.tagName.toLowerCase();
    const size = `${Math.round(rect.w)} x ${Math.round(rect.h)}`;
    const resource = directResourceStatus(node);
    if (isReplaceableImageNode(node)) return `IMG ${size}${resource ? ` - ${resource}` : ""}`;
    if (isImageReferenceNode(node)) return `IMG REF ${size}`;
    if (node.closest?.("td, th")) return `CELL ${size}`;
    if (node.matches?.("table")) return `TABLE ${size}`;
    return `${tag.toUpperCase()} ${size}`;
  }

  function appendDirectQuickActions(nodes, rect) {
    const bar = document.createElement("div");
    bar.className = "quick-action-bar";
    bar.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });

    const menuButton = document.createElement("button");
    menuButton.type = "button";
    menuButton.className = "quick-action-menu-toggle";
    menuButton.textContent = "";
    menuButton.title = "显示快捷操作";
    menuButton.setAttribute("aria-label", "显示快捷操作");
    menuButton.setAttribute("aria-expanded", "false");
    bar.appendChild(menuButton);

    const menu = document.createElement("div");
    menu.className = "quick-action-menu";
    menu.hidden = true;

    const chip = document.createElement("span");
    chip.className = "quick-chip";
    chip.textContent = directQuickLabel(nodes, rect);
    menu.appendChild(chip);

    const setMenuOpen = (open) => {
      bar.classList.toggle("is-open", open);
      menu.hidden = !open;
      menuButton.title = open ? "收起快捷操作" : "显示快捷操作";
      menuButton.setAttribute("aria-label", menuButton.title);
      menuButton.setAttribute("aria-expanded", String(open));
      requestAnimationFrame(() => placeDirectQuickActions(bar, rect));
    };

    menuButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(!bar.classList.contains("is-open"));
    });

    bar.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && bar.classList.contains("is-open")) {
        event.preventDefault();
        setMenuOpen(false);
        menuButton.focus();
      }
    });

    const actions = directQuickActions(nodes);
    if (nodes.length === 1) appendDirectQuickPath(menu, nodes[0], setMenuOpen);
    for (const item of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `quick-action${item.primary ? " is-primary" : ""}${item.danger ? " is-danger" : ""}`;
      button.textContent = item.label;
      button.title = item.title;
      button.disabled = Boolean(item.disabled);
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (item.disabled) return;
        setMenuOpen(false);
        runDirectQuickAction(item.action);
      });
      menu.appendChild(button);
    }

    bar.appendChild(menu);
    selectionBox.appendChild(bar);
    requestAnimationFrame(() => placeDirectQuickActions(bar, rect));
  }

  function appendDirectQuickPath(menu, node, setMenuOpen) {
    const items = directQuickPathItems(node);
    if (items.length < 2) return;

    const path = document.createElement("div");
    path.className = "quick-path";
    path.title = directNodePath(node);

    items.forEach((item, index) => {
      if (index > 0) {
        const separator = document.createElement("span");
        separator.className = "quick-path-separator";
        separator.textContent = ">";
        path.appendChild(separator);
      }

      const button = document.createElement("button");
      button.type = "button";
      button.className = "quick-path-item";
      button.textContent = item.label;
      button.title = item.path;
      button.setAttribute("aria-current", item.node === node ? "true" : "false");
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        selectDirectNode(item.node);
      });
      path.appendChild(button);
    });

    menu.appendChild(path);
  }

  function directQuickPathItems(node) {
    const doc = node?.ownerDocument;
    if (!doc) return [];

    const items = [];
    let current = node;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== doc.documentElement) {
      items.unshift({
        node: current,
        label: directNodeToken(current),
        path: directNodePath(current)
      });
      current = current.parentElement;
    }

    if (items.length <= 5) return items;
    return [
      items[0],
      { ...items[items.length - 4], label: "..." },
      ...items.slice(-3)
    ];
  }

  function directNodeToken(node) {
    const tag = node.tagName.toLowerCase();
    const id = node.id ? `#${node.id}` : "";
    const className = [...node.classList || []]
      .filter((name) => !name.startsWith("chiselo"))
      .slice(0, 1)
      .map((name) => `.${name}`)
      .join("");
    return `${tag}${id}${className}`;
  }

  function collapseDirectQuickActions() {
    const bar = selectionBox.querySelector(".quick-action-bar.is-open");
    if (!bar) return;
    const menu = bar.querySelector(".quick-action-menu");
    const menuButton = bar.querySelector(".quick-action-menu-toggle");
    bar.classList.remove("is-open");
    if (menu) menu.hidden = true;
    if (menuButton) {
      menuButton.title = "显示快捷操作";
      menuButton.setAttribute("aria-label", "显示快捷操作");
      menuButton.setAttribute("aria-expanded", "false");
    }
  }

  function placeDirectQuickActions(bar, rect) {
    if (!bar.isConnected) return;
    const canvas = directCanvas();
    const effectiveScale = Math.max(scale, 0.05);
    const margin = 8 / effectiveScale;
    const menu = bar.querySelector(".quick-action-menu:not([hidden])");
    const width = Math.max(bar.offsetWidth, menu?.offsetWidth || 0) / effectiveScale;
    const menuGap = menu ? 6 / effectiveScale : 0;
    const height = (bar.offsetHeight + menuGap + (menu?.offsetHeight || 0)) / effectiveScale;
    const placements = [
      { name: "right", left: rect.w + margin, top: 0 },
      { name: "left", left: -width - margin, top: 0 },
      { name: "below", left: 0, top: rect.h + margin },
      { name: "above", left: 0, top: -height - margin }
    ];
    const fits = (placement) => {
      const x = rect.x + placement.left;
      const y = rect.y + placement.top;
      return x >= margin
        && y >= margin
        && x + width <= canvas.width - margin
        && y + height <= canvas.height - margin;
    };
    const fallbackTop = rect.y + rect.h + height + margin <= canvas.height
      ? rect.h + margin
      : -height - margin;
    const placement = placements.find(fits) || {
      name: fallbackTop >= 0 ? "below" : "above",
      left: clampNumber(0, margin - rect.x, canvas.width - margin - rect.x - width),
      top: clampNumber(fallbackTop, margin - rect.y, canvas.height - margin - rect.y - height)
    };
    bar.dataset.placement = placement.name;
    bar.style.top = `${Math.round(placement.top)}px`;
    bar.style.left = `${Math.round(placement.left)}px`;
  }

  function directQuickLabel(nodes, rect) {
    if (nodes.length > 1) return `${nodes.length} items ${Math.round(rect.w)} x ${Math.round(rect.h)}`;
    const node = nodes[0];
    if (!node) return "Selection";
    return `${directNodeToken(node)} ${Math.round(rect.w)} x ${Math.round(rect.h)}`;
  }

  function directQuickActions(nodes) {
    const actions = [];
    const single = nodes.length === 1 ? nodes[0] : null;
    const tableContext = directTableContext();

    if (single && directNodeAllowsTextEdit(single)) {
      actions.push({ action: "editText", label: "文字", title: "编辑文字", primary: true });
    }

    if (single && isReplaceableImageNode(single)) {
      actions.push({ action: "replaceImage", label: "替换", title: "替换图片", primary: true });
      actions.push({ action: "imageContain", label: "适应", title: "完整显示图片" });
      actions.push({ action: "imageCover", label: "填充", title: "填满图片框" });
    } else if (single && isImageReferenceNode(single)) {
      actions.push({
        action: "imageReference",
        label: "图片引用",
        title: "这是图片引用或占位，不是可替换的真实图片节点",
        disabled: true
      });
    }

    if (tableContext?.table) {
      actions.push({ action: "addRow", label: "+行", title: "在选区后添加表格行" });
      actions.push({ action: "addColumn", label: "+列", title: "在选区后添加表格列" });
    }

    if (single) {
      actions.push(
        { action: "selectParent", label: "父级", title: "选择外层对象" },
        { action: "selectChild", label: "子级", title: "选择第一个可见子对象" },
        { action: "selectChildren", label: "子组", title: "选择全部可见子对象" },
        { action: "selectPrevious", label: "前项", title: "选择前一个同级对象" },
        { action: "selectNext", label: "后项", title: "选择后一个同级对象" },
        { action: "selectSameClass", label: "同类", title: "选择同一组同类对象" }
      );
    }

    actions.push(
      { action: "duplicate", label: "复制", title: "复制选中对象" },
      { action: "fitWidth", label: "等宽", title: "适配页面宽度" },
      { action: "front", label: "置顶", title: "置于顶层" },
      { action: "back", label: "置底", title: "置于底层" },
      { action: "delete", label: "删除", title: "删除选中对象", danger: true }
    );

    return actions;
  }

  function runDirectQuickAction(action) {
    switch (action) {
      case "editText":
        if (directSelectedNode) beginDirectTextEdit(directSelectedNode);
        return;
      case "replaceImage":
        postMessage("requestReplaceImage");
        return;
      case "imageContain":
        styleSelectedImage({ objectFit: "contain" });
        return;
      case "imageCover":
        styleSelectedImage({ objectFit: "cover" });
        return;
      case "addRow":
        tableAddRowAfter();
        return;
      case "addColumn":
        tableAddColumnAfter();
        return;
      case "selectParent":
        selectDirectRelative("parent");
        return;
      case "selectChild":
        selectDirectRelative("child");
        return;
      case "selectChildren":
        selectDirectVisibleChildren();
        return;
      case "selectPrevious":
        selectDirectRelative("previous");
        return;
      case "selectNext":
        selectDirectRelative("next");
        return;
      case "selectSameClass":
        selectDirectSameClass();
        return;
      case "insertDiv":
      case "insertParagraph":
      case "insertImage":
      case "insertLink":
      case "insertTable":
        insertHTMLElement(action.replace(/^insert/, "").toLowerCase());
        return;
      case "duplicate":
        duplicateSelected();
        return;
      case "fitWidth":
        fitSelected("width");
        return;
      case "front":
        arrangeSelected("front");
        return;
      case "back":
        arrangeSelected("back");
        return;
      case "delete":
        deleteSelected();
        return;
      default:
        return;
    }
  }

  function directNodeAllowsTextEdit(node) {
    if (!node || isDirectRootNode(node) || isDirectNonEditableElement(node) || isReplaceableImageNode(node)) return false;
    if (["table", "thead", "tbody", "tfoot", "tr", "svg", "path", "line", "circle", "rect", "canvas", "video", "audio", "iframe", "input", "textarea", "select"].includes(node.tagName.toLowerCase())) return false;
    return normalizedText(node).length > 0 || node.matches?.("p,h1,h2,h3,h4,h5,h6,li,span,div,td,th,button,a");
  }

  function insertPlainTextAtSelection(doc, text) {
    if (!text) return;
    if (doc.queryCommandSupported?.("insertText")) {
      doc.execCommand("insertText", false, text);
      return;
    }

    const selection = doc.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const textNode = doc.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function handleDirectPlainTextPaste(event) {
    const editable = event.target.closest?.("[contenteditable='true']");
    if (!editable) return;
    const text = event.clipboardData?.getData("text/plain") || "";
    if (!text) return;
    event.preventDefault();
    insertPlainTextAtSelection(editable.ownerDocument, text);
  }

  function lockDirectEditTypography(node) {
    const computed = node.ownerDocument.defaultView.getComputedStyle(node);
    const previous = {
      attr: node.getAttribute("data-chiselo-edit-font-lock"),
      vars: new Map()
    };

    const assignments = {
      "--chiselo-edit-font-family": computed.fontFamily || "inherit",
      "--chiselo-edit-font-size": computed.fontSize || "inherit",
      "--chiselo-edit-font-weight": computed.fontWeight || "inherit",
      "--chiselo-edit-line-height": computed.lineHeight || "normal",
      "--chiselo-edit-letter-spacing": computed.letterSpacing || "normal",
      "--chiselo-edit-color": computed.color || "inherit"
    };

    for (const [name, value] of Object.entries(assignments)) {
      previous.vars.set(name, {
        value: node.style.getPropertyValue(name),
        priority: node.style.getPropertyPriority(name)
      });
      node.style.setProperty(name, value);
    }
    node.setAttribute("data-chiselo-edit-font-lock", "true");

    return () => {
      if (previous.attr === null) node.removeAttribute("data-chiselo-edit-font-lock");
      else node.setAttribute("data-chiselo-edit-font-lock", previous.attr);
      for (const [name, item] of previous.vars) {
        if (item.value) node.style.setProperty(name, item.value, item.priority);
        else node.style.removeProperty(name);
      }
    };
  }

  function directEditCanAffectLocalFrame(node, nextElement = {}) {
    if (!node || node.matches?.("html,body") || directGeometryLockedNode(node)) return false;
    if (typeof nextElement.text === "string" && nextElement.text !== normalizedText(node)) return true;
    const style = nextElement.style || {};
    return Object.keys(style).some((key) => DIRECT_LOCAL_FRAME_STYLE_KEYS.has(key));
  }

  function directLocalFrameStyleTarget(node) {
    if (!node || node.getAttribute?.("style")) return null;
    const match = uniqueDirectStylesheetRule(node);
    return match ? {
      style: match.rule.style,
      selector: match.selector,
      sheetInfo: match.sheetInfo
    } : null;
  }

  function lockDirectLocalEditFrame(node, options = {}) {
    if (!node || node.matches?.("html,body") || directGeometryLockedNode(node)) return false;
    const win = node.ownerDocument.defaultView;
    const computed = win.getComputedStyle(node);
    // Inline text can have several line fragments. Keep those fragments native
    // and protect the surrounding paragraph instead of creating an atomic box.
    if (directNeedsTransformableDisplay(node) || computed.display === "contents") {
      return lockDirectLocalEditFrame(node.parentElement, { clipOverflow: options.clipOverflow });
    }
    if (node.dataset.chiseloLocalFrameLocked === "true") return true;
    const px = name => parseFloat(computed[name]) || 0;
    const borderBox = computed.boxSizing === "border-box";
    // Computed dimensions are in layout pixels; a transformed bounding rect
    // would apply its scale a second time when written back as width/height.
    const width = parseFloat(computed.width) + (borderBox ? 0 : px("paddingLeft") + px("paddingRight") + px("borderLeftWidth") + px("borderRightWidth"));
    const height = parseFloat(computed.height) + (borderBox ? 0 : px("paddingTop") + px("paddingBottom") + px("borderTopWidth") + px("borderBottomWidth"));
    if (!(width > 0 && height > 0)) return false;

    const parent = node.parentElement;
    const parentStyle = parent && win.getComputedStyle(parent);
    const gridItem = parentStyle?.display.includes("grid");
    const flexItem = parentStyle?.display.includes("flex");
    if (gridItem) {
      // Auto tracks otherwise redistribute when one item's intrinsic width
      // changes. Preserve the used tracks, without adding/removing grid items.
      const columns = parentStyle.gridTemplateColumns, rows = parentStyle.gridTemplateRows;
      if (columns !== "none" && !columns.includes("subgrid")) parent.style.gridTemplateColumns = columns;
      if (rows !== "none" && !rows.includes("subgrid")) parent.style.gridTemplateRows = rows;
    }

    const styleTarget = options.styleTarget || directLocalFrameStyleTarget(node);
    const targetStyle = styleTarget?.style || node.style;
    if (styleTarget?.style) {
      markDirectStylesheetDirty(styleTarget.sheetInfo);
      directStylesheetWritebackCount += 1;
    }
    node.dataset.chiseloLocalFrameLocked = "true";
    targetStyle.boxSizing = "border-box";
    const precisePixel = (value) => `${Math.round(value * 1000) / 1000}px`;
    targetStyle.width = precisePixel(width);
    targetStyle.height = precisePixel(height);
    if (flexItem || gridItem) {
      targetStyle.minWidth = targetStyle.maxWidth = precisePixel(width);
      targetStyle.minHeight = targetStyle.maxHeight = precisePixel(height);
    }
    // Keep the border box stable and report content that no longer fits.
    if (options.clipOverflow !== false && computed.overflow === "visible") {
      // Unlike hidden, clip does not establish a new formatting context and
      // therefore does not change existing margin collapse or float wrapping.
      targetStyle.overflow = "clip";
      node.setAttribute("data-chiselo-edit-overflow-warning", "true");
    }
    return true;
  }

  function isImageLikeNode(node) {
    return isReplaceableImageNode(node) || isImageReferenceNode(node);
  }

  function isReplaceableImageNode(node) {
    return Boolean(selectedImageNodeFor(node));
  }

  function selectedImageNodeFor(node) {
    if (!node || !node.isConnected) return null;
    if (node.matches?.("img")) return node;
    if (node.matches?.("picture")) return node.querySelector?.("img") || null;

    const childImages = [];
    let hasOtherVisibleChild = false;
    for (const child of [...node.children || []]) {
      const image = child.matches?.("img")
        ? child
        : child.matches?.("picture")
          ? child.querySelector?.("img")
          : null;
      if (image) {
        childImages.push(image);
      } else if (isDirectNodeVisible(child)) {
        hasOtherVisibleChild = true;
      }
    }

    return childImages.length === 1 && !hasOtherVisibleChild && !directOwnText(node)
      ? childImages[0]
      : null;
  }

  function isImageReferenceNode(node) {
    if (!node || !node.matches || selectedImageNodeFor(node)) return false;

    const token = directImageReferenceToken(node);
    if (/\b(?:image|img|photo|picture|figure|fig|thumbnail)\b/.test(token)) return true;
    if (/\b(?:media|asset|preview|placeholder|file|tree|resource|attachment|bibliography|reference)\b/.test(token) && DIRECT_IMAGE_REFERENCE_PATTERN.test(directImageReferenceSource(node))) return true;

    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (style.backgroundImage && style.backgroundImage !== "none" && /url\(/i.test(style.backgroundImage)) return true;

    return false;
  }

  function directImageReferenceToken(node) {
    const attributes = [
      node.id || "",
      [...node.classList || []].join(" "),
      node.getAttribute("role") || "",
      node.getAttribute("aria-label") || "",
      node.getAttribute("title") || "",
      node.getAttribute("data-lucide") || "",
      node.getAttribute("data-icon") || "",
      node.getAttribute("data-testid") || "",
      node.getAttribute("data-name") || ""
    ];
    return attributes.join(" ").toLowerCase();
  }

  function directImageReferenceSource(node) {
    const attributes = [
      node.getAttribute("src") || "",
      node.getAttribute("href") || "",
      node.getAttribute("data-src") || "",
      node.getAttribute("data-href") || "",
      node.getAttribute("aria-label") || "",
      node.getAttribute("title") || "",
      directOwnText(node)
    ];
    const text = attributes.join(" ");
    let match = text.match(DIRECT_IMAGE_REFERENCE_PATTERN);
    if (!match && node.querySelectorAll("*").length <= 6) {
      const subtreeText = normalizedText(node).slice(0, 360);
      match = subtreeText.match(DIRECT_IMAGE_REFERENCE_PATTERN);
    }
    return match ? match[0].trim().replace(/^["'(]+|["')]+$/g, "") : "";
  }

  function directOwnText(node) {
    if (!node?.childNodes) return "";
    return [...node.childNodes]
      .filter((child) => child.nodeType === Node.TEXT_NODE)
      .map((child) => child.textContent || "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isDirectNonTextMediaTarget(node) {
    return Boolean(node?.closest?.("img,picture,video,audio,canvas,iframe"));
  }

  function directResourceStatus(node) {
    const image = node?.matches?.("img") ? node : node?.querySelector?.("img");
    if (!image) return "";
    const state = image.dataset.chiseloResourceState;
    if (state === "broken") return "missing";
    if (state === "loading") return "loading";
    if (image.getAttribute("original-src")) return "has preview source";
    if ((image.getAttribute("src") || "").startsWith("data:image/svg")) return "inline svg";
    if ((image.getAttribute("src") || "").startsWith("data:")) return "embedded";
    return "";
  }

  function setupDirectResourceTracking(doc) {
    for (const image of directSubtreeMatches(doc, "img")) {
      trackDirectImageResource(image);
    }

    for (const media of directSubtreeMatches(doc, "video, audio")) {
      trackDirectMediaResource(media);
    }
  }

  function trackDirectImageResource(image) {
    if (image.dataset.chiseloResourceTracked === "true") {
      const state = image.dataset.chiseloResourceState || "";
      if (!state || state === "loading") setDirectResourceState(image, image.complete ? (image.naturalWidth > 0 ? "ok" : "broken") : "loading", image.getAttribute("src") || "");
      return;
    }
    image.dataset.chiseloResourceTracked = "true";

    const update = () => {
      const src = image.currentSrc || image.getAttribute("src") || "";
      if (!src.trim()) {
        setDirectResourceState(image, "broken", "empty image source");
      } else if (image.complete && image.naturalWidth > 0) {
        setDirectResourceState(image, "ok", "");
      } else if (image.complete) {
        setDirectResourceState(image, "broken", src);
      } else {
        setDirectResourceState(image, "loading", src);
      }
      scheduleDirectLayoutRefresh();
    };

    image.addEventListener("load", update);
    image.addEventListener("error", update);
    update();
  }

  function trackDirectMediaResource(media) {
    if (media.dataset.chiseloResourceTracked === "true") return;
    media.dataset.chiseloResourceTracked = "true";
    const src = media.currentSrc || media.getAttribute("src") || media.querySelector("source")?.getAttribute("src") || "";
    setDirectResourceState(media, src ? "ok" : "broken", src || "empty media source");
  }

  function setDirectResourceState(node, state, detail) {
    const previousState = node.dataset.chiseloResourceState || "";
    const previousDetail = node.dataset.chiseloResourceDetail || "";
    node.dataset.chiseloResourceState = state;
    if (detail) {
      node.dataset.chiseloResourceDetail = detail;
    } else {
      delete node.dataset.chiseloResourceDetail;
    }
    if (state === "broken") {
      node.dataset.chiseloBrokenResource = "true";
    } else {
      delete node.dataset.chiseloBrokenResource;
    }
    if (previousState !== state || previousDetail !== (detail || "")) {
      scheduleHTMLDiagnosticsChanged();
    }
  }

  function normalizeDirectTablesForEditing(doc) {
    for (const table of directSubtreeMatches(doc, "table")) {
      if (!table.style.borderCollapse && table.getAttribute("border")) {
        table.style.borderCollapse = "collapse";
      }

      for (const cell of table.querySelectorAll("td, th")) {
        if (!cell.textContent.trim() && !cell.children.length) {
          cell.dataset.chiseloEmptyCell = "true";
        }
      }
    }
  }

  function directSubtreeMatches(root, selector) {
    if (!root?.querySelectorAll) return [];
    return uniqueElements([
      root.matches?.(selector) ? root : null,
      ...root.querySelectorAll(selector)
    ]);
  }

  function selectDirectRelative(kind) {
    if (editorMode !== "html" || !directSelectedNode) return;

    let target = null;

    if (kind === "parent") {
      target = directSelectedNode.parentElement;
      if (isDirectRootNode(target)) target = null;
    }

    if (kind === "child") {
      target = visibleTreeChildren(directSelectedNode).find((node) => isDirectNavigationNode(node)) || null;
    }

    if (kind === "previous") {
      target = directSelectedNode.previousElementSibling;
      while (target && !isDirectNavigationNode(target)) target = target.previousElementSibling;
    }

    if (kind === "next") {
      target = directSelectedNode.nextElementSibling;
      while (target && !isDirectNavigationNode(target)) target = target.nextElementSibling;
    }

    if (target && isDirectNavigationNode(target)) {
      selectDirectNode(target);
    }
  }

  function isDirectNavigationNode(node) {
    return Boolean(node && node.nodeType === Node.ELEMENT_NODE && !isDirectRootNode(node)
      && !isDirectNonEditableElement(node) && isDirectNodeVisible(node));
  }

  function beginDirectDrag(event, node, options = {}) {
    if (options.preventDefault !== false) event.preventDefault();
    if (options.stopPropagation !== false) event.stopPropagation();
    if (!isDirectSelected(node)) {
      selectDirectNode(node);
    }

    if (!directSelectionAllowsGeometry(directSelectionNodes())) {
      updateSelectionBox();
      postSelectionChanged({ immediate: true });
      return;
    }

    const nodes = directSelectionNodes().length > 1 && isDirectSelected(node) ? [...directSelectionNodes()] : [node];
    const startRect = nodes.length > 1 ? directNodesBounds(nodes) : directNodeRect(node);
    const gestureContext = buildDirectGestureContext(nodes);
    const selectionPayloadBase = directSelectionPayloadBase(nodes, startRect);

    activeGesture = {
      mode: "html",
      type: "drag",
      node,
      nodes,
      startPoint: directPointFromEvent(event),
      startRect,
      lastRect: startRect,
      hasStarted: false,
      selectionPayloadBase,
      startRects: nodes.map((item) => ({ node: item, rect: gestureContext.rectContexts.get(item)?.startRect || directNodeRect(item) })),
      rectContexts: gestureContext.rectContexts,
      snapCandidates: gestureContext.snapCandidates,
      finishTextEditOnStart: Boolean(options.finishTextEditOnStart)
    };

    const doc = node.ownerDocument;
    startGestureListeners(event, doc, document);
  }

  function beginDirectResize(event, handle) {
    if (event.button !== 0 || !directSelectedNode) return;
    if (!directSelectionAllowsGeometry(directSelectionNodes())) return;
    event.preventDefault();
    event.stopPropagation();
    pushHistory({ label: "调整大小" });
    const nodes = directSelectionNodes();
    const startRect = nodes.length > 1 ? directNodesBounds(nodes) : directNodeRect(directSelectedNode);
    const gestureContext = buildDirectGestureContext(nodes);
    const selectionPayloadBase = directSelectionPayloadBase(nodes, startRect);

    activeGesture = {
      mode: "html",
      type: "resize",
      node: directSelectedNode,
      nodes,
      handle,
      startPoint: directPointFromOuterEvent(event),
      startRect,
      lastRect: startRect,
      selectionPayloadBase,
      startRects: nodes.map((item) => ({ node: item, rect: gestureContext.rectContexts.get(item)?.startRect || directNodeRect(item) })),
      rectContexts: gestureContext.rectContexts,
      snapCandidates: gestureContext.snapCandidates,
      ratio: startRect.w / startRect.h
    };

    startGestureListeners(event, document, directFrame?.contentDocument);
  }

  function continueDirectGesture(event) {
    const point = event.view === directFrame.contentWindow ? directPointFromEvent(event) : directPointFromOuterEvent(event);
    const didApply = applyDirectGestureUpdate(point, event.shiftKey);
    if (didApply) {
      event.preventDefault?.();
      event.stopPropagation?.();
    }
  }

  function applyDirectGestureUpdate(point, shiftKey = false) {
    if (!activeGesture || !point) return false;
    const node = activeGesture.node;
    if (!node || !node.isConnected) return false;

    const dx = point.x - activeGesture.startPoint.x;
    const dy = point.y - activeGesture.startPoint.y;
    const gestureNodes = (activeGesture.nodes || []).filter((item) => item?.isConnected);
    let nextRect = activeGesture.startRect;

    if (activeGesture.type === "drag") {
      if (!activeGesture.hasStarted) {
        if (Math.hypot(dx, dy) < DIRECT_DRAG_START_DISTANCE) return false;
        activeGesture.hasStarted = true;
        if (activeGesture.finishTextEditOnStart) {
          finishActiveDirectTextEdit({ defer: false });
        }
        pushHistory({ label: "移动对象" });
        prepareDirectGestureForWrite(gestureNodes.length ? gestureNodes : [node]);
      }
      nextRect = {
        ...activeGesture.startRect,
        x: activeGesture.startRect.x + dx,
        y: activeGesture.startRect.y + dy
      };
    }

    if (activeGesture.type === "resize") {
      nextRect = resizeRect(activeGesture.startRect, activeGesture.handle, dx, dy, shiftKey ? activeGesture.ratio : null);
    }

    const activeSet = new Set(gestureNodes.length ? gestureNodes : [node]);
    const snapped = snapDirectRect(nextRect, activeSet, activeGesture.snapCandidates);
    activeGesture.lastRect = snapped.rect;
    withSuppressedDirectMutationRefresh(() => {
      if (gestureNodes.length > 1) {
        applyDirectGroupRects(activeGesture.startRects, activeGesture.startRect, snapped.rect, activeGesture.rectContexts);
      } else {
        applyDirectRect(node, snapped.rect, activeGesture.rectContexts?.get(node));
      }
    });
    showGuides(snapped.guides);
    scheduleSelectionBoxUpdate();
    postSelectionChanged();
    activeGesture.handledOwnLayout = true;
    return true;
  }

  function prepareDirectGestureForWrite(nodes) {
    const activeSet = new Set((nodes || []).filter((item) => item?.isConnected));
    for (const item of activeSet) {
      if (!activeGesture?.rectContexts?.has(item)) continue;
      activeGesture.rectContexts.set(item, directRectContext(item, activeSet));
    }
  }

  function directPointFromEvent(event) {
    const win = event.view || directFrame.contentWindow;
    return {
      x: event.clientX + (win?.scrollX || 0),
      y: event.clientY + (win?.scrollY || 0)
    };
  }

  function directPointFromOuterEvent(event) {
    const frameRect = directFrame?.getBoundingClientRect?.();
    const win = directFrame?.contentWindow;
    if (!frameRect) return pointFromEvent(event);
    const effectiveScale = Math.max(scale, 0.05);
    return {
      x: (event.clientX - frameRect.left) / effectiveScale + (win?.scrollX || 0),
      y: (event.clientY - frameRect.top) / effectiveScale + (win?.scrollY || 0)
    };
  }

  function directNodeRect(node) {
    const rect = directPreciseNodeRect(node);
    return { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h), rotation: 0 };
  }

  function directPreciseNodeRect(node) {
    const win = node.ownerDocument.defaultView;
    const rect = node.getBoundingClientRect();
    return {
      x: rect.left + win.scrollX,
      y: rect.top + win.scrollY,
      w: rect.width,
      h: rect.height,
      rotation: 0
    };
  }

  function directFrameScreenRect(rect) {
    const frameRect = directFrame?.getBoundingClientRect?.();
    const win = directFrame?.contentWindow;
    if (!frameRect || !win?.innerWidth || !win?.innerHeight) return null;

    return {
      left: frameRect.left + (rect.x - (win.scrollX || 0)) * frameRect.width / win.innerWidth,
      top: frameRect.top + (rect.y - (win.scrollY || 0)) * frameRect.height / win.innerHeight,
      width: rect.w * frameRect.width / win.innerWidth,
      height: rect.h * frameRect.height / win.innerHeight
    };
  }

  function alignDirectOverlayBox(overlay, rect) {
    overlay.style.left = `${rect.x}px`;
    overlay.style.top = `${rect.y}px`;
    overlay.style.width = `${rect.w}px`;
    overlay.style.height = `${rect.h}px`;

    const expected = directFrameScreenRect(rect);
    if (!expected) return rect;

    const actual = overlay.getBoundingClientRect();
    const scaleX = rect.w > 0 ? actual.width / rect.w : scale;
    const scaleY = rect.h > 0 ? actual.height / rect.h : scale;
    if (!(scaleX > 0) || !(scaleY > 0)) return rect;

    const aligned = {
      ...rect,
      x: rect.x + (expected.left - actual.left) / scaleX,
      y: rect.y + (expected.top - actual.top) / scaleY,
      w: expected.width / scaleX,
      h: expected.height / scaleY
    };
    overlay.style.left = `${aligned.x}px`;
    overlay.style.top = `${aligned.y}px`;
    overlay.style.width = `${aligned.w}px`;
    overlay.style.height = `${aligned.h}px`;
    return aligned;
  }

  function alignDirectSelectionBox(rect) {
    return alignDirectOverlayBox(selectionBox, rect);
  }

  function directNodesBounds(nodes) {
    const rects = nodes
      .filter((node) => node?.isConnected)
      .map((node) => directNodeRect(node));

    if (!rects.length) return { x: 0, y: 0, w: 0, h: 0, rotation: 0 };

    const left = Math.min(...rects.map((rect) => rect.x));
    const top = Math.min(...rects.map((rect) => rect.y));
    const right = Math.max(...rects.map((rect) => rect.x + rect.w));
    const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));

    return {
      x: Math.round(left),
      y: Math.round(top),
      w: Math.round(right - left),
      h: Math.round(bottom - top),
      rotation: 0
    };
  }

  function buildDirectGestureContext(nodes) {
    const activeSet = new Set((nodes || []).filter((node) => node?.isConnected));
    const rectContexts = new Map();

    for (const node of activeSet) {
      rectContexts.set(node, directRectContext(node, activeSet, { prepareTransform: false }));
    }

    return {
      rectContexts,
      snapCandidates: buildDirectSnapCandidates(activeSet)
    };
  }

  function directRectContext(node, activeSet, options = {}) {
    const startRect = directNodeRect(node);
    const anchor = positionedAncestor(node);
    const selectedAncestor = directSelectedAncestor(node, activeSet);

    if (options.prepareTransform !== false && directLayoutMode === "transform" && !node.dataset.chiseloBaseTransform) {
      node.dataset.chiseloBaseTransform = node.ownerDocument.defaultView.getComputedStyle(node).transform || "none";
      node.dataset.chiseloTranslateX = "0";
      node.dataset.chiseloTranslateY = "0";
      node.dataset.chiseloScaleX = "1";
      node.dataset.chiseloScaleY = "1";
    }

    return {
      startRect,
      visualRect: directPreciseNodeRect(node),
      anchor,
      anchorRect: anchor ? directNodeRect(anchor) : { x: 0, y: 0 },
      canUseAnchorCache: !anchor || !activeSet.has(anchor),
      canUseTransformCache: !selectedAncestor,
      baseTransform: node.dataset.chiseloBaseTransform || node.ownerDocument.defaultView.getComputedStyle(node).transform || "none",
      translateX: Number(node.dataset.chiseloTranslateX || 0),
      translateY: Number(node.dataset.chiseloTranslateY || 0),
      scaleX: Number(node.dataset.chiseloScaleX || 1),
      scaleY: Number(node.dataset.chiseloScaleY || 1)
    };
  }

  function directSelectedAncestor(node, activeSet) {
    let parent = node.parentElement;
    const doc = node.ownerDocument;
    while (parent && parent !== doc.body && parent !== doc.documentElement) {
      if (activeSet.has(parent)) return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  function buildDirectSnapCandidates(activeNodes) {
    const canvas = directCanvas();
    const x = [
      { value: 0, label: "文档左边" },
      { value: canvas.width / 2, label: "文档中线" },
      { value: canvas.width, label: "文档右边" }
    ];
    const y = [
      { value: 0, label: "文档顶部" },
      { value: canvas.height / 2, label: "文档中线" },
      { value: canvas.height, label: "文档底部" }
    ];

    const doc = directFrame?.contentDocument;
    if (!doc) return { x, y };

    for (const frame of directPageFrames()) {
      const rect = frame.rect;
      const label = frame.label || "页面";
      x.push(
        { value: rect.x, label: `${label}左边` },
        { value: rect.x + rect.w / 2, label: `${label}中线` },
        { value: rect.x + rect.w, label: `${label}右边` }
      );
      y.push(
        { value: rect.y, label: `${label}顶部` },
        { value: rect.y + rect.h / 2, label: `${label}中线` },
        { value: rect.y + rect.h, label: `${label}底部` }
      );
    }

    const nodes = [...doc.querySelectorAll("[data-chiselo-id]")].slice(0, 600);
    for (const node of nodes) {
      if (activeNodes.has(node) || !isDirectNodeVisible(node)) continue;
      const nodeRect = directNodeRect(node);
      const label = directSemanticForNode(node).label || "对象";
      x.push(
        { value: nodeRect.x, label: `${label}左边` },
        { value: nodeRect.x + nodeRect.w / 2, label: `${label}中线` },
        { value: nodeRect.x + nodeRect.w, label: `${label}右边` }
      );
      y.push(
        { value: nodeRect.y, label: `${label}顶部` },
        { value: nodeRect.y + nodeRect.h / 2, label: `${label}中线` },
        { value: nodeRect.y + nodeRect.h, label: `${label}底部` }
      );
    }

    return { x, y };
  }

  function applyDirectRect(node, rect, context = null) {
    if (!directNodeAllowsGeometry(node)) return;
    if (directLayoutMode === "transform" || directShouldPreserveFlowSize(node)) {
      applyDirectTransformRect(node, rect, context);
      return;
    }

    applyDirectFreeRect(node, rect, context);
  }

  function applyDirectFreeRect(node, rect, context = null) {
    const anchor = context?.canUseAnchorCache ? context.anchor : positionedAncestor(node);
    const anchorRect = context?.canUseAnchorCache
      ? context.anchorRect
      : anchor
        ? directNodeRect(anchor)
        : { x: 0, y: 0 };
    node.style.position = "absolute";
    node.style.boxSizing = "border-box";
    node.style.left = `${Math.round(rect.x - anchorRect.x)}px`;
    node.style.top = `${Math.round(rect.y - anchorRect.y)}px`;
    node.style.width = `${Math.max(MIN_SIZE, Math.round(rect.w))}px`;
    node.style.height = `${Math.max(MIN_SIZE, Math.round(rect.h))}px`;
  }

  function applyDirectGroupRects(startRects, startGroupRect, nextGroupRect, rectContexts = null) {
    const scaleX = startGroupRect.w ? nextGroupRect.w / startGroupRect.w : 1;
    const scaleY = startGroupRect.h ? nextGroupRect.h / startGroupRect.h : 1;

    for (const item of startRects) {
      const rect = item.rect;
      applyDirectRect(item.node, {
        x: nextGroupRect.x + (rect.x - startGroupRect.x) * scaleX,
        y: nextGroupRect.y + (rect.y - startGroupRect.y) * scaleY,
        w: Math.max(MIN_SIZE, rect.w * scaleX),
        h: Math.max(MIN_SIZE, rect.h * scaleY)
      }, rectContexts?.get(item.node));
    }
  }

  function applyDirectTransformRect(node, rect, context = null) {
    if (!node.dataset.chiseloBaseTransform) {
      node.dataset.chiseloBaseTransform = node.ownerDocument.defaultView.getComputedStyle(node).transform || "none";
      node.dataset.chiseloTranslateX = "0";
      node.dataset.chiseloTranslateY = "0";
      node.dataset.chiseloScaleX = "1";
      node.dataset.chiseloScaleY = "1";
    }

    const useCache = context?.canUseTransformCache && context.startRect;
    const currentRect = useCache ? null : directPreciseNodeRect(node);
    let tx = useCache
      ? context.translateX + (rect.x - context.startRect.x)
      : Number(node.dataset.chiseloTranslateX || 0) + (rect.x - currentRect.x);
    let ty = useCache
      ? context.translateY + (rect.y - context.startRect.y)
      : Number(node.dataset.chiseloTranslateY || 0) + (rect.y - currentRect.y);
    const baseTransform = useCache ? context.baseTransform : node.dataset.chiseloBaseTransform;
    const base = baseTransform === "none" ? "" : baseTransform;
    const baselineRect = useCache ? context.visualRect : currentRect;
    const sizeChanged = Math.abs(rect.w - baselineRect.w) > 1 || Math.abs(rect.h - baselineRect.h) > 1;
    const shouldScaleSize = sizeChanged;
    const scaleX = shouldScaleSize && baselineRect.w
      ? (useCache ? context.scaleX : Number(node.dataset.chiseloScaleX || 1)) * (rect.w / baselineRect.w)
      : Number(node.dataset.chiseloScaleX || context?.scaleX || 1);
    const scaleY = shouldScaleSize && baselineRect.h
      ? (useCache ? context.scaleY : Number(node.dataset.chiseloScaleY || 1)) * (rect.h / baselineRect.h)
      : Number(node.dataset.chiseloScaleY || context?.scaleY || 1);

    node.dataset.chiseloScaleX = String(clampNumber(scaleX, 0.05, 20));
    node.dataset.chiseloScaleY = String(clampNumber(scaleY, 0.05, 20));
    const scalePart = Math.abs(scaleX - 1) > 0.001 || Math.abs(scaleY - 1) > 0.001
      ? ` scale(${formatTransformNumber(scaleX)}, ${formatTransformNumber(scaleY)})`
      : "";
    const writeTransform = () => {
      node.style.transform = `translate(${Math.round(tx * 1000) / 1000}px, ${Math.round(ty * 1000) / 1000}px) ${base}${scalePart}`.trim();
    };
    writeTransform();
    // Keep the author's transform origin and compensate for it in visual
    // coordinates. Prefixing translate also preserves stylesheet transforms.
    const actual = node.getBoundingClientRect();
    const win = node.ownerDocument.defaultView;
    const correction = directTranslationInParent(node, rect.x - actual.left - win.scrollX, rect.y - actual.top - win.scrollY);
    tx += correction.x;
    ty += correction.y;
    writeTransform();
    node.dataset.chiseloTranslateX = String(tx);
    node.dataset.chiseloTranslateY = String(ty);
  }

  function directTranslationInParent(node, dx, dy) {
    const win = node.ownerDocument.defaultView;
    let matrix = new win.DOMMatrix();
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const transform = win.getComputedStyle(parent).transform;
      if (transform && transform !== "none") matrix = new win.DOMMatrix(transform).multiply(matrix);
    }
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 0.00001) return { x: 0, y: 0 };
    return { x: (matrix.d * dx - matrix.c * dy) / determinant, y: (matrix.a * dy - matrix.b * dx) / determinant };
  }

  function directNeedsTransformableDisplay(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
    const display = node.ownerDocument.defaultView.getComputedStyle(node).display;
    return display === "inline" && !node.matches("img,svg,video,canvas,iframe,input,textarea,select,object,embed");
  }

  function directShouldPreserveFlowSize(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE || node.matches?.("html,body")) return false;
    if (directGeometryLockedNode(node)) return true;
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (style.position === "absolute" || style.position === "fixed") return false;
    return true;
  }

  function directGeometryLockedNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE || !node.matches) return false;
    return node.matches("td,th,tr,thead,tbody,tfoot,caption")
      || Boolean(node.closest("td,th") && !node.matches("table"));
  }

  function directNodeAllowsGeometry(node) {
    return Boolean(node?.isConnected) && !isDirectRootNode(node)
      && !isDirectNonEditableElement(node) && !directGeometryLockedNode(node) && !directNeedsTransformableDisplay(node);
  }

  function directSelectionAllowsGeometry(nodes = directSelectionNodes()) {
    const selected = (nodes || []).filter((node) => node?.isConnected);
    return selected.length > 0 && selected.every(directNodeAllowsGeometry);
  }

  function directGeometryLockReason(node) {
    if (directNeedsTransformableDisplay(node)) return "行内文字保留原生断行；可改字和样式。移动或缩放请选中外层段落，避免把词句变成不可断行的方块。";
    if (!directGeometryLockedNode(node)) return null;
    return "这是表格内部对象。可改字、改样式或使用表格行列/单元格操作；移动位置请选中整张表，避免单元格文字被表格布局裁切。";
  }

  function directEditSafetyForNode(node, options = {}) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return {};

    const targetId = ensureDirectId(node);
    const imageReference = Boolean(options.imageReference);
    if (directNeedsTransformableDisplay(node)) {
      return {
        editSafetyLevel: "locked", editSafetyTitle: "行内文字",
        editSafetyDetail: directGeometryLockReason(node),
        editSafetyOperations: ["改字", "改样式", "选择父级"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: node.parentElement && !isDirectRootNode(node.parentElement) ? ensureDirectId(node.parentElement) : null
      };
    }
    if (imageReference) {
      return {
        editSafetyLevel: "caution",
        editSafetyTitle: "图片引用",
        editSafetyDetail: "这是 HTML 里的图片路径或占位，不是独立 <img> 图片节点；替换图片前请先确认源码位置。",
        editSafetyOperations: ["定位源码", "改路径", "插入真实图片"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: null
      };
    }

    if (directGeometryLockedNode(node)) {
      const table = node.closest("table");
      return {
        editSafetyLevel: "locked",
        editSafetyTitle: "表格内部对象",
        editSafetyDetail: directGeometryLockReason(node),
        editSafetyOperations: ["改字", "改样式", "单元格样式", "选择整表移动"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: table ? ensureDirectId(table) : null
      };
    }

    if (node.dataset.chiseloLocalFrameLocked === "true") {
      const overflowing = hasTextOverflow(node);
      return {
        editSafetyLevel: overflowing ? "danger" : "caution",
        editSafetyTitle: overflowing ? "文字超出固定外框" : "外框已固定",
        editSafetyDetail: "改字和样式保持当前外框；超出内容会裁切并进入预检。请缩短文字或调整字号；网格子项的轨道也会固定在当前尺寸。",
        editSafetyOperations: ["改字", "调整字号", "预检复核"],
        editSafetyTargetId: targetId, editSafetyContainerId: null
      };
    }

    const clipFrame = clippingFrameNodeFor(node, { includeScroll: true });
    if (clipFrame) {
      const frame = diagnosticFrameForClipNode(clipFrame);
      const rect = directNodeRect(node);
      const overflow = rectOverflowAmount(rect, frame);
      const containerId = ensureDirectId(clipFrame);
      if (overflow > 4) {
        return {
          editSafetyLevel: "danger",
          editSafetyTitle: "对象被父级裁剪",
          editSafetyDetail: `当前对象超出父级可视边界 ${Math.round(overflow)}px；拖动前先检查父容器 overflow，避免文字或色块被吃掉。`,
          editSafetyOperations: ["定位对象", "定位父容器", "调整父容器", "缩回边界内"],
          editSafetyTargetId: targetId,
          editSafetyContainerId: containerId
        };
      }

      if (hasContainerOverflowContent(clipFrame)) {
        return {
          editSafetyLevel: "caution",
          editSafetyTitle: "裁剪容器内对象",
          editSafetyDetail: "父级容器存在 overflow/滚动边界；移动内部对象后需要确认它仍在可视区域内。",
          editSafetyOperations: ["拖动后复核", "定位父容器", "检查边界"],
          editSafetyTargetId: targetId,
          editSafetyContainerId: containerId
        };
      }
    }

    const layoutSafety = directLayoutManagedSafetyForNode(node, targetId);
    if (layoutSafety) return layoutSafety;

    if (node.matches?.("table")) {
      return {
        editSafetyLevel: "caution",
        editSafetyTitle: "表格整体",
        editSafetyDetail: "整张表可移动和缩放；单元格内容建议在表格工具里改字、改样式，避免破坏行列结构。",
        editSafetyOperations: ["整体移动", "整体缩放", "改单元格", "导出后复核"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: null
      };
    }

    return {
      editSafetyLevel: "free",
      editSafetyTitle: "可自由精修",
      editSafetyDetail: "拖拽和缩放保留原有占位；改字、字号和边框会保护外框。主动修改间距、显示方式或父级布局仍可能改变文档流。",
      editSafetyOperations: ["拖拽", "缩放", "改字", "改样式"],
      editSafetyTargetId: targetId,
      editSafetyContainerId: null
    };
  }

  function directLayoutManagedSafetyForNode(node, targetId) {
    if (!node || node.matches?.("html,body")) return null;

    const win = node.ownerDocument.defaultView;
    const style = win.getComputedStyle(node);
    const parent = node.parentElement;
    const parentStyle = parent ? win.getComputedStyle(parent) : null;
    const parentDisplay = String(parentStyle?.display || "");
    const display = String(style.display || "");

    if (parentDisplay.includes("grid") || parentDisplay.includes("flex")) {
      const layoutLabel = parentDisplay.includes("grid") ? "grid 网格" : "flex 弹性";
      return {
        editSafetyLevel: "caution",
        editSafetyTitle: "布局托管对象",
        editSafetyDetail: `父级使用 ${layoutLabel} 布局；拖拽和缩放保留原有占位。改字或样式会保护当前外框，网格轨道会固定为当前尺寸；请复核溢出和其他预览宽度。`,
        editSafetyOperations: ["改字", "改样式", "选父容器", "多宽度复核"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: parent ? ensureDirectId(parent) : null
      };
    }

    if (style.position === "sticky") {
      return {
        editSafetyLevel: "caution",
        editSafetyTitle: "粘性定位对象",
        editSafetyDetail: "该对象带 sticky 定位；移动后请检查滚动状态和导出位置。",
        editSafetyOperations: ["谨慎移动", "检查滚动", "导出复核"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: parent ? ensureDirectId(parent) : null
      };
    }

    if (display.includes("table")) {
      return {
        editSafetyLevel: "caution",
        editSafetyTitle: "表格布局对象",
        editSafetyDetail: "该对象由表格显示规则管理；优先改文字和样式，移动前确认父级布局。",
        editSafetyOperations: ["改字", "改样式", "选父级"],
        editSafetyTargetId: targetId,
        editSafetyContainerId: parent ? ensureDirectId(parent) : null
      };
    }

    return null;
  }

  function positionedAncestor(node) {
    const doc = node.ownerDocument;
    let parent = node.parentElement;
    while (parent && parent !== doc.body && parent !== doc.documentElement) {
      const style = doc.defaultView.getComputedStyle(parent);
      if (style.position !== "static") return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  function snapDirectRect(inputRect, activeNode, cachedCandidates = null) {
    const rect = { ...inputRect };
    const guides = [];
    const activeNodes = activeNode instanceof Set ? activeNode : new Set(activeNode ? [activeNode] : []);
    const candidates = cachedCandidates || buildDirectSnapCandidates(activeNodes);
    const xCandidates = candidates.x;
    const yCandidates = candidates.y;

    const xEdges = [
      { value: () => rect.x, apply: (value) => { rect.x = value; } },
      { value: () => rect.x + rect.w / 2, apply: (value) => { rect.x = value - rect.w / 2; } },
      { value: () => rect.x + rect.w, apply: (value) => { rect.x = value - rect.w; } }
    ];
    const yEdges = [
      { value: () => rect.y, apply: (value) => { rect.y = value; } },
      { value: () => rect.y + rect.h / 2, apply: (value) => { rect.y = value - rect.h / 2; } },
      { value: () => rect.y + rect.h, apply: (value) => { rect.y = value - rect.h; } }
    ];

    const xSnap = bestSnap(xEdges, xCandidates);
    if (xSnap) {
      xSnap.edge.apply(xSnap.candidate.value);
      guides.push({ axis: "x", value: xSnap.candidate.value, label: xSnap.candidate.label });
    }

    const ySnap = bestSnap(yEdges, yCandidates);
    if (ySnap) {
      ySnap.edge.apply(ySnap.candidate.value);
      guides.push({ axis: "y", value: ySnap.candidate.value, label: ySnap.candidate.label });
    }

    rect.x = Math.round(rect.x);
    rect.y = Math.round(rect.y);
    rect.w = Math.round(rect.w);
    rect.h = Math.round(rect.h);
    return { rect, guides };
  }

  function isDirectNodeVisible(node) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return isVisibleStyle(style) && rect.width > 3 && rect.height > 3;
  }

  function beginDirectTextEdit(node) {
    if (!node || !directNodeAllowsTextEdit(node)) return null;
    finishActiveDirectTextEdit({ defer: false });
    pendingDirectTextEditNode = null;
    selectDirectNode(node);
    activeDirectTextEditNode = node;
    const unlockTypography = lockDirectEditTypography(node);
    markDirectEditAttribute(node, "contenteditable", "data-chiselo-edit-contenteditable");
    markDirectEditAttribute(node, "spellcheck", "data-chiselo-edit-spellcheck");
    node.setAttribute("contenteditable", "true");
    node.setAttribute("spellcheck", "true");
    node.focus();
    directTextEditSelectionRect = directNodeRect(node);
    updateSelectionBox();

    selectDirectTextContents(node);
    node.ownerDocument.defaultView.requestAnimationFrame(() => selectDirectTextContents(node));
    setTimeout(() => {
      if (node.isConnected && node.getAttribute("contenteditable") === "true") {
        selectDirectTextContents(node);
      }
    }, 80);

    let didFinish = false;
    let didPushHistory = false;
    const handleBeforeInput = () => {
      if (didPushHistory) return;
      didPushHistory = true;
      pushHistory({ label: "修改文字" });
      lockDirectLocalEditFrame(node);
    };
    node.addEventListener("beforeinput", handleBeforeInput);
    const finish = (options = {}) => {
      if (didFinish) return;
      didFinish = true;
      pendingDirectTextEditNode = null;
      if (activeDirectTextEditFinish === finish) activeDirectTextEditFinish = null;
      node.removeEventListener("blur", finish);
      node.removeEventListener("keydown", handleEditingKeydown);
      node.removeEventListener("beforeinput", handleBeforeInput);
      const complete = () => {
        if (activeDirectTextEditNode === node) activeDirectTextEditNode = null;
        restoreDirectEditAttribute(node, "contenteditable", "data-chiselo-edit-contenteditable");
        restoreDirectEditAttribute(node, "spellcheck", "data-chiselo-edit-spellcheck");
        unlockTypography();
        clearDirectNativeSelection(node.ownerDocument);
        if (node.isConnected) {
          scheduleHTMLTreeChanged();
          scheduleHTMLDiagnosticsChanged();
          directTextEditSelectionRect = null;
          scheduleDirectLayoutRefresh();
        } else {
          directTextEditSelectionRect = null;
        }
        postSelectionChanged();
      };
      if (options.defer === false) complete();
      else setTimeout(complete, 0);
    };

    const handleEditingKeydown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        finish();
      }
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
      }
    };

    node.addEventListener("blur", finish);
    node.addEventListener("keydown", handleEditingKeydown);
    activeDirectTextEditFinish = finish;
    postSelectionChanged();
    return node;
  }

  function finishActiveDirectTextEdit(options = {}) {
    if (activeDirectTextEditFinish) {
      activeDirectTextEditFinish(options);
      return true;
    }

    pendingDirectTextEditNode = null;
    const node = activeDirectTextEditNode;
    activeDirectTextEditNode = null;
    if (node?.isConnected) {
      node.blur?.();
      clearDirectNativeSelection(node.ownerDocument);
      postSelectionChanged();
      return true;
    }
    return false;
  }

  function clearDirectNativeSelection(doc) {
    const selection = doc?.defaultView?.getSelection?.();
    if (selection?.removeAllRanges) selection.removeAllRanges();
  }

  function markDirectEditAttribute(node, attributeName, markerName) {
    if (node.hasAttribute(markerName)) return;
    const previousValue = node.hasAttribute(attributeName)
      ? node.getAttribute(attributeName)
      : DIRECT_EDIT_MISSING_ATTR;
    node.setAttribute(markerName, previousValue ?? "");
  }

  function restoreDirectEditAttribute(node, attributeName, markerName) {
    if (!node.hasAttribute(markerName)) {
      node.removeAttribute(attributeName);
      return;
    }

    const previousValue = node.getAttribute(markerName);
    node.removeAttribute(markerName);
    if (previousValue === DIRECT_EDIT_MISSING_ATTR) {
      node.removeAttribute(attributeName);
    } else {
      node.setAttribute(attributeName, previousValue ?? "");
    }
  }

  function scheduleDirectTextEdit(node) {
    pendingDirectTextEditNode = node;
    setTimeout(() => {
      if (pendingDirectTextEditNode !== node) return;
      pendingDirectTextEditNode = null;
      if (node?.isConnected) beginDirectTextEdit(node);
    }, 35);
  }

  function selectDirectTextContents(node) {
    const selection = node.ownerDocument.defaultView.getSelection();
    const range = node.ownerDocument.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function updateDirectElement(nextElement) {
    const nodes = directSelectionNodes();
    if (nodes.length > 1) {
      updateDirectGroupElement(nodes, nextElement);
      return;
    }

    if (!directSelectedNode || !directSelectedNode.isConnected) return;
    const styleTarget = directStylesheetWriteTarget(directSelectedNode, nextElement.style || {});
    pushHistory({ label: "调整对象", coalesceKey: directHistoryCoalesceKey("direct-update", nodes), interval: 800 });
    withSuppressedDirectMutationRefresh(() => {
      if (directEditCanAffectLocalFrame(directSelectedNode, nextElement)) {
        lockDirectLocalEditFrame(directSelectedNode, { styleTarget });
      }
      if (directNodeAllowsGeometry(directSelectedNode)) {
        const nextRect = directElementUpdateRect(directSelectedNode, nextElement);
        if (nextRect) {
          applyDirectRect(directSelectedNode, nextRect);
        }
      }
      const textChanged = applyDirectTextContent(directSelectedNode, nextElement);
      applyDirectStyle(directSelectedNode, nextElement.style || {}, styleTarget);
      applyDirectImageMetadata(directSelectedNode, nextElement);
      if (textChanged) scheduleHTMLTreeChanged();
    });
    updateSelectionBox();
    updateDirectSelectionPayloadCache(nextElement);
    postSelectionChanged();
  }

  function updateDirectGroupElement(nodes, nextElement) {
    if (!nodes.length) return;
    if (!directSelectionAllowsGeometry(nodes)) return;
    clearDirectSelectionPayloadCache();

    pushHistory({ label: "调整对象组", coalesceKey: directHistoryCoalesceKey("direct-group-update", nodes), interval: 800 });
    const currentRect = directNodesBounds(nodes);
    const nextRect = {
      x: Number.isFinite(nextElement.x) ? nextElement.x : currentRect.x,
      y: Number.isFinite(nextElement.y) ? nextElement.y : currentRect.y,
      w: Number.isFinite(nextElement.w) ? nextElement.w : currentRect.w,
      h: Number.isFinite(nextElement.h) ? nextElement.h : currentRect.h
    };
    if (directRectChanged(currentRect, nextRect)) {
      const startRects = nodes.map((node) => ({ node, rect: directNodeRect(node) }));
      withSuppressedDirectMutationRefresh(() => {
        applyDirectGroupRects(startRects, currentRect, nextRect);
      });
    }

    if (nextElement.style) {
      withSuppressedDirectMutationRefresh(() => {
        for (const node of nodes) {
          if (directEditCanAffectLocalFrame(node, nextElement)) lockDirectLocalEditFrame(node);
          applyDirectStyle(node, nextElement.style);
        }
      });
    }

    updateSelectionBox();
    postSelectionChanged();
  }

  function directElementUpdateRect(node, nextElement) {
    if (!node || !nextElement) return null;
    if (!directNodeAllowsGeometry(node)) return null;
    const hasGeometryInput = ["x", "y", "w", "h"].some((key) => Number.isFinite(Number(nextElement[key])));
    if (!hasGeometryInput) return null;
    const currentRect = directNodeRect(node);
    const nextRect = {
      x: Number.isFinite(Number(nextElement.x)) ? Number(nextElement.x) : currentRect.x,
      y: Number.isFinite(Number(nextElement.y)) ? Number(nextElement.y) : currentRect.y,
      w: Number.isFinite(Number(nextElement.w)) ? Number(nextElement.w) : currentRect.w,
      h: Number.isFinite(Number(nextElement.h)) ? Number(nextElement.h) : currentRect.h
    };
    return directRectChanged(currentRect, nextRect) ? nextRect : null;
  }

  function applyDirectTextContent(node, nextElement) {
    if (!node || !nextElement || typeof nextElement.text !== "string") return false;
    if (nextElement.text === normalizedText(node)) return false;
    node.textContent = nextElement.text;
    return true;
  }

  function applyDirectStyle(node, style, preferredStyleTarget = null) {
    const styleTarget = preferredStyleTarget || directStylesheetWriteTarget(node, style);
    const targetStyle = styleTarget?.style || node.style;
    if (styleTarget?.style) {
      markDirectStylesheetDirty(styleTarget.sheetInfo);
      directStylesheetWritebackCount += 1;
    }

    if (style.fontFamily) targetStyle.fontFamily = style.fontFamily;
    if (Number.isFinite(style.fontSize)) targetStyle.fontSize = `${style.fontSize}px`;
    if (Number.isFinite(style.fontWeight)) targetStyle.fontWeight = `${style.fontWeight}`;
    if (Number.isFinite(style.lineHeight)) targetStyle.lineHeight = `${style.lineHeight}`;
    if (style.color) targetStyle.color = style.color;
    if (style.textAlign) targetStyle.textAlign = style.textAlign;
    if (style.fill) targetStyle.background = style.fill;

    if (Number.isFinite(style.strokeWidth)) {
      const color = style.stroke || node.ownerDocument.defaultView.getComputedStyle(node).borderTopColor || "transparent";
      targetStyle.border = `${Math.max(0, style.strokeWidth)}px solid ${color}`;
    } else if (style.stroke) {
      targetStyle.borderColor = style.stroke;
    }

    if (Number.isFinite(style.radius)) targetStyle.borderRadius = `${Math.max(0, style.radius)}px`;
    if (style.shadow) targetStyle.boxShadow = shadowValue(style.shadow);

    if (style.objectFit) {
      const image = node.matches?.("img") ? node : node.querySelector?.("img");
      if (image) {
        const imageTarget = directStylesheetWriteTarget(image, { objectFit: style.objectFit });
        if (imageTarget?.style) {
          markDirectStylesheetDirty(imageTarget.sheetInfo);
          directStylesheetWritebackCount += 1;
        }
        (imageTarget?.style || image.style).objectFit = objectFitValue(style.objectFit, "cover");
      }
    }

    // Box model
    if (Number.isFinite(style.paddingTop)) targetStyle.paddingTop = `${Math.max(0, style.paddingTop)}px`;
    if (Number.isFinite(style.paddingRight)) targetStyle.paddingRight = `${Math.max(0, style.paddingRight)}px`;
    if (Number.isFinite(style.paddingBottom)) targetStyle.paddingBottom = `${Math.max(0, style.paddingBottom)}px`;
    if (Number.isFinite(style.paddingLeft)) targetStyle.paddingLeft = `${Math.max(0, style.paddingLeft)}px`;
    if (Number.isFinite(style.marginTop)) targetStyle.marginTop = `${style.marginTop}px`;
    if (Number.isFinite(style.marginRight)) targetStyle.marginRight = `${style.marginRight}px`;
    if (Number.isFinite(style.marginBottom)) targetStyle.marginBottom = `${style.marginBottom}px`;
    if (Number.isFinite(style.marginLeft)) targetStyle.marginLeft = `${style.marginLeft}px`;

    // Layout
    if (style.display) targetStyle.display = style.display;
    if (style.flexDirection) targetStyle.flexDirection = style.flexDirection;
    if (style.justifyContent) targetStyle.justifyContent = style.justifyContent;
    if (style.alignItems) targetStyle.alignItems = style.alignItems;
    if (Number.isFinite(style.gap)) targetStyle.gap = `${Math.max(0, style.gap)}px`;
    if (style.flexWrap) targetStyle.flexWrap = style.flexWrap;

    // Position & misc
    if (style.position) targetStyle.position = style.position;
    if (style.overflow) targetStyle.overflow = style.overflow;
    if (Number.isFinite(style.opacity)) targetStyle.opacity = `${Math.max(0, Math.min(1, style.opacity))}`;
    if (Number.isFinite(style.letterSpacing)) targetStyle.letterSpacing = `${style.letterSpacing}px`;
    if (style.textDecoration) targetStyle.textDecoration = style.textDecoration;
    if (style.textTransform) targetStyle.textTransform = style.textTransform;
    if (style.whiteSpace) targetStyle.whiteSpace = style.whiteSpace;
  }

  function directStylesheetWriteTarget(node, style) {
    if (!node || !style || !shouldPreferStylesheetWriteback(node, style)) return null;
    const match = uniqueDirectStylesheetRule(node);
    return match ? {
      style: match.rule.style,
      selector: match.selector,
      sheetInfo: match.sheetInfo
    } : null;
  }

  function directStyleWritebackPreview(node) {
    if (!node || !node.isConnected) return {};
    if (node.getAttribute("style")) {
      return {
        writebackKind: "inline-style",
        writebackLabel: "inline style",
        writebackTarget: "style",
        writebackDetail: "当前对象已有 inline style，样式修改会继续写在该对象上。",
        writebackSourceKind: "inline-style",
        writebackSourceLabel: "当前对象",
        writebackSourceURL: "",
        writebackRuleSnippet: "",
        writebackRuleLine: null
      };
    }

    const match = uniqueDirectStylesheetRule(node);
    if (match?.selector) {
      const selector = match.selector;
      const detail = match.sheetInfo.ownerKind === "linked-local"
        ? `安全样式修改会优先写回本地 CSS 文件 ${match.sheetInfo.label} 的规则 ${selector}。`
        : `安全样式修改会优先写回本地 CSS 规则 ${selector}。`;
      const locator = directStylesheetRuleLocator(match);
      const matchSummary = stylesheetRuleMatchSummary(node.ownerDocument, selector);
      return {
        writebackKind: "stylesheet-rule",
        writebackLabel: "CSS 规则",
        writebackTarget: selector,
        writebackDetail: detail,
        writebackSourceKind: match.sheetInfo.ownerKind,
        writebackSourceLabel: match.sheetInfo.label || "",
        writebackSourceURL: locator.sourceURL,
        writebackRuleSnippet: locator.ruleSnippet,
        writebackRuleLine: locator.ruleLine,
        writebackMatchSummary: matchSummary
      };
    }

    const classCount = node.classList?.length || 0;
    const id = node.getAttribute("id") || "";
    return {
      writebackKind: "inline-style",
      writebackLabel: "inline style",
      writebackTarget: "style",
      writebackSourceKind: "inline-style",
      writebackSourceLabel: "当前对象",
      writebackSourceURL: "",
      writebackRuleSnippet: "",
      writebackRuleLine: null,
      writebackDetail: classCount > 0 || id
        ? "未找到只命中当前对象的本地 CSS 规则，样式修改会写在对象 inline style 上，避免误改同类对象。"
        : "当前对象没有稳定的唯一 CSS 规则，样式修改会写在对象 inline style 上。"
    };
  }

  function directStylesheetRuleLocator(match) {
    const ruleSnippet = stylesheetRuleSnippet(match);
    const sourceText = stylesheetRuleSourceText(match);
    const ruleLine = stylesheetRuleLineNumber(sourceText, ruleSnippet, match.selector);
    return {
      sourceURL: match.sheetInfo?.ownerKind === "linked-local" ? (match.sheetInfo.fileURL || "") : "",
      ruleSnippet,
      ruleLine
    };
  }

  function stylesheetRuleSnippet(match) {
    const selector = String(match?.selector || "").trim();
    const styleText = String(match?.rule?.style?.cssText || "").trim();
    if (!selector || !styleText) return "";
    return `${selector} { ${styleText} }`;
  }

  function stylesheetRuleSourceText(match) {
    const ownerNode = match?.rule?.parentStyleSheet?.ownerNode;
    return String(ownerNode?.textContent || "");
  }

  function stylesheetRuleLineNumber(sourceText, ruleSnippet, selector) {
    const source = String(sourceText || "");
    if (!source) return null;
    const preferredNeedle = String(ruleSnippet || "").trim();
    const fallbackNeedle = String(selector || "").trim();
    const needle = preferredNeedle && source.includes(preferredNeedle)
      ? preferredNeedle
      : (fallbackNeedle && source.includes(fallbackNeedle) ? fallbackNeedle : "");
    if (!needle) return null;
    const index = source.indexOf(needle);
    if (index < 0) return null;
    return source.slice(0, index).split(/\r\n|\r|\n/).length;
  }

  function stylesheetRuleMatchSummary(doc, selector) {
    try {
      const nodes = [...doc.querySelectorAll(selector)]
        .filter((node) => node?.nodeType === Node.ELEMENT_NODE)
        .filter((node) => !isDirectNonEditableElement(node))
        .filter((node) => isDirectNodeVisible(node));
      return {
        selector,
        count: nodes.length,
        items: nodes.slice(0, 8).map((node) => directSourceNodeItem(node, 0))
      };
    } catch {
      return {
        selector,
        count: 0,
        items: []
      };
    }
  }

  function shouldPreferStylesheetWriteback(node, style) {
    if (node.getAttribute("style")) return false;
    if (styleHasLayoutWrite(style)) return false;
    const keys = Object.keys(style).filter((key) => style[key] !== undefined && style[key] !== null && style[key] !== "");
    return keys.length > 0 && keys.every((key) => DIRECT_STYLESHEET_STYLE_KEYS.has(key));
  }

  function styleHasLayoutWrite(style) {
    return ["x", "y", "w", "h", "rotation"].some((key) => style[key] !== undefined);
  }

  function uniqueDirectStylesheetRule(node) {
    const matches = [];
    for (const entry of localDirectStyleRules(node.ownerDocument)) {
      const selector = String(entry.selector || "").trim();
      if (!isSafeDirectStylesheetSelector(selector)) continue;
      if (!directRuleUniquelyTargetsNode(node, selector)) continue;
      matches.push({
        rule: entry.rule,
        selector,
        sheetInfo: entry.sheetInfo
      });
    }

    return matches.length === 1 && window.ChiseloCSSWriteback.canWrite(matches[0].rule) ? matches[0] : null;
  }

  function isSafeDirectStylesheetSelector(selector) {
    if (!selector || selector.includes(",")) return false;
    if (/[+~]/.test(selector)) return false;
    if (selector.includes("[") || selector.includes("]")) return false;
    if (/::?/.test(selector)) return false;
    if (selector.length > 140) return false;
    return /^[#.a-zA-Z0-9_\-\s>]+$/.test(selector);
  }

  function directRuleUniquelyTargetsNode(node, selector) {
    try {
      if (!node.matches(selector)) return false;
      const matches = [...node.ownerDocument.querySelectorAll(selector)];
      if (matches.length !== 1 || matches[0] !== node) return false;
      if (selector.startsWith("#") && !selector.includes(" ")) return node.id && selector === `#${cssEscape(node.id)}`;
      if (selector.startsWith(".") && !selector.includes(" ") && !selector.includes(">")) {
        const className = selector.slice(1);
        return [...node.classList || []].some((name) => selector === `.${cssEscape(name)}` && className === cssEscape(name));
      }
      return true;
    } catch {
      return false;
    }
  }

  function localDirectStyleRules(doc) {
    const output = [];
    let inlineStyleIndex = 0;
    for (const sheet of doc.styleSheets || []) {
      const sheetInfo = directEditableStylesheetInfo(sheet, inlineStyleIndex);
      if (!sheetInfo) continue;
      if (sheetInfo.ownerKind === "inline-style") inlineStyleIndex += 1;
      collectDirectStyleRules(sheet, output, sheetInfo);
    }
    return output;
  }

  function isTrustedDirectMirror(node) {
    return Boolean(
      directIntegrityToken
      && node?.hasAttribute?.("data-chiselo-linked-stylesheet-file")
      && node.getAttribute("data-chiselo-integrity") === directIntegrityToken
    );
  }

  function isWritableDirectMirror(node) {
    return isTrustedDirectMirror(node) && node.getAttribute("data-chiselo-css-writeback") === "true";
  }

  function directEditableStylesheetInfo(sheet, inlineStyleIndex = 0) {
    const ownerNode = sheet?.ownerNode;
    const tagName = ownerNode?.tagName?.toLowerCase?.() || "";
    if (ownerNode?.hasAttribute?.("data-chiselo-style")) return null;
    if (ownerNode && tagName === "style") {
      const mirroredFileURL = String(ownerNode.getAttribute("data-chiselo-linked-stylesheet-file") || "").trim();
      if (mirroredFileURL && isTrustedDirectMirror(ownerNode)) {
        if (!isWritableDirectMirror(ownerNode)) return null;
        const href = String(ownerNode.getAttribute("data-chiselo-linked-stylesheet") || "").trim();
        return {
          key: `link:${mirroredFileURL}`,
          ownerKind: "linked-local",
          href,
          fileURL: mirroredFileURL,
          label: href || mirroredFileURL
        };
      }
      return {
        key: `style:${inlineStyleIndex + 1}`,
        ownerKind: "inline-style",
        href: "",
        fileURL: "",
        label: `<style #${inlineStyleIndex + 1}>`
      };
    }
    return null;
  }

  function markDirectStylesheetDirty(sheetInfo) {
    if (sheetInfo?.key) {
      directDirtyStylesheetKeys.add(sheetInfo.key);
    }
  }

  function collectDirectStyleRules(container, output, sheetInfo) {
    let rules = [];
    try {
      rules = [...(container.cssRules || [])];
    } catch {
      return;
    }
    for (const rule of rules) {
      if (rule.type === CSSRule.STYLE_RULE) {
        output.push({
          rule,
          selector: String(rule.selectorText || "").trim(),
          sheetInfo
        });
      }
    }
  }

  function localLinkedDirectStylesheets(doc) {
    const output = [];
    const seen = new Set();
    let inlineStyleIndex = 0;
    for (const sheet of doc.styleSheets || []) {
      const sheetInfo = directEditableStylesheetInfo(sheet, inlineStyleIndex);
      if (!sheetInfo) continue;
      if (sheetInfo.ownerKind === "inline-style") {
        inlineStyleIndex += 1;
        continue;
      }
      if (!directDirtyStylesheetKeys.has(sheetInfo.key)) continue;
      const cssText = window.ChiseloCSSWriteback.sourceText(sheet);
      if (!cssText || !sheetInfo.fileURL || seen.has(sheetInfo.fileURL)) continue;
      seen.add(sheetInfo.fileURL);
      output.push({ sheetInfo, cssText });
    }
    return output;
  }

  function applyDirectImageMetadata(node, nextElement) {
    const image = selectedImageNodeFor(node);
    if (!image) return;
    if (typeof nextElement.imageSource === "string") window.ChiseloRuntimeSafety.setURLAttribute(image, "src", nextElement.imageSource);
    if (typeof nextElement.imageAlt === "string") image.setAttribute("alt", nextElement.imageAlt);
  }

  function findDirectNodeByVisualChangeKey(key, entry = null) {
    const doc = directFrame?.contentDocument;
    if (!doc || !key) return null;

    if (entry?.elementId) {
      const byId = doc.querySelector(`[data-chiselo-id="${cssEscape(entry.elementId)}"]`);
      if (byId) return byId;
    }

    for (const node of diagnosticLayoutNodes(doc)) {
      if (directVisualSnapshotKey(node) === key) return node;
    }

    return null;
  }

  function prepareDeletedDirectNodeRestore(entry) {
    const doc = directFrame?.contentDocument;
    if (!doc || !entry?.outerHTML || !entry.parentKey) return null;

    const parent = findDirectNodeByVisualChangeKey(entry.parentKey);
    if (!parent || !parent.isConnected) return null;

    const template = doc.createElement("template");
    template.innerHTML = String(entry.outerHTML || "").trim();
    const restored = template.content.firstElementChild;
    if (!restored) return null;

    const nextSibling = entry.nextSiblingKey ? findDirectNodeByVisualChangeKey(entry.nextSiblingKey) : null;
    const previousSibling = entry.previousSiblingKey ? findDirectNodeByVisualChangeKey(entry.previousSiblingKey) : null;

    return { parent, restored, nextSibling, previousSibling };
  }

  function commitDeletedDirectNodeRestore(restore) {
    if (!restore?.parent || !restore.restored) return null;
    const { parent, restored, nextSibling, previousSibling } = restore;
    prepareDirectSubtree(restored);

    if (nextSibling && nextSibling.parentElement === parent) {
      parent.insertBefore(restored, nextSibling);
    } else if (previousSibling && previousSibling.parentElement === parent) {
      previousSibling.insertAdjacentElement("afterend", restored);
    } else {
      parent.appendChild(restored);
    }

    return restored;
  }

  function restoreDirectStyleAttribute(node, styleAttr) {
    if (!node) return;
    if (styleAttr) {
      node.setAttribute("style", styleAttr);
    } else {
      node.removeAttribute("style");
    }
    delete node.dataset.chiseloBaseTransform;
    delete node.dataset.chiseloTranslateX;
    delete node.dataset.chiseloTranslateY;
    delete node.dataset.chiseloLocalFrameLocked;
  }

  function revertVisualChange(changeKey) {
    if (editorMode !== "html" || !directVisualBaseline?.entries || !changeKey) {
      return { ok: false, reason: "没有可回退的 HTML 视觉基线。" };
    }

    const doc = directFrame?.contentDocument;
    if (!doc) return { ok: false, reason: "当前 HTML 文档不可用。" };

    const key = String(changeKey);
    const current = captureDirectVisualSnapshot(doc);
    const before = directVisualBaseline.entries.get(key) || null;
    const after = current.entries.get(key) || null;
    const kind = before && after ? visualEntryChangeKind(before, after) : before ? "删除对象" : after ? "新增对象" : null;
    if (!kind) {
      return { ok: false, reason: "这处变化已经不存在。" };
    }

    const revertInfo = visualChangeRevertInfo(kind, before, after);
    if (!revertInfo.canRevert) {
      return { ok: false, reason: revertInfo.reason || "这处变化不能安全一键回退。" };
    }

    const node = kind === "删除对象" ? null : findDirectNodeByVisualChangeKey(key, after || before);
    if (kind !== "删除对象" && !node) {
      return { ok: false, reason: "未找到当前对象，请刷新预检后再试。" };
    }

    const deletedRestore = kind === "删除对象" ? prepareDeletedDirectNodeRestore(before) : null;
    if (kind === "删除对象" && !deletedRestore) {
      return { ok: false, reason: "原父级位置已变化，无法安全恢复此删除对象。" };
    }

    const shouldRestoreStylesheetRule = (kind === "文字" && visualChangeIsLocalFrameStabilityOnly(before, after))
      || kind === "位置/尺寸"
      || kind === "样式";
    const hasBaselineStylesheetRule = Boolean(before?.stylesheetRule?.selector);
    const stylesheetMatch = shouldRestoreStylesheetRule && hasBaselineStylesheetRule
      ? uniqueDirectStylesheetRule(node)
      : null;
    if (shouldRestoreStylesheetRule && hasBaselineStylesheetRule && !stylesheetMatch) {
      return { ok: false, reason: "样式表规则已变化或不再唯一命中当前对象，未自动回退。" };
    }
    const image = kind === "图片"
      ? (node.matches?.("img") ? node : node.querySelector?.("img"))
      : null;
    if (kind === "图片" && !image) {
      return { ok: false, reason: "当前对象不是可回退图片。" };
    }

    pushHistory({ label: "回退视觉变更" });

    if (!before && after) {
      const parent = node.parentElement;
      node.remove();
      if (parent) {
        selectDirectNode(parent === doc.body ? doc.body : parent);
      } else {
        setDirectSelection([], null);
      }
    } else if (kind === "删除对象") {
      const restoredDeletedNode = commitDeletedDirectNodeRestore(deletedRestore);
      if (!restoredDeletedNode) {
        return { ok: false, reason: "原父级位置已变化，无法安全恢复此删除对象。" };
      }
      selectDirectNode(restoredDeletedNode);
    } else if (kind === "文字") {
      node.textContent = before.text || "";
      if (visualChangeIsLocalFrameStabilityOnly(before, after)) {
        if (before.styleAttr !== after.styleAttr) {
          restoreDirectStyleAttribute(node, before.styleAttr || "");
        }
        if (visualStylesheetRuleDiffers(before, after) && !restoreDirectStylesheetRule(stylesheetMatch, before)) {
          return { ok: false, reason: "局部尺寸保护对应的样式表规则已变化，未自动回退。" };
        }
        delete node.dataset.chiseloLocalFrameLocked;
      }
      selectDirectNode(node);
    } else if (kind === "图片") {
      window.ChiseloRuntimeSafety.setURLAttribute(image, "src", before.imageSource || "");
      selectDirectNode(image);
      settleDirectImageNode(image);
    } else if (kind === "位置/尺寸" || kind === "样式") {
      if (before.styleAttr !== after.styleAttr) {
        restoreDirectStyleAttribute(node, before.styleAttr || "");
      }
      if (visualStylesheetRuleDiffers(before, after)) {
        restoreDirectStylesheetRule(stylesheetMatch, before);
      }
      selectDirectNode(node);
    }

    updateSelectionBox();
    scheduleDirectLayoutRefresh();
    scheduleHTMLTreeChanged();
    scheduleHTMLDiagnosticsChanged();
    postSelectionChanged({ immediate: true });
    return { ok: true, elementId: selectedId, kind };
  }

  function directVisualStylesheetRuleSnapshot(node) {
    const match = uniqueDirectStylesheetRule(node);
    if (!match?.rule?.style) return null;
    return {
      selector: match.selector,
      styleText: match.rule.style.cssText || "",
      sourceLabel: match.sheetInfo?.label || ""
    };
  }

  function visualStylesheetRuleDiffers(before, after) {
    const beforeRule = before?.stylesheetRule;
    const afterRule = after?.stylesheetRule;
    return Boolean(
      beforeRule?.selector
      && afterRule?.selector
      && beforeRule.selector === afterRule.selector
      && String(beforeRule.styleText || "") !== String(afterRule.styleText || "")
    );
  }

  function restoreDirectStylesheetRule(match, before) {
    if (!match?.rule?.style || !before?.stylesheetRule?.selector || match.selector !== before.stylesheetRule.selector) {
      return false;
    }
    match.rule.style.cssText = before.stylesheetRule.styleText || "";
    markDirectStylesheetDirty(match.sheetInfo);
    directStylesheetWritebackCount += 1;
    return true;
  }

  function nextFrame() {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      requestAnimationFrame(finish);
      setTimeout(finish, 50);
    });
  }

  function waitForImageReady(image, timeout = 700) {
    if (!image || !image.isConnected) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const cleanup = () => {
        image.removeEventListener("load", finish);
        image.removeEventListener("error", finish);
        if (timer) clearTimeout(timer);
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      if (image.complete) {
        queueMicrotask(finish);
      } else {
        image.addEventListener("load", finish, { once: true });
        image.addEventListener("error", finish, { once: true });
        timer = setTimeout(finish, timeout);
      }
    });
  }

  async function settleDirectImageNode(image) {
    if (editorMode !== "html" || !image || !image.isConnected) return null;
    await waitForImageReady(image);
    await nextFrame();
    await nextFrame();
    if (!image.isConnected) return null;

    scheduleDirectLayoutRefresh();
    scheduleHTMLTreeChanged();
    scheduleHTMLDiagnosticsChanged();

    clearDirectSelectionPayloadCache();
    if (isDirectSelected(image)) {
      updateSelectionBox();
      postSelectionChanged();
    }

    return isDirectSelected(image) ? selectedElement() : directElementPayloadForNode(image, directNodeRect(image));
  }

  function replaceSelectedImageSrc(src) {
    if (editorMode !== "html" || !directSelectedNode) return null;
    const image = selectedImageNode();
    if (!image) return null;

    pushHistory({ label: "替换图片" });
    window.ChiseloRuntimeSafety.setURLAttribute(image, "src", src);
    clearDirectSelectionPayloadCache();
    selectDirectNode(image);
    scheduleHTMLTreeChanged();
    postSelectionChanged();
    const result = selectedElement();
    settleDirectImageNode(image);
    return result;
  }

  function replaceSelectedImageFromBase64(mimeType, base64) {
    if (!mimeType || !base64) return null;
    return replaceSelectedImageSrc(`data:${mimeType};base64,${base64}`);
  }

  function settleSelectedImage() {
    return settleDirectImageNode(selectedImageNode());
  }

  function selectedImageNode() {
    return selectedImageNodeFor(directSelectedNode);
  }

  function styleSelectedImage(style) {
    const image = selectedImageNode();
    if (!image) return null;
    pushHistory({ label: "调整图片" });
    image.style.width = "100%";
    image.style.height = "100%";
    image.style.objectFit = objectFitValue(style.objectFit, "contain");
    if (style.shadow) image.style.boxShadow = shadowValue(style.shadow);
    selectDirectNode(image);
    scheduleHTMLTreeChanged();
    postSelectionChanged();
    return selectedElement();
  }

  function tableAddRowAfter() {
    const context = directTableContext();
    if (!context?.row) return null;

    pushHistory({ label: "添加表格行" });
    const row = cloneTableRow(context);
    context.row.insertAdjacentElement("afterend", row);
    const target = row.cells[Math.min(context.columnIndex, Math.max(0, row.cells.length - 1))] || row;
    selectDirectNode(target);
    scheduleHTMLTreeChanged();
    return selectedElement();
  }

  function tableDeleteRow() {
    const context = directTableContext();
    if (!context?.row || context.rows.length <= 1) return null;

    pushHistory({ label: "删除表格行" });
    const currentIndex = context.rows.indexOf(context.row);
    const targetRow = context.rows[currentIndex + 1] || context.rows[currentIndex - 1] || null;
    context.row.remove();
    if (targetRow?.isConnected) {
      selectDirectNode(targetRow.cells[Math.min(context.columnIndex, Math.max(0, targetRow.cells.length - 1))] || targetRow);
    } else {
      directSelectedNode = null;
      selectedId = null;
      updateSelectionBox();
      postSelectionChanged();
    }
    scheduleHTMLTreeChanged();
    return selectedElement();
  }

  function tableAddColumnAfter() {
    const context = directTableContext();
    if (!context?.table || !context.rows.length) return null;

    pushHistory({ label: "添加表格列" });
    let selectedCell = null;
    const insertAfterColumn = context.columnIndex;
    const grid = tableGrid(context.table);

    for (let rowIndex = 0; rowIndex < context.rows.length; rowIndex += 1) {
      const row = context.rows[rowIndex];
      const rowEntries = uniqueTableEntries(grid.rows[rowIndex] || []);
      const spanning = rowEntries.find((entry) => entry.start <= insertAfterColumn && entry.end > insertAfterColumn + 1);
      if (spanning) {
        spanning.cell.setAttribute("colspan", String(spanning.colspan + 1));
        if (row === context.row) selectedCell = spanning.cell;
        continue;
      }

      const previous = [...rowEntries].reverse().find((entry) => entry.end <= insertAfterColumn + 1);
      const next = rowEntries.find((entry) => entry.start > insertAfterColumn);
      const reference = previous?.cell || next?.cell || context.cell || context.table.querySelector("td, th");
      const cell = cloneTableCell(reference || row.ownerDocument.createElement("td"));
      if (previous?.cell) {
        previous.cell.insertAdjacentElement("afterend", cell);
      } else if (next?.cell) {
        row.insertBefore(cell, next.cell);
      } else {
        row.appendChild(cell);
      }
      if (row === context.row) selectedCell = cell;
    }

    if (selectedCell) selectDirectNode(selectedCell);
    scheduleHTMLTreeChanged();
    return selectedElement();
  }

  function tableDeleteColumn() {
    const context = directTableContext();
    if (!context?.table || maxTableColumns(context.table) <= 1) return null;

    pushHistory({ label: "删除表格列" });
    let nextSelection = null;
    const grid = tableGrid(context.table);
    const touched = new Set();

    for (let rowIndex = 0; rowIndex < context.rows.length; rowIndex += 1) {
      const entry = grid.rows[rowIndex]?.[context.columnIndex];
      if (!entry || touched.has(entry.cell)) continue;
      touched.add(entry.cell);
      const fallback = entry.cell.nextElementSibling || entry.cell.previousElementSibling || entry.cell.parentElement;
      if (entry.cell === context.cell || entry.row === context.row) nextSelection = fallback;

      if (entry.colspan > 1) {
        entry.cell.setAttribute("colspan", String(entry.colspan - 1));
      } else {
        entry.cell.remove();
      }
    }

    if (nextSelection?.isConnected) selectDirectNode(nextSelection);
    scheduleHTMLTreeChanged();
    return selectedElement();
  }

  function styleSelectedTableCell(style) {
    const context = directTableContext();
    if (!context?.cell) return null;

    pushHistory({ label: "修改文字" });
    applyDirectStyle(context.cell, style);
    selectDirectNode(context.cell);
    scheduleHTMLTreeChanged();
    postSelectionChanged();
    return selectedElement();
  }

  function directTableContext() {
    if (editorMode !== "html" || !directSelectedNode || !directSelectedNode.isConnected) return null;
    const selected = directSelectedNode;
    const table = selected.matches?.("table") ? selected : selected.closest?.("table");
    if (!table) return null;

    const rows = [...table.rows];
    const cell = selected.matches?.("td, th") ? selected : selected.closest?.("td, th");
    const row = cell?.parentElement || (selected.matches?.("tr") ? selected : selected.closest?.("tr")) || rows[0] || null;
    const grid = tableGrid(table);
    const rowIndex = row ? rows.indexOf(row) : 0;
    const columnIndex = cell ? tableLogicalColumnIndex(grid, cell) : 0;

    return { table, rows, cell, row, rowIndex, columnIndex, grid };
  }

  function cloneTableRow(context) {
    const doc = context.row.ownerDocument;
    const row = doc.createElement("tr");
    const grid = tableGrid(context.table);
    const insertAfterRow = Math.max(0, context.rowIndex);
    const occupiedColumns = new Set();

    for (const entry of grid.entries) {
      if (entry.rowStart <= insertAfterRow && entry.rowEnd > insertAfterRow + 1) {
        entry.cell.setAttribute("rowspan", String(entry.rowspan + 1));
        for (let column = entry.start; column < entry.end; column += 1) {
          occupiedColumns.add(column);
        }
      }
    }

    const reference = context.cell || context.row.cells[0] || context.table.querySelector("td, th");
    const columns = Math.max(1, grid.maxColumns);
    for (let column = 0; column < columns; column += 1) {
      if (occupiedColumns.has(column)) continue;
      const cell = cloneTableCell(reference || doc.createElement("td"));
      resetInsertedTableCell(cell, reference?.tagName?.toLowerCase() === "th" ? "新表头" : "新单元格");
      row.appendChild(cell);
    }

    prepareClonedDirectSubtree(row);
    return row;
  }

  function cloneTableCell(referenceCell) {
    const cell = referenceCell.cloneNode(true);
    prepareClonedDirectSubtree(cell);
    resetInsertedTableCell(cell, referenceCell.tagName.toLowerCase() === "th" ? "新表头" : "新单元格");
    return cell;
  }

  function prepareClonedDirectSubtree(root) {
    for (const node of [root, ...root.querySelectorAll("*")]) {
      stripChiseloAttributes(node);
      ensureDirectId(node);
    }
  }

  function resetInsertedTableCell(cell, label) {
    cell.removeAttribute("rowspan");
    cell.removeAttribute("colspan");
    while (cell.firstChild) cell.firstChild.remove();
    cell.textContent = label;
  }

  function maxTableColumns(table) {
    return tableGrid(table).maxColumns;
  }

  function tableGrid(table) {
    const rows = [...table.rows];
    const gridRows = [];
    const entries = [];
    let maxColumns = 0;

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex];
      gridRows[rowIndex] = gridRows[rowIndex] || [];
      let column = 0;

      for (const cell of row.cells) {
        while (gridRows[rowIndex][column]) column += 1;
        const colspan = positiveSpan(cell.getAttribute("colspan"));
        const rowspan = positiveSpan(cell.getAttribute("rowspan"));
        const entry = {
          cell,
          row,
          rowStart: rowIndex,
          rowEnd: rowIndex + rowspan,
          start: column,
          end: column + colspan,
          colspan,
          rowspan
        };
        entries.push(entry);

        for (let r = rowIndex; r < rowIndex + rowspan; r += 1) {
          gridRows[r] = gridRows[r] || [];
          for (let c = column; c < column + colspan; c += 1) {
            gridRows[r][c] = entry;
          }
        }
        column += colspan;
      }

      maxColumns = Math.max(maxColumns, gridRows[rowIndex].length);
    }

    return { rows: gridRows, entries, maxColumns };
  }

  function positiveSpan(value) {
    const parsed = parseInt(value || "1", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }

  function uniqueTableEntries(entries) {
    const unique = [];
    const seen = new Set();
    for (const entry of entries) {
      if (!entry || seen.has(entry.cell)) continue;
      seen.add(entry.cell);
      unique.push(entry);
    }
    return unique.sort((a, b) => a.start - b.start);
  }

  function tableLogicalColumnIndex(grid, cell) {
    return grid.entries.find((entry) => entry.cell === cell)?.start || 0;
  }

  function topLevelDirectNodes(nodes) {
    return nodes.filter((node) => !nodes.some((other) => other !== node && other.contains?.(node)));
  }

  function deleteDirectSelected() {
    const nodes = topLevelDirectNodes(directSelectionNodes());
    if (!nodes.length) return false;
    pushHistory({ label: "删除对象" });
    for (const node of nodes) {
      node.remove();
    }
    directSelectedNode = null;
    directSelectedNodes = [];
    selectedId = null;
    updateSelectionBox();
    scheduleHTMLTreeChanged();
    postSelectionChanged();
    return true;
  }

  function duplicateDirectSelected() {
    const nodes = topLevelDirectNodes(directSelectionNodes());
    if (!nodes.length) return false;

    pushHistory({ label: "复制对象" });
    const copies = [];
    for (const node of nodes) {
      const copy = node.cloneNode(true);
      prepareClonedDirectSubtree(copy);
      node.insertAdjacentElement("afterend", copy);
      const rect = directNodeRect(node);
      applyDirectFreeRect(copy, {
        ...rect,
        x: rect.x + 18,
        y: rect.y + 18
      });
      copies.push(copy);
    }

    setDirectSelection(copies, copies[copies.length - 1]);
    scheduleHTMLTreeChanged();
    return true;
  }

  function alignDirectSelected(edge) {
    const nodes = directSelectionNodes();
    if (!nodes.length) return;
    if (!directSelectionAllowsGeometry(nodes)) return;
    pushHistory({ label: "对齐对象" });
    const rect = nodes.length > 1 ? directNodesBounds(nodes) : directNodeRect(directSelectedNode);
    const frame = directAlignmentFrame(directSelectedNode);
    const original = { ...rect };
    if (edge === "left") rect.x = frame.x;
    if (edge === "center") rect.x = Math.round(frame.x + (frame.w - rect.w) / 2);
    if (edge === "right") rect.x = Math.round(frame.x + frame.w - rect.w);
    if (edge === "top") rect.y = frame.y;
    if (edge === "middle") rect.y = Math.round(frame.y + (frame.h - rect.h) / 2);
    if (edge === "bottom") rect.y = Math.round(frame.y + frame.h - rect.h);
    if (nodes.length > 1) {
      for (const node of nodes) {
        const nodeRect = directNodeRect(node);
        nodeRect.x += rect.x - original.x;
        nodeRect.y += rect.y - original.y;
        applyDirectRect(node, nodeRect);
      }
    } else {
      applyDirectRect(directSelectedNode, rect);
    }
    updateSelectionBox();
    postSelectionChanged();
  }

  function matchDirectSelectedSize(mode) {
    const nodes = topLevelDirectNodes(directSelectionNodes());
    if (nodes.length < 2 || !directSelectedNode?.isConnected) return;
    if (!directSelectionAllowsGeometry(nodes)) return;

    const reference = nodes.includes(directSelectedNode) ? directSelectedNode : nodes[0];
    const referenceRect = directNodeRect(reference);

    pushHistory({ label: "统一尺寸" });
    for (const node of nodes) {
      const rect = directNodeRect(node);
      if (mode === "width") rect.w = referenceRect.w;
      if (mode === "height") rect.h = referenceRect.h;
      applyDirectRect(node, rect);
    }
    setDirectSelection(nodes, reference);
    updateSelectionBox();
    scheduleDirectLayoutRefresh();
    postSelectionChanged();
  }

  function distributeDirectSelected(axis) {
    const nodes = topLevelDirectNodes(directSelectionNodes());
    if (nodes.length < 3) return;
    if (!directSelectionAllowsGeometry(nodes)) return;

    const ordered = [...nodes].sort((a, b) => {
      const rectA = directNodeRect(a);
      const rectB = directNodeRect(b);
      return axis === "horizontal" ? rectA.x - rectB.x : rectA.y - rectB.y;
    });
    const rects = ordered.map((node) => ({ node, rect: directNodeRect(node) }));
    const bounds = directNodesBounds(ordered);
    const totalSize = rects.reduce((sum, item) => sum + (axis === "horizontal" ? item.rect.w : item.rect.h), 0);
    const span = axis === "horizontal" ? bounds.w : bounds.h;
    const gap = (span - totalSize) / Math.max(1, rects.length - 1);

    pushHistory({ label: "分布对象" });
    let cursor = axis === "horizontal" ? bounds.x : bounds.y;
    for (const item of rects) {
      const nextRect = { ...item.rect };
      if (axis === "horizontal") {
        nextRect.x = cursor;
        cursor += nextRect.w + gap;
      } else {
        nextRect.y = cursor;
        cursor += nextRect.h + gap;
      }
      applyDirectRect(item.node, nextRect);
    }

    setDirectSelection(nodes, directSelectedNode && nodes.includes(directSelectedNode) ? directSelectedNode : nodes[nodes.length - 1]);
    updateSelectionBox();
    scheduleDirectLayoutRefresh();
    postSelectionChanged();
  }

  function fitDirectSelected(mode) {
    const nodes = directSelectionNodes();
    if (!nodes.length) return;
    if (!directSelectionAllowsGeometry(nodes)) return;

    pushHistory({ label: "适配尺寸" });
    const rect = nodes.length > 1 ? directNodesBounds(nodes) : directNodeRect(directSelectedNode);
    const original = { ...rect };
    const frame = directAlignmentFrame(directSelectedNode);
    if (mode === "width" || mode === "page") {
      rect.x = frame.x;
      rect.w = frame.w;
    }
    if (mode === "height" || mode === "page") {
      rect.y = frame.y;
      rect.h = frame.h;
    }
    if (nodes.length > 1) {
      const startRects = nodes.map((node) => ({ node, rect: directNodeRect(node) }));
      applyDirectGroupRects(startRects, original, rect);
    } else {
      applyDirectRect(directSelectedNode, rect);
    }
    updateSelectionBox();
    postSelectionChanged();
  }

  function snapDirectSelectedToGrid(grid) {
    const nodes = directSelectionNodes();
    if (!nodes.length) return;
    if (!directSelectionAllowsGeometry(nodes)) return;

    pushHistory({ label: "吸附网格" });
    const rect = nodes.length > 1 ? directNodesBounds(nodes) : directNodeRect(directSelectedNode);
    const original = { ...rect };
    rect.x = snapNumber(rect.x, grid);
    rect.y = snapNumber(rect.y, grid);
    rect.w = Math.max(MIN_SIZE, snapNumber(rect.w, grid));
    rect.h = Math.max(MIN_SIZE, snapNumber(rect.h, grid));
    if (nodes.length > 1) {
      const startRects = nodes.map((node) => ({ node, rect: directNodeRect(node) }));
      applyDirectGroupRects(startRects, original, rect);
    } else {
      applyDirectRect(directSelectedNode, rect);
    }
    updateSelectionBox();
    postSelectionChanged();
  }

  function directAlignmentFrame(node) {
    const page = directPageFrameNodeFor(node);
    if (page) return directNodeRect(page);
    return directCanvasRect();
  }

  function directCanvasRect() {
    const canvas = directCanvas();
    return { x: 0, y: 0, w: canvas.width, h: canvas.height };
  }

  function directPageFrames() {
    const doc = directFrame?.contentDocument;
    if (!doc?.body) {
      return [{ index: 0, label: "页面", rect: directCanvasRect() }];
    }

    const candidates = directPageFrameCandidates(doc);
    const candidateSet = new Set(candidates);
    const topLevelPages = candidates.filter((node) => {
      let parent = node.parentElement;
      while (parent && parent !== doc.body && parent !== doc.documentElement) {
        if (candidateSet.has(parent)) return false;
        parent = parent.parentElement;
      }
      return true;
    });

    const pages = topLevelPages.length ? topLevelPages : [doc.body];
    return pages.map((node, index) => {
      const rect = node === doc.body ? directCanvasRect() : directNodeRect(node);
      return {
        index,
        label: pageFrameLabel(node, index, pages.length),
        rect
      };
    });
  }

  function pageFrameLabel(node, index, total) {
    if (!node || node.matches?.("body")) {
      return total > 1 ? `页面 ${index + 1}` : "页面";
    }
    const explicit = node.getAttribute("data-title")
      || node.getAttribute("aria-label")
      || node.getAttribute("title")
      || "";
    if (explicit.trim()) return explicit.trim().slice(0, 28);
    const semantic = directSemanticForNode(node);
    if (semantic.role === "page") return total > 1 ? `页面 ${index + 1}` : "页面";
    return total > 1 ? `${semantic.label} ${index + 1}` : semantic.label;
  }

  function directPageFrameCandidates(doc) {
    if (!doc?.body) return [];
    return uniqueElements([...doc.querySelectorAll(DIRECT_FIXED_FRAME_SELECTOR)])
      .filter((node) => node !== doc.body && node !== doc.documentElement && isDirectPageFrameCandidate(node));
  }

  function isDirectPageFrameCandidate(node) {
    if (!node?.getBoundingClientRect || !isDirectNodeVisible(node)) return false;
    const rect = node.getBoundingClientRect();
    return rect.width >= 240 && rect.height >= 160;
  }

  function directPageFrameNodeFor(node) {
    let page = node?.closest?.(DIRECT_FIXED_FRAME_SELECTOR);
    const doc = node?.ownerDocument;
    while (page && doc && page !== doc.body && page !== doc.documentElement) {
      if (page !== node && isDirectPageFrameCandidate(page)) return page;
      page = page.parentElement?.closest?.(DIRECT_FIXED_FRAME_SELECTOR);
    }
    return null;
  }

  function arrangeDirectSelected(mode) {
    const nodes = directSelectionNodes();
    if (!nodes.length || !directSelectionAllowsGeometry(nodes)) return false;
    pushHistory({ label: "调整层级" });
    for (const node of nodes) {
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      const current = parseInt(style.zIndex, 10);
      const z = Number.isFinite(current) ? current : 1;
      node.style.zIndex = String(mode === "back" ? 0 : mode === "backward" ? Math.max(0, z - 1) : z + 1);
      if (mode === "front") node.style.zIndex = "9999";
    }
    postSelectionChanged();
    return true;
  }

  function setDirectLayoutMode(mode) {
    if (editorMode !== "html") return;
    directLayoutMode = mode === "transform" ? "transform" : "free";
    postSelectionChanged();
  }

  function loadDeck(nextDeck) {
    directLoadRevision += 1;
    cancelDirectFrameWrite?.();
    cancelDirectFrameWrite = null;
    editorMode = "deck";
    resetZoom();
    if (directFrame) {
      directFrame.remove();
      directFrame = null;
    }
    directSelectedNode = null;
    directSelectedNodes = [];
    deck = nextDeck;
    currentSlideIndex = 0;
    selectedId = null;
    clearDeckGroupSelection();
    historyPast = [];
    historyFuture = [];
    clearDirty();
    postHistoryChanged();
    render();
    postSelectionChanged();
  }

  function selectSlide(index) {
    if (editorMode === "html") return;
    const nextIndex = Math.min(Math.max(Number(index) || 0, 0), deck.slides.length - 1);
    if (currentSlideIndex === nextIndex) return;
    currentSlideIndex = nextIndex;
    selectedId = null;
    clearDeckGroupSelection();
    render();
    postSelectionChanged();
  }

  function loadDeckFromBase64(base64, historySnapshotBase64 = null, sessionID = "") {
    if (sessionID) bridgeSessionID = sessionID;
    const json = decodeBase64(base64);
    loadDeck(JSON.parse(json));
    if (historySnapshotBase64) restoreHistorySnapshot(JSON.parse(decodeBase64(historySnapshotBase64)));
  }

  function newDeck() {
    loadDeck(sampleDeck());
  }

  async function importHTMLFromBase64(base64, baseHref = "") {
    const html = decodeBase64(base64);
    return await importHTML(html, baseHref);
  }

  async function importHTML(html, baseHref = "") {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.left = "-10000px";
    iframe.style.top = "0";
    iframe.style.width = "1600px";
    iframe.style.height = "2200px";
    iframe.style.border = "0";
    iframe.style.visibility = "hidden";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    await writeImportFrameHTML(iframe, withBaseElement(html, baseHref));
    await waitForImportStability(iframe);

    const doc = iframe.contentDocument;
    stabilizeImportDocument(doc);
    const fallbackPages = capturePageNodes(doc);
    const firstRect = roundedRect(fallbackPages[0].getBoundingClientRect(), fallbackPages[0].getBoundingClientRect());
    const firstStyle = doc.defaultView.getComputedStyle(fallbackPages[0]);

    const importedDeck = {
      version: 1,
      irVersion: "layout-ir-v1",
      sourceKind: "runtime-html-snapshot",
      canvas: {
        width: Math.max(320, firstRect.w),
        height: Math.max(180, firstRect.h),
        background: cssBackground(firstStyle)
      },
      slides: fallbackPages.map((page, index) => extractHTMLPage(doc, page, index))
    };

    iframe.remove();
    loadDeck(importedDeck);
    return importedDeck;
  }

  function writeImportFrameHTML(frame, html) {
    return new Promise((resolve) => {
      let settled = false;
      let objectURL = "";
      const finish = () => {
        if (settled) return;
        settled = true;
        if (objectURL) setTimeout(() => URL.revokeObjectURL(objectURL), 1600);
        setTimeout(resolve, 180);
      };

      frame.addEventListener("load", finish, { once: true });
      setTimeout(finish, 900);

      try {
        objectURL = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
        frame.src = objectURL;
      } catch {
        try {
          const doc = frame.contentDocument;
          doc.open();
          doc.write(html);
          doc.close();
        } catch {
          frame.srcdoc = html;
        }
      }
    });
  }

  async function waitForImportStability(frame) {
    const doc = frame?.contentDocument;
    if (!doc) return;
    const win = doc.defaultView;
    const start = performance.now();
    let lastSignature = "";
    let stableSamples = 0;

    await waitForImportAssets(doc, 900);

    while (performance.now() - start < 1800) {
      await importAnimationFrame(win);
      const signature = importStabilitySignature(doc);
      if (signature === lastSignature) {
        stableSamples += 1;
        if (stableSamples >= 3) break;
      } else {
        stableSamples = 0;
        lastSignature = signature;
      }
    }
  }

  function importAnimationFrame(win) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      try {
        win?.requestAnimationFrame?.(finish);
      } catch {}
      setTimeout(finish, 48);
    });
  }

  function importStabilitySignature(doc) {
    const bodyRect = doc.body?.getBoundingClientRect?.() || { width: 0, height: 0 };
    const visibleNodes = [...doc.body.querySelectorAll("*")]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2;
      })
      .slice(0, 220)
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return `${node.tagName}:${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)}:${normalizedText(node).slice(0, 18)}`;
      });
    return `${Math.round(bodyRect.width)}x${Math.round(bodyRect.height)}:${visibleNodes.length}:${visibleNodes.join("|")}`;
  }

  function waitForImportAssets(doc, timeout = 900) {
    const pendingImages = [...doc.images || []].filter((image) => !image.complete);
    const fontReady = doc.fonts?.ready?.catch?.(() => null) || Promise.resolve();
    const imageReady = Promise.allSettled(pendingImages.map((image) => new Promise((resolve) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", resolve, { once: true });
    })));
    return Promise.race([
      Promise.allSettled([fontReady, imageReady]),
      new Promise((resolve) => setTimeout(resolve, timeout))
    ]);
  }

  function stabilizeImportDocument(doc) {
    if (!doc?.head) return;
    let style = doc.getElementById("__chiselo_import_stability");
    if (!style) {
      style = doc.createElement("style");
      style.id = "__chiselo_import_stability";
      doc.head.appendChild(style);
    }
    style.textContent = `
      html { scroll-behavior: auto !important; }
      *, *::before, *::after {
        animation-play-state: paused !important;
        transition-property: none !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
      }
    `;
    for (const video of doc.querySelectorAll("video")) {
      try { video.pause(); } catch {}
    }
    doc.defaultView?.scrollTo(0, 0);
  }

  function extractHTMLPage(doc, page, pageIndex) {
    const pageRect = page.getBoundingClientRect();
    const elements = [];
    let z = 1;

    for (const node of visualNodes(page)) {
      const element = rectElementFromNode(doc, node, pageRect, pageIndex + 1, z);
      if (element) {
        elements.push(element);
        z += 1;
      }
    }

    let imageZ = z + 50;
    for (const node of imageNodes(page)) {
      const element = imageElementFromNode(doc, node, pageRect, pageIndex + 1, imageZ);
      if (element) {
        elements.push(element);
        imageZ += 1;
      }
    }

    const textStartZ = imageZ + 100;
    let textZ = textStartZ;
    for (const capture of textCaptures(page)) {
      const element = textElementFromCapture(doc, capture, pageRect, pageIndex + 1, textZ);
      if (element) {
        elements.push(element);
        textZ += 1;
      }
    }

    let pseudoZ = textZ + 100;
    for (const node of pseudoNodes(page)) {
      for (const pseudo of ["::before", "::after"]) {
        const element = pseudoElementFromNode(doc, node, pseudo, pageRect, pageIndex + 1, pseudoZ);
        if (element) {
          elements.push(element);
          pseudoZ += 1;
        }
      }
    }

    let fallbackZ = pseudoZ + 100;
    for (const node of fallbackNodes(page)) {
      const element = fallbackElementFromNode(doc, node, pageRect, pageIndex + 1, fallbackZ);
      if (element) {
        elements.push(element);
        fallbackZ += 1;
      }
    }

    return {
      id: `page-${pageIndex + 1}`,
      title: `${doc.title || "Imported HTML"} ${pageIndex + 1}`,
      elements: optimizeCapturedElements(elements)
    };
  }

  function capturePageNodes(doc) {
    if (!doc?.body) return [];
    const candidates = uniqueElements([...doc.querySelectorAll(CAPTURE_PAGE_SELECTOR)])
      .filter((node) => node !== doc.body && node !== doc.documentElement && isCapturePageCandidate(node));
    const candidateSet = new Set(candidates);
    const topLevelPages = candidates.filter((node) => {
      let parent = node.parentElement;
      while (parent && parent !== doc.body && parent !== doc.documentElement) {
        if (candidateSet.has(parent)) return false;
        parent = parent.parentElement;
      }
      return true;
    });
    if (topLevelPages.length) return topLevelPages;

    const runtimeRoot = [...doc.querySelectorAll(DIRECT_RUNTIME_ROOT_SELECTOR)]
      .find((node) => isCapturePageCandidate(node) && node.children.length > 0);
    if (runtimeRoot) return [runtimeRoot];

    const sections = [...doc.body.querySelectorAll(":scope > main, :scope > article, :scope > section")]
      .filter(isCapturePageCandidate);
    if (sections.length >= 2) return sections;

    return [doc.body];
  }

  function isCapturePageCandidate(node) {
    if (!node?.getBoundingClientRect) return false;
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (!isVisibleStyle(style)) return false;
    const rect = node.getBoundingClientRect();
    return rect.width >= 240 && rect.height >= 160;
  }

  function visualNodes(page) {
    return [...page.querySelectorAll("*")]
      .filter((node) => {
        if (node.matches?.("img")) return false;
        if (node.matches?.("iframe,canvas,video,object,embed")) return false;
        if (node.closest("svg")) return false;
        const rect = node.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) return false;

        const style = node.ownerDocument.defaultView.getComputedStyle(node);
        if (!isVisibleStyle(style)) return false;

        const hasBackground = style.backgroundImage !== "none" || !isTransparent(style.backgroundColor);
        const hasBorder = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style[`border${side}Width`]) > 0 && !isTransparent(style[`border${side}Color`]));
        const isTinyDecoration = rect.width < 18 && rect.height < 18;

        return !isTinyDecoration && (hasBackground || hasBorder);
      })
      .filter((node) => {
        const style = node.ownerDocument.defaultView.getComputedStyle(node);
        if (style.position === "absolute") return true;
        const parent = node.parentElement;
        if (!parent) return true;
        const parentStyle = node.ownerDocument.defaultView.getComputedStyle(parent);
        const sameBackground = cssBackground(style) === cssBackground(parentStyle);
        const noBorder = ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(style[`border${side}Width`]) === 0);
        return !(sameBackground && noBorder && node.children.length > 3);
      });
  }

  function textCaptures(page) {
    const candidates = textCaptureCandidateNodes(page);
    const candidateSet = new Set(candidates);
    const textNodes = visibleTextNodes(page);
    const textNodesByOwner = new Map();
    const ownersWithNestedText = new Set();

    for (const textNode of textNodes) {
      const owner = nearestTextCaptureOwner(textNode, candidateSet, page);
      if (!owner) continue;
      if (!textNodesByOwner.has(owner)) textNodesByOwner.set(owner, []);
      textNodesByOwner.get(owner).push(textNode);

      let ancestor = owner.parentElement;
      while (ancestor && page.contains(ancestor)) {
        if (candidateSet.has(ancestor)) ownersWithNestedText.add(ancestor);
        if (ancestor === page) break;
        ancestor = ancestor.parentElement;
      }
    }

    const captures = [];
    for (const owner of candidates) {
      const ownedTextNodes = textNodesByOwner.get(owner) || [];
      if (!ownedTextNodes.length) continue;

      const ownerRect = owner.getBoundingClientRect();

      if (!ownersWithNestedText.has(owner) && ownerRect.width >= 1 && ownerRect.height >= 1) {
        captures.push({
          node: owner,
          styleNode: owner,
          text: normalizedText(owner),
          rect: ownerRect,
          sourceKind: "text"
        });
        continue;
      }

      for (const textNode of ownedTextNodes) {
        const capture = textFragmentCapture(textNode, owner);
        if (capture) captures.push(capture);
      }
    }

    return captures;
  }

  function textCaptureCandidateNodes(page) {
    const namedSelector = [
      ".eyebrow,.band-subtitle,.role-emphasis,.section-title,.stat strong,.stat span,.location-text,.email",
      "[class*='title'],[class*='heading'],[class*='subtitle'],[class*='caption'],[class*='label'],[class*='metric'],[class*='value']"
    ].join(",");
    const nodes = uniqueElements([
      ...page.querySelectorAll(`${DIRECT_TEXT_SELECTOR},${namedSelector}`),
      ...[...page.querySelectorAll("*")].filter((node) => hasMeaningfulDirectText(node))
    ]);

    return nodes.filter((node) => {
      if (!node?.matches || node.closest("svg,script,style,noscript,template")) return false;
      if (isDirectNonEditableElement(node)) return false;
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      if (!isVisibleStyle(style)) return false;
      return normalizedText(node).length > 0;
    });
  }

  function visibleTextNodes(page) {
    const doc = page.ownerDocument;
    const showText = doc.defaultView?.NodeFilter?.SHOW_TEXT || 4;
    const walker = doc.createTreeWalker(page, showText);
    const nodes = [];
    let current = walker.nextNode();

    while (current) {
      const value = normalizedTextValue(current.textContent);
      const parent = current.parentElement;
      if (value && parent && !parent.closest("svg,script,style,noscript,template")) {
        const style = doc.defaultView.getComputedStyle(parent);
        if (isVisibleStyle(style)) nodes.push(current);
      }
      current = walker.nextNode();
    }
    return nodes;
  }

  function nearestTextCaptureOwner(textNode, candidateSet, page) {
    let current = textNode.parentElement;
    while (current && page.contains(current)) {
      if (candidateSet.has(current)) return current;
      if (current === page) break;
      current = current.parentElement;
    }
    return null;
  }

  function textFragmentCapture(textNode, owner) {
    const text = normalizedTextValue(textNode.textContent);
    if (!text) return null;

    const doc = textNode.ownerDocument;
    const range = doc.createRange();
    range.selectNodeContents(textNode);
    const rect = range.getBoundingClientRect();
    range.detach?.();
    if (rect.width < 1 || rect.height < 1) return null;

    return {
      node: owner,
      styleNode: textNode.parentElement || owner,
      text,
      rect,
      sourceKind: "text-fragment"
    };
  }

  function normalizedTextValue(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function imageNodes(page) {
    return [...page.querySelectorAll("img")]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) return false;
        const style = node.ownerDocument.defaultView.getComputedStyle(node);
        return isVisibleStyle(style);
      });
  }

  function pseudoNodes(page) {
    return [...page.querySelectorAll("*")]
      .filter((node) => !node.closest("svg"))
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return false;
        const style = node.ownerDocument.defaultView.getComputedStyle(node);
        return isVisibleStyle(style);
      });
  }

  function fallbackNodes(page) {
    return [...page.querySelectorAll("iframe,canvas,video,object,embed")]
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) return false;
        const style = node.ownerDocument.defaultView.getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden";
      });
  }

  function rectElementFromNode(doc, node, pageRect, pageNumber, z) {
    const style = doc.defaultView.getComputedStyle(node);
    const rect = roundedRect(node.getBoundingClientRect(), pageRect);
    if (rect.w < 8 || rect.h < 8) return null;

    return {
      id: uniqueElementId(`p${pageNumber}-${nodeNameSlug(node)}-box`, z),
      type: "rect",
      tagName: node.tagName.toLowerCase(),
      htmlPath: directNodePath(node),
      semanticRole: capturedSemanticForNode(node).role,
      semanticLabel: capturedSemanticForNode(node).label,
      ...capturedGroupForNode(node),
      sourceKind: "computed-style",
      editability: "style-editable",
      fidelity: "native",
      captureNote: "由浏览器计算后的背景、边框或形状转换",
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      rotation: rotationFromTransform(style.transform),
      z,
      style: {
        fill: cssBackground(style),
        stroke: firstBorderColor(style),
        strokeWidth: firstBorderWidth(style),
        radius: parseFloat(style.borderTopLeftRadius) || 0,
        ...(shadowValue(style.boxShadow) !== "none" ? { shadow: shadowValue(style.boxShadow) } : {})
      }
    };
  }

  function imageElementFromNode(doc, node, pageRect, pageNumber, z) {
    const style = doc.defaultView.getComputedStyle(node);
    const rect = roundedRect(node.getBoundingClientRect(), pageRect);
    if (rect.w < 8 || rect.h < 8) return null;

    return {
      id: uniqueElementId(`p${pageNumber}-${nodeNameSlug(node)}-image`, z),
      type: "image",
      tagName: "img",
      htmlPath: directNodePath(node),
      semanticRole: "image",
      semanticLabel: "图片",
      ...capturedGroupForNode(node),
      sourceKind: "image",
      editability: "replaceable",
      fidelity: "native",
      captureNote: "保留为可替换图片对象",
      imageSource: node.currentSrc || node.src || node.getAttribute("src") || "",
      imageAlt: node.getAttribute("alt") || "",
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      rotation: rotationFromTransform(style.transform),
      z,
      style: {
        stroke: firstBorderColor(style),
        strokeWidth: firstBorderWidth(style),
        radius: parseFloat(style.borderTopLeftRadius) || 0,
        objectFit: objectFitValue(style.objectFit, "fill"),
        ...(shadowValue(style.boxShadow) !== "none" ? { shadow: shadowValue(style.boxShadow) } : {})
      }
    };
  }

  function textElementFromCapture(doc, capture, pageRect, pageNumber, z) {
    const node = capture.node;
    const styleNode = capture.styleNode || node;
    const style = doc.defaultView.getComputedStyle(styleNode);
    const rect = roundedRect(capture.rect || node.getBoundingClientRect(), pageRect);
    const text = capture.text || normalizedText(node);
    if (!text || rect.w < 5 || rect.h < 5) return null;

    const fontSize = parseFloat(style.fontSize) || 16;
    const lineHeight = style.lineHeight === "normal" ? 1.2 : Math.max(0.8, (parseFloat(style.lineHeight) || fontSize * 1.2) / fontSize);

    return {
      id: uniqueElementId(`p${pageNumber}-${nodeNameSlug(styleNode)}-text`, z),
      type: "text",
      tagName: styleNode.tagName.toLowerCase(),
      htmlPath: directNodePath(styleNode),
      semanticRole: capturedSemanticForNode(styleNode).role,
      semanticLabel: capturedSemanticForNode(styleNode).label,
      ...capturedGroupForNode(styleNode),
      sourceKind: capture.sourceKind || "text",
      editability: "text-editable",
      fidelity: "native",
      captureNote: "保留为可直接修改的文本对象",
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: Math.max(rect.h, Math.ceil(fontSize * lineHeight)),
      rotation: rotationFromTransform(style.transform),
      z,
      text,
      style: {
        fontFamily: style.fontFamily || "-apple-system, BlinkMacSystemFont, sans-serif",
        fontSize,
        fontWeight: fontWeightNumber(style.fontWeight),
        lineHeight,
        color: style.color || "#111827",
        textAlign: textAlignValue(style.textAlign)
      }
    };
  }

  function pseudoElementFromNode(doc, node, pseudo, pageRect, pageNumber, z) {
    const style = doc.defaultView.getComputedStyle(node, pseudo);
    if (!style || !isVisibleStyle(style)) return null;
    const text = cssPseudoContentText(style.content, node);
    const hasBox = style.backgroundImage !== "none"
      || !isTransparent(style.backgroundColor)
      || firstBorderWidth(style) > 0;
    if (!text && !hasBox) return null;

    const parentRect = node.getBoundingClientRect();
    const fontSize = parseFloat(style.fontSize) || 16;
    const lineHeightPX = style.lineHeight === "normal" ? fontSize * 1.2 : parseFloat(style.lineHeight) || fontSize * 1.2;
    const paddingX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const paddingY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const width = style.width === "auto"
      ? Math.max(8, Math.min(parentRect.width, text ? text.length * fontSize * 0.62 + paddingX : parentRect.width))
      : Math.max(1, parseFloat(style.width) || parentRect.width);
    const height = style.height === "auto"
      ? Math.max(8, text ? lineHeightPX + paddingY : Math.min(parentRect.height, lineHeightPX + paddingY))
      : Math.max(1, parseFloat(style.height) || parentRect.height);

    let left = parentRect.left;
    let top = parentRect.top;
    if (style.position === "absolute" || style.position === "fixed") {
      if (style.left !== "auto") left = parentRect.left + (parseFloat(style.left) || 0);
      else if (style.right !== "auto") left = parentRect.right - (parseFloat(style.right) || 0) - width;
      else if (pseudo === "::after") left = parentRect.right - width;

      if (style.top !== "auto") top = parentRect.top + (parseFloat(style.top) || 0);
      else if (style.bottom !== "auto") top = parentRect.bottom - (parseFloat(style.bottom) || 0) - height;
    } else if (pseudo === "::after") {
      left = Math.max(parentRect.left, parentRect.right - width);
    }

    const rect = {
      x: Math.round(left - pageRect.left),
      y: Math.round(top - pageRect.top),
      w: Math.round(width),
      h: Math.round(height)
    };
    if (rect.w < 1 || rect.h < 1) return null;

    if (text) {
      const lineHeight = Math.max(0.8, lineHeightPX / fontSize);
      return {
        id: uniqueElementId(`p${pageNumber}-${nodeNameSlug(node)}-${pseudo.slice(2)}-text`, z),
        type: "text",
        tagName: pseudo,
        htmlPath: `${directNodePath(node)} ${pseudo}`,
        semanticRole: "text",
        semanticLabel: "伪元素文本",
        ...capturedGroupForNode(node),
        sourceKind: "pseudo-element",
        editability: "text-editable",
        fidelity: "approximated",
        captureNote: "由 CSS 伪元素内容提取为真实文本对象",
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: Math.max(rect.h, Math.ceil(fontSize * lineHeight)),
        rotation: rotationFromTransform(style.transform),
        z,
        text,
        style: {
          fontFamily: style.fontFamily || "-apple-system, BlinkMacSystemFont, sans-serif",
          fontSize,
          fontWeight: fontWeightNumber(style.fontWeight),
          lineHeight,
          color: style.color || "#111827",
          textAlign: textAlignValue(style.textAlign)
        }
      };
    }

    return {
      id: uniqueElementId(`p${pageNumber}-${nodeNameSlug(node)}-${pseudo.slice(2)}-box`, z),
      type: "rect",
      tagName: pseudo,
      htmlPath: `${directNodePath(node)} ${pseudo}`,
      semanticRole: "visual",
      semanticLabel: "伪元素图形",
      ...capturedGroupForNode(node),
      sourceKind: "pseudo-element",
      editability: "style-editable",
      fidelity: "approximated",
      captureNote: "由 CSS 伪元素视觉效果近似为形状对象",
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      rotation: rotationFromTransform(style.transform),
      z,
      style: {
        fill: cssBackground(style),
        stroke: firstBorderColor(style),
        strokeWidth: firstBorderWidth(style),
        radius: parseFloat(style.borderTopLeftRadius) || 0,
        ...(shadowValue(style.boxShadow) !== "none" ? { shadow: shadowValue(style.boxShadow) } : {})
      }
    };
  }

  function fallbackElementFromNode(doc, node, pageRect, pageNumber, z) {
    const style = doc.defaultView.getComputedStyle(node);
    const rect = roundedRect(node.getBoundingClientRect(), pageRect);
    if (rect.w < 8 || rect.h < 8) return null;

    const tag = node.tagName.toLowerCase();
    const imageSource = fallbackImageSource(node);
    const base = {
      id: uniqueElementId(`p${pageNumber}-${nodeNameSlug(node)}-fallback`, z),
      type: imageSource ? "image" : "rect",
      tagName: tag,
      htmlPath: directNodePath(node),
      semanticRole: tag === "iframe" ? "embedded-page" : tag === "canvas" ? "canvas" : "media",
      semanticLabel: tag === "iframe" ? "嵌入页面" : tag === "canvas" ? "画布整体" : "媒体整体",
      ...capturedGroupForNode(node),
      sourceKind: tag,
      editability: "whole-object",
      fidelity: imageSource ? "snapshot" : "fallback",
      captureNote: fallbackCaptureNote(node, imageSource),
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      rotation: rotationFromTransform(style.transform),
      z,
      style: {
        fill: imageSource ? "transparent" : fallbackFillForNode(tag),
        stroke: firstBorderColor(style),
        strokeWidth: firstBorderWidth(style),
        radius: parseFloat(style.borderTopLeftRadius) || 0,
        ...(imageSource ? { objectFit: objectFitValue(style.objectFit, "fill") } : {}),
        ...(shadowValue(style.boxShadow) !== "none" ? { shadow: shadowValue(style.boxShadow) } : {})
      }
    };

    if (imageSource) {
      base.imageSource = imageSource;
      base.imageAlt = fallbackAltForNode(node);
    }

    return base;
  }

  function fallbackImageSource(node) {
    if (node.matches?.("canvas")) {
      try {
        return node.toDataURL("image/png");
      } catch {
        return "";
      }
    }
    if (node.matches?.("video") && node.poster) return node.poster;
    return "";
  }

  function fallbackCaptureNote(node, imageSource) {
    const tag = node.tagName.toLowerCase();
    if (tag === "canvas") {
      return imageSource ? "Canvas 已捕获为当前像素图，不能拆成文本或图形对象" : "Canvas 无法读取像素，保留为整体占位对象";
    }
    if (tag === "iframe") return "嵌入页面受安全边界限制，保留为整体对象";
    if (tag === "video") return imageSource ? "视频以封面图保留为整体对象" : "视频保留为整体占位对象";
    return "复杂嵌入内容保留为整体对象";
  }

  function fallbackAltForNode(node) {
    const tag = node.tagName.toLowerCase();
    if (tag === "canvas") return "Canvas snapshot";
    if (tag === "video") return node.getAttribute("aria-label") || node.getAttribute("title") || "Video poster";
    return node.getAttribute("aria-label") || node.getAttribute("title") || tag;
  }

  function fallbackFillForNode(tag) {
    if (tag === "iframe") return "rgba(245, 158, 11, 0.18)";
    if (tag === "canvas") return "rgba(15, 23, 42, 0.10)";
    return "rgba(59, 130, 246, 0.12)";
  }

  function capturedSemanticForNode(node) {
    const semantic = directSemanticForNode(node);
    if (semantic.role !== "container" || node.tagName.toLowerCase() === "div") return semantic;
    return semantic;
  }

  function capturedGroupForNode(node) {
    const groupNode = capturedGroupNodeFor(node);
    if (!groupNode) return {};

    const semantic = directSemanticForNode(groupNode);
    return {
      groupId: stableGroupId(groupNode),
      groupRole: semantic.role === "container" ? "module" : semantic.role,
      groupLabel: semantic.label === "容器" ? "模块" : semantic.label
    };
  }

  function capturedGroupNodeFor(node) {
    if (!node?.parentElement) return null;
    let current = node;
    const doc = node.ownerDocument;

    while (current && current !== doc.body && current !== doc.documentElement) {
      if (isCapturedGroupCandidate(current) && (current !== node || canUseNodeAsOwnGroup(current))) return current;
      current = current.parentElement;
    }

    return null;
  }

  function canUseNodeAsOwnGroup(node) {
    if (!node) return false;
    if (node.children.length > 0) return true;
    const tag = node.tagName.toLowerCase();
    return ["section", "article", "figure", "table", "header", "footer", "aside", "nav"].includes(tag);
  }

  function isCapturedGroupCandidate(node) {
    if (!node || node.matches?.("html,body,script,style,noscript,svg")) return false;
    if (node.matches?.(CAPTURE_PAGE_SELECTOR)) return false;

    const rect = node.getBoundingClientRect();
    if (rect.width < 48 || rect.height < 36) return false;

    const semantic = directSemanticForNode(node);
    if (["card", "module", "figure", "table", "table-like", "header", "sidebar", "navigation"].includes(semantic.role)) return true;

    const tag = node.tagName.toLowerCase();
    if (["section", "article", "figure", "table", "header", "footer", "aside", "nav"].includes(tag)) return true;

    const name = `${node.id || ""} ${[...node.classList || []].join(" ")}`.toLowerCase();
    return /(card|panel|module|section|block|tile|item|feature|hero|banner|stat|metric|table|chart|figure|visual)/.test(name);
  }

  function stableGroupId(node) {
    return `group-${hashString(directNodePath(node))}`;
  }

  function hashString(value) {
    let hash = 5381;
    const text = String(value || "");
    for (let index = 0; index < text.length; index += 1) {
      hash = ((hash << 5) + hash) ^ text.charCodeAt(index);
    }
    return (hash >>> 0).toString(36);
  }

  function optimizeCapturedElements(elements) {
    const sorted = [...elements].sort((a, b) => {
      if (a.z === b.z) return elementArea(b) - elementArea(a);
      return a.z - b.z;
    });
    const output = [];

    for (const element of sorted) {
      if (shouldDropCapturedElement(element, output)) continue;
      output.push(element);
    }

    return output.sort((a, b) => a.z - b.z).map((element, index) => ({
      ...element,
      z: index + 1
    }));
  }

  function shouldDropCapturedElement(element, accepted) {
    if (element.type !== "rect") return false;
    if (element.sourceKind === "pseudo-element") return false;
    const fill = String(element.style?.fill || "").toLowerCase();
    const strokeWidth = Number(element.style?.strokeWidth || 0);
    const shadow = shadowValue(element.style?.shadow);
    if (shadow !== "none") return false;
    if ((fill === "transparent" || isTransparentColor(fill)) && strokeWidth <= 0) return true;

    return accepted.some((other) => {
      if (other.type !== "rect") return false;
      if (other.sourceKind === "pseudo-element") return false;
      if (Math.abs(element.x - other.x) > 2 || Math.abs(element.y - other.y) > 2) return false;
      if (Math.abs(element.w - other.w) > 2 || Math.abs(element.h - other.h) > 2) return false;
      return cssEquivalent(element.style?.fill, other.style?.fill) && cssEquivalent(element.style?.stroke, other.style?.stroke);
    });
  }

  function cssEquivalent(left, right) {
    return String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();
  }

  function isVisibleStyle(style) {
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0.01;
  }

  function cssBackground(style) {
    if (style.backgroundImage && style.backgroundImage !== "none") return style.backgroundImage;
    return isTransparent(style.backgroundColor) ? "transparent" : style.backgroundColor;
  }

  function isTransparent(color) {
    return isTransparentColor(color);
  }

  function isTransparentColor(color) {
    const value = String(color || "").trim().toLowerCase();
    if (!value || value === "transparent") return true;
    const rgba = value.match(/^rgba?\(([^)]+)\)$/);
    if (!rgba) return false;
    const parts = rgba[1].split(",").map((part) => part.trim());
    if (parts.length < 4) return false;
    return Number(parts[3]) <= 0.01;
  }

  function firstBorderWidth(style) {
    return parseFloat(style.borderTopWidth) || parseFloat(style.borderRightWidth) || parseFloat(style.borderBottomWidth) || parseFloat(style.borderLeftWidth) || 0;
  }

  function firstBorderColor(style) {
    return [style.borderTopColor, style.borderRightColor, style.borderBottomColor, style.borderLeftColor].find((color) => !isTransparent(color)) || "transparent";
  }

  function fontWeightNumber(value) {
    if (value === "bold") return 700;
    if (value === "normal") return 400;
    return parseFloat(value) || 400;
  }

  function textAlignValue(value) {
    if (value === "center" || value === "right") return value;
    return "left";
  }

  function shadowValue(value) {
    const normalized = String(value || "").trim();
    if (!normalized || normalized.toLowerCase() === "none") return "none";
    return normalized;
  }

  function objectFitValue(value, fallback = "cover") {
    const normalized = String(value || "").trim().toLowerCase();
    if (["contain", "cover", "fill", "none", "scale-down"].includes(normalized)) return normalized;
    return fallback;
  }

  function normalizedText(node) {
    if (node.matches("h1") && node.children.length) {
      return [...node.children].map((child) => child.textContent.trim()).filter(Boolean).join("\n");
    }
    return node.textContent.replace(/\s+/g, " ").trim();
  }

  function cssPseudoContentText(value, node) {
    if (!value || value === "none" || value === "normal") return "";
    const attr = String(value).match(/^attr\(([^)]+)\)$/i);
    if (attr) return (node.getAttribute(attr[1].trim()) || "").trim();
    const quoted = String(value).match(/^["']([\s\S]*)["']$/);
    if (!quoted) return "";
    return quoted[1]
      .replace(/\\A/gi, "\n")
      .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/\s+/g, " ")
      .trim();
  }

  function nodeNameSlug(node) {
    const className = [...node.classList || []].slice(0, 2).join("-");
    const raw = className || node.id || node.tagName.toLowerCase();
    return raw.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "element";
  }

  function uniqueElementId(base, index) {
    return `${base}-${index}`;
  }

  function rotationFromTransform(transform) {
    if (!transform || transform === "none") return 0;
    const match = transform.match(/^matrix\(([^)]+)\)$/);
    if (!match) return 0;
    const [a, b] = match[1].split(",").map((value) => parseFloat(value.trim()));
    return Math.round(Math.atan2(b, a) * (180 / Math.PI));
  }

  function withBaseElement(html, baseHref) {
    if (!baseHref) return html;
    const base = `<base data-chiselo-base href="${escapeHTML(baseHref)}">`;
    if (/<head[\s>]/i.test(html)) {
      return html.replace(/<head([^>]*)>/i, `<head$1>${base}`);
    }
    return `${base}${html}`;
  }

  function decodeBase64(base64) {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function encodeBase64(value) {
    const bytes = new TextEncoder().encode(String(value || ""));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function exportHTML() {
    if (editorMode === "html") return exportDirectHTML();

    const canvas = deck.canvas;
    const htmlSlides = deck.slides.map((slide, index) => {
      const elements = [...slide.elements].sort((a, b) => a.z - b.z);
      const htmlElements = elements.map(staticElementHTML).join("\n");
      return `  <section class="slide${index < deck.slides.length - 1 ? " page-break" : ""}" aria-label="${escapeHTML(slide.title || `Slide ${index + 1}`)}">
${htmlElements}
  </section>`;
    }).join("\n");

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHTML(deck.slides[0]?.title || "Chiselo Project")}</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; }
    body { display: grid; justify-items: center; gap: 24px; padding: 24px; background: #e5e7eb; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
    .slide { position: relative; width: ${canvas.width}px; height: ${canvas.height}px; overflow: hidden; background: ${canvas.background || "#ffffff"}; box-shadow: 0 20px 60px rgba(15,23,42,.16); }
    .element { position: absolute; overflow: hidden; transform-origin: center center; }
    .text-content { width: 100%; height: 100%; white-space: pre-wrap; overflow-wrap: break-word; }
    .shape-content { width: 100%; height: 100%; }
    .image-content { width: 100%; height: 100%; display: block; }
    @media print {
      body { display: block; padding: 0; background: white; }
      .slide { box-shadow: none; margin: 0; }
      .page-break { break-after: page; page-break-after: always; }
    }
  </style>
</head>
<body>
${htmlSlides}
</body>
</html>`;
  }

  function exportHTMLForRendering() {
    if (editorMode !== "html") return exportHTML();
    if (activeDirectTextEditFinish) activeDirectTextEditFinish();
    const html = exportDirectHTML();
    const parsed = new DOMParser().parseFromString(html, "text/html");
    for (const source of [...directFrame.contentDocument.querySelectorAll("style[data-chiselo-linked-stylesheet-file]")].filter(isTrustedDirectMirror)) {
      const link = [...parsed.querySelectorAll('link[rel~="stylesheet"]')]
        .find(node => node.getAttribute("href") === source.getAttribute("data-chiselo-linked-stylesheet"));
      if (!link) continue;
      const mirror = parsed.createElement("style");
      mirror.textContent = serializedDirectStylesheet(source.sheet);
      if (source.hasAttribute("media")) mirror.setAttribute("media", source.getAttribute("media"));
      link.after(mirror);
    }
    return `${directHadDoctype ? "<!doctype html>\n" : ""}${parsed.documentElement.outerHTML}`;
  }

  function exportHTMLSavePayload(includeSession = false) {
    if (activeDirectTextEditFinish) activeDirectTextEditFinish();
    if (editorMode !== "html") {
      return {
        html: exportHTML(),
        localStylesheets: []
      };
    }

    const doc = directFrame?.contentDocument;
    return {
      html: exportDirectHTML(),
      localStylesheets: doc ? localLinkedDirectStylesheets(doc).map((entry) => ({
        fileURL: entry.sheetInfo.fileURL,
        href: entry.sheetInfo.href || "",
        cssText: entry.cssText
      })) : [],
      dirtyStylesheetFileURLs: [...directDirtyStylesheetKeys]
        .filter((key) => key.startsWith("link:"))
        .map((key) => key.slice(5)),
      historySnapshotBase64: includeSession ? encodeBase64(JSON.stringify(getHistorySnapshot())) : null,
      diagnosticsJSON: includeSession ? JSON.stringify(getImportDiagnostics()) : null
    };
  }

  function exportDirectHTML(options = {}) {
    const doc = directFrame?.contentDocument;
    if (!doc) return "";
    if (!options.session && !directDocumentModified && directOriginalSource) return directOriginalSource;

    const cloneRoot = doc.documentElement.cloneNode(true);
    for (const node of cloneRoot.querySelectorAll("[data-chiselo-style], base[data-chiselo-base], style[data-chiselo-linked-stylesheet-file]")) {
      if (options.session && isTrustedDirectMirror(node)) continue;
      node.remove();
    }
    // CSSOM edits do not update style.textContent, including after saving. Keep
    // the live rule state in every subsequent DOM export and history snapshot.
    syncDirectStylesheetTextForExport(doc, cloneRoot);
    for (const node of [cloneRoot, ...cloneRoot.querySelectorAll("*")]) {
      if (options.session && isTrustedDirectMirror(node)) {
        const source = [...doc.querySelectorAll("style[data-chiselo-linked-stylesheet-file]")]
          .find((item) => item.getAttribute("data-chiselo-linked-stylesheet-file") === node.getAttribute("data-chiselo-linked-stylesheet-file"));
        if (source?.sheet) {
          node.textContent = serializedDirectStylesheet(source.sheet);
          node.dataset.chiseloCssSource = encodeBase64(window.ChiseloCSSWriteback.sourceText(source.sheet));
        }
        continue;
      }
      cleanDirectExportNode(node);
      stripChiseloAttributes(node);
    }

    return `${directHadDoctype ? "<!doctype html>\n" : ""}${cloneRoot.outerHTML}`;
  }

  function escapeStyleRawText(css) {
    return String(css || "").replace(/<\/style/gi, "<\\/style");
  }

  function syncDirectStylesheetTextForExport(doc, cloneRoot) {
    const isExportableInlineStyle = (node) => (
      !node.hasAttribute("data-chiselo-style")
      && !node.hasAttribute("data-chiselo-linked-stylesheet-file")
    );
    const sourceStyles = [...doc.querySelectorAll("style")].filter(isExportableInlineStyle);
    const cloneStyles = [...cloneRoot.querySelectorAll("style")].filter(isExportableInlineStyle);
    sourceStyles.forEach((node, index) => {
      if (!node.sheet || !cloneStyles[index]) return;
      let cssText = "";
      try {
        cssText = window.ChiseloCSSWriteback.sourceText(node.sheet);
      } catch {
        cssText = serializedDirectStylesheet(node.sheet);
      }
      cloneStyles[index].textContent = escapeStyleRawText(cssText);
    });
  }

  function serializedDirectStylesheet(sheet) {
    try {
      return escapeStyleRawText([...(sheet?.cssRules || [])].map((rule) => rule.cssText).join("\n"));
    } catch {
      return "";
    }
  }

  function cleanDirectExportNode(node) {
    window.ChiseloRuntimeSafety.restoreNode(node, directIntegrityToken);
    restoreDirectExportAttribute(node, "contenteditable", "data-chiselo-edit-contenteditable");
    restoreDirectExportAttribute(node, "spellcheck", "data-chiselo-edit-spellcheck");
    for (const name of DIRECT_EDIT_STYLE_VARS) {
      node.style?.removeProperty?.(name);
    }
    if (node.hasAttribute?.("style") && !node.getAttribute("style").trim()) {
      node.removeAttribute("style");
    }
  }

  function restoreDirectExportAttribute(node, attributeName, markerName) {
    if (!node.hasAttribute?.(markerName)) return;
    const previousValue = node.getAttribute(markerName);
    if (previousValue === DIRECT_EDIT_MISSING_ATTR) {
      node.removeAttribute(attributeName);
    } else {
      node.setAttribute(attributeName, previousValue ?? "");
    }
  }

  function stripChiseloAttributes(node) {
    for (const attribute of [...node.attributes]) {
      if (attribute.name.startsWith("data-chiselo")) {
        node.removeAttribute(attribute.name);
      }
    }
  }

  function getHTMLSummary() {
    const doc = directFrame?.contentDocument;
    if (!doc) return { mode: editorMode, elementCount: 0, exportedLength: 0 };
    const elements = [...doc.querySelectorAll("[data-chiselo-id]")];
    return {
      mode: editorMode,
      width: directCanvas().width,
      height: directCanvas().height,
      elementCount: elements.length,
      textElementCount: elements.filter((node) => normalizedText(node).length > 0).length,
      exportedLength: exportDirectHTML().length
    };
  }

  function getImportDiagnostics(options = {}) {
    const doc = directFrame?.contentDocument;
    if (!doc) {
      return {
        mode: editorMode,
        imageCount: 0,
        brokenImages: 0,
        embeddedImages: 0,
        mediaCount: 0,
        brokenMedia: 0,
        svgCount: 0,
        tableCount: 0,
        spanTableCount: 0,
        scriptCount: 0,
        iframeCount: 0,
        canvasCount: 0,
        shadowRootCount: 0,
        runtimeRootCount: 0,
        externalResourceCount: 0,
        overlayBlockerCount: 0,
        runtimeRiskCount: 0,
        pptxEffectRiskCount: 0,
        visualChangeCount: 0,
        revertableVisualChangeCount: 0,
        responsiveRuleCount: 0,
        responsiveLayoutRiskCount: 0,
        responsiveReviewWidths: [],
        responsiveChangeCount: 0,
        responsiveChangeElementId: null,
        responsiveChangeElementIds: [],
        responsiveChangeItems: [],
        stylesheetCount: 0,
        externalStylesheetCount: 0,
        externalStylesheetAffectedChangeCount: 0,
        externalStylesheetAffectedChangeElementId: null,
        externalStylesheetAffectedChangeElementIds: [],
        inlineStyleChangeCount: 0,
        stylesheetRuleWritebackCount: 0,
        stylesheetRuleWritebackSelectors: [],
        pptxTextObjectCount: 0,
        pptxImageObjectCount: 0,
        pptxShapeObjectCount: 0,
        pptxReviewObjectCount: 0,
        pptxFallbackObjectCount: 0,
        pptxTextElementId: null,
        pptxImageElementId: null,
        pptxShapeElementId: null,
        pptxReviewElementId: null,
        pptxFallbackElementId: null,
        pptxTextElementIds: [],
        pptxImageElementIds: [],
        pptxShapeElementIds: [],
        pptxReviewElementIds: [],
        pptxFallbackElementIds: [],
        cleanExport: true,
        sourceCleanlinessScore: 100,
        exportArtifactCount: 0,
        textOverflowCount: 0,
        outOfBoundsCount: 0,
        clippedGeometryCount: 0,
        clipContainerCount: 0,
        clippedContentCount: 0,
        tableClipRiskCount: 0,
        layoutManagedObjectCount: 0,
        overlapCount: 0,
        resourceElementId: null,
        tableElementId: null,
        svgElementId: null,
        textOverflowElementId: null,
        outOfBoundsElementId: null,
        clippedGeometryElementId: null,
        clipContainerElementId: null,
        tableClipRiskElementId: null,
        layoutManagedObjectElementId: null,
        overlapElementId: null,
        runtimeRiskElementId: null,
        pptxEffectRiskElementId: null,
        visualChangeElementId: null,
        visualChangeElementIds: [],
        visualChangeItems: [],
        visualChangeCanvasWidth: 0,
        visualChangeCanvasHeight: 0,
        issues: []
      };
    }

    const images = [...doc.querySelectorAll("img")];
    const media = [...doc.querySelectorAll("video, audio")];
    const tables = [...doc.querySelectorAll("table")];
    const svgNodes = [...doc.querySelectorAll("svg")];
    const svgImageNodes = images.filter((image) => (image.getAttribute("src") || "").startsWith("data:image/svg"));
    const svgCount = svgNodes.length + svgImageNodes.length;
    const exported = typeof options.exportedHTML === "string" ? options.exportedHTML : exportDirectHTML();
    const exportCleanliness = collectExportCleanlinessDiagnostics(exported);
    const issues = [];
    const runtimeDiagnostics = collectRuntimeCompatibilityDiagnostics(doc, issues);
    const brokenImageNodes = images.filter((image) => image.dataset.chiseloResourceState === "broken");
    const brokenMediaNodes = media.filter((node) => node.dataset.chiseloResourceState === "broken");
    const spanTables = tables.filter((table) => table.querySelector("[rowspan], [colspan]"));
    const tableTargetElementId = optionalDirectId(spanTables[0] || tables[0] || null);
    const svgTargetElementId = optionalDirectId(svgNodes[0] || svgImageNodes[0] || null);
    const cleanExport = exportCleanliness.exportArtifactCount === 0;

    for (const image of brokenImageNodes) {
      addDiagnosticIssue(issues, {
        kind: "broken-image",
        severity: "error",
        title: "图片断链",
        detail: diagnosticResourceDetail(image, "图片资源无法加载"),
        elementId: ensureDirectId(image)
      });
    }

    for (const node of brokenMediaNodes) {
      addDiagnosticIssue(issues, {
        kind: "broken-media",
        severity: "error",
        title: "媒体断链",
        detail: diagnosticResourceDetail(node, "音视频资源无法加载"),
        elementId: ensureDirectId(node)
      });
    }

    if (spanTables.length > 0) {
      addDiagnosticIssue(issues, {
        kind: "span-table",
        severity: "warning",
        title: "合并单元格",
        detail: `${spanTables.length} 个表格含合并单元格，导出到 PPTX 后需要复核`,
        elementId: ensureDirectId(spanTables[0])
      });
    }

    if (!cleanExport) {
      addDiagnosticIssue(issues, {
        kind: "dirty-export",
        severity: "error",
        title: "导出不干净",
        detail: "HTML 中仍包含编辑器临时标记或编辑态变量"
      });
    }

    const pptxEffectDiagnostics = collectPPTXEffectDiagnostics(doc, issues);
    const visualDiffDiagnostics = collectVisualDiffDiagnostics(doc, issues);
    const sourceMaturityDiagnostics = collectSourceMaturityDiagnostics(doc, visualDiffDiagnostics, issues);
    const precisionEditingDiagnostics = collectPrecisionEditingDiagnostics(doc, issues);
    const layoutDiagnostics = collectLayoutDiagnostics(doc, issues);
    const canvas = directCanvas();
    const pptxMappingDiagnostics = collectPPTXMappingDiagnostics(doc, {
      tableCount: tables.length,
      svgCount,
      tableElementId: tableTargetElementId,
      svgElementId: svgTargetElementId,
      runtimeDiagnostics,
      pptxEffectDiagnostics,
      layoutDiagnostics
    });
    return {
      mode: editorMode,
      imageCount: images.length,
      brokenImages: brokenImageNodes.length,
      embeddedImages: images.filter((image) => (image.getAttribute("src") || "").startsWith("data:")).length,
      mediaCount: media.length,
      brokenMedia: brokenMediaNodes.length,
      svgCount,
      tableCount: tables.length,
      spanTableCount: spanTables.length,
      scriptCount: runtimeDiagnostics.scriptCount,
      iframeCount: runtimeDiagnostics.iframeCount,
      canvasCount: runtimeDiagnostics.canvasCount,
      shadowRootCount: runtimeDiagnostics.shadowRootCount,
      runtimeRootCount: runtimeDiagnostics.runtimeRootCount,
      externalResourceCount: runtimeDiagnostics.externalResourceCount,
      overlayBlockerCount: runtimeDiagnostics.overlayBlockerCount,
      runtimeRiskCount: runtimeDiagnostics.runtimeRiskCount,
      pptxEffectRiskCount: pptxEffectDiagnostics.pptxEffectRiskCount,
      visualChangeCount: visualDiffDiagnostics.visualChangeCount,
      revertableVisualChangeCount: visualDiffDiagnostics.revertableVisualChangeCount,
      responsiveRuleCount: sourceMaturityDiagnostics.responsiveRuleCount,
      responsiveLayoutRiskCount: sourceMaturityDiagnostics.responsiveLayoutRiskCount,
      responsiveReviewWidths: sourceMaturityDiagnostics.responsiveReviewWidths,
      responsiveChangeCount: sourceMaturityDiagnostics.responsiveChangeCount,
      responsiveChangeElementId: sourceMaturityDiagnostics.responsiveChangeElementId,
      responsiveChangeElementIds: sourceMaturityDiagnostics.responsiveChangeElementIds,
      responsiveChangeItems: sourceMaturityDiagnostics.responsiveChangeItems,
      stylesheetCount: sourceMaturityDiagnostics.stylesheetCount,
      externalStylesheetCount: sourceMaturityDiagnostics.externalStylesheetCount,
      externalStylesheetAffectedChangeCount: sourceMaturityDiagnostics.externalStylesheetAffectedChangeCount,
      externalStylesheetAffectedChangeElementId: sourceMaturityDiagnostics.externalStylesheetAffectedChangeElementId,
      externalStylesheetAffectedChangeElementIds: sourceMaturityDiagnostics.externalStylesheetAffectedChangeElementIds,
      inlineStyleChangeCount: visualDiffDiagnostics.inlineStyleChangeCount,
      stylesheetRuleWritebackCount: sourceMaturityDiagnostics.stylesheetRuleWritebackCount,
      stylesheetRuleWritebackSelectors: sourceMaturityDiagnostics.stylesheetRuleWritebackSelectors,
      pptxTextObjectCount: pptxMappingDiagnostics.pptxTextObjectCount,
      pptxImageObjectCount: pptxMappingDiagnostics.pptxImageObjectCount,
      pptxShapeObjectCount: pptxMappingDiagnostics.pptxShapeObjectCount,
      pptxReviewObjectCount: pptxMappingDiagnostics.pptxReviewObjectCount,
      pptxFallbackObjectCount: pptxMappingDiagnostics.pptxFallbackObjectCount,
      pptxTextElementId: pptxMappingDiagnostics.pptxTextElementId,
      pptxImageElementId: pptxMappingDiagnostics.pptxImageElementId,
      pptxShapeElementId: pptxMappingDiagnostics.pptxShapeElementId,
      pptxReviewElementId: pptxMappingDiagnostics.pptxReviewElementId,
      pptxFallbackElementId: pptxMappingDiagnostics.pptxFallbackElementId,
      pptxTextElementIds: pptxMappingDiagnostics.pptxTextElementIds,
      pptxImageElementIds: pptxMappingDiagnostics.pptxImageElementIds,
      pptxShapeElementIds: pptxMappingDiagnostics.pptxShapeElementIds,
      pptxReviewElementIds: pptxMappingDiagnostics.pptxReviewElementIds,
      pptxFallbackElementIds: pptxMappingDiagnostics.pptxFallbackElementIds,
      cleanExport,
      sourceCleanlinessScore: exportCleanliness.sourceCleanlinessScore,
      exportArtifactCount: exportCleanliness.exportArtifactCount,
      textOverflowCount: layoutDiagnostics.textOverflowCount,
      outOfBoundsCount: layoutDiagnostics.outOfBoundsCount,
      clippedGeometryCount: layoutDiagnostics.clippedGeometryCount,
      clipContainerCount: precisionEditingDiagnostics.clipContainerCount,
      clippedContentCount: precisionEditingDiagnostics.clippedContentCount,
      tableClipRiskCount: precisionEditingDiagnostics.tableClipRiskCount,
      layoutManagedObjectCount: precisionEditingDiagnostics.layoutManagedObjectCount,
      overlapCount: layoutDiagnostics.overlapCount,
      resourceElementId: optionalDirectId(brokenImageNodes[0] || brokenMediaNodes[0] || images[0] || media[0] || null),
      tableElementId: tableTargetElementId,
      svgElementId: svgTargetElementId,
      textOverflowElementId: layoutDiagnostics.textOverflowElementId,
      outOfBoundsElementId: layoutDiagnostics.outOfBoundsElementId,
      clippedGeometryElementId: layoutDiagnostics.clippedGeometryElementId,
      clipContainerElementId: precisionEditingDiagnostics.clipContainerElementId,
      tableClipRiskElementId: precisionEditingDiagnostics.tableClipRiskElementId,
      layoutManagedObjectElementId: precisionEditingDiagnostics.layoutManagedObjectElementId,
      overlapElementId: layoutDiagnostics.overlapElementId,
      runtimeRiskElementId: runtimeDiagnostics.runtimeRiskElementId,
      pptxEffectRiskElementId: pptxEffectDiagnostics.pptxEffectRiskElementId,
      visualChangeElementId: visualDiffDiagnostics.visualChangeElementId,
      visualChangeElementIds: visualDiffDiagnostics.visualChangeElementIds,
      visualChangeItems: visualDiffDiagnostics.visualChangeItems,
      visualChangeCanvasWidth: canvas.width,
      visualChangeCanvasHeight: canvas.height,
      issues
    };
  }

  function collectExportCleanlinessDiagnostics(exported) {
    const text = String(exported || "");
    const artifactCount = [
      /\sdata-chiselo[\w-]*=/gi,
      /data-chiselo-base/gi,
      /data-chiselo-style/gi,
      /--chiselo-edit-[\w-]+/gi
    ].reduce((total, pattern) => total + ((text.match(pattern) || []).length), 0);

    return {
      exportArtifactCount: artifactCount,
      sourceCleanlinessScore: Math.max(0, 100 - Math.min(100, artifactCount * 25))
    };
  }

  function collectRuntimeCompatibilityDiagnostics(doc, issues) {
    const scripts = [...doc.querySelectorAll("script")].filter((node) => !node.hasAttribute("data-chiselo-style"));
    const iframes = [...doc.querySelectorAll("iframe")];
    const canvases = [...doc.querySelectorAll("canvas")];
    const runtimeRoots = [...doc.querySelectorAll(DIRECT_RUNTIME_ROOT_SELECTOR)].filter((node) => node !== doc.body && node !== doc.documentElement);
    const shadowHosts = collectShadowRootHosts(doc);
    const externalResources = collectExternalRuntimeResources(doc);
    const overlayBlockers = collectSelectionBlockingOverlays(doc);
    const staticBodyNodes = visibleBodyObjectCount(doc);
    const scriptHeavyRuntime = scripts.length > 0 && (runtimeRoots.length > 0 || staticBodyNodes <= Math.max(4, scripts.length));
    let runtimeRiskCount = 0;
    let runtimeRiskElementId = null;

    if (scriptHeavyRuntime) {
      runtimeRiskCount += 1;
      const element = runtimeRoots[0] || doc.body;
      runtimeRiskElementId = runtimeRiskElementId || optionalDirectId(element);
      addDiagnosticIssue(issues, {
        kind: "runtime-rendered",
        severity: "warning",
        title: "脚本渲染页面",
        detail: "内容可能由脚本实时渲染，部分模块会在导入后替换或重绘",
        elementId: optionalDirectId(element)
      });
    }

    if (iframes.length > 0) {
      runtimeRiskCount += iframes.length;
      runtimeRiskElementId = runtimeRiskElementId || optionalDirectId(iframes[0]);
      addDiagnosticIssue(issues, {
        kind: "iframe-content",
        severity: "warning",
        title: "嵌入页面",
        detail: `${iframes.length} 个嵌入页面无法像普通模块一样直接精修`,
        elementId: optionalDirectId(iframes[0])
      });
    }

    if (canvases.length > 0) {
      runtimeRiskCount += canvases.length;
      runtimeRiskElementId = runtimeRiskElementId || optionalDirectId(canvases[0]);
      addDiagnosticIssue(issues, {
        kind: "canvas-content",
        severity: "warning",
        title: "画布内容",
        detail: `${canvases.length} 个画布区域通常只能按整体对象处理`,
        elementId: optionalDirectId(canvases[0])
      });
    }

    if (shadowHosts.length > 0) {
      runtimeRiskCount += shadowHosts.length;
      runtimeRiskElementId = runtimeRiskElementId || optionalDirectId(shadowHosts[0]);
      addDiagnosticIssue(issues, {
        kind: "shadow-content",
        severity: "warning",
        title: "封装组件",
        detail: `${shadowHosts.length} 个封装组件可能无法完整展开为可编辑对象`,
        elementId: optionalDirectId(shadowHosts[0])
      });
    }

    if (overlayBlockers.length > 0) {
      runtimeRiskCount += overlayBlockers.length;
      runtimeRiskElementId = runtimeRiskElementId || optionalDirectId(overlayBlockers[0]);
      addDiagnosticIssue(issues, {
        kind: "selection-overlay",
        severity: "warning",
        title: "遮罩挡住选择",
        detail: `${overlayBlockers.length} 个透明遮罩已在编辑中临时穿透，导出前建议复核`,
        elementId: optionalDirectId(overlayBlockers[0])
      });
    }

    if (externalResources.length > 0) {
      runtimeRiskCount += externalResources.length;
      runtimeRiskElementId = runtimeRiskElementId || optionalDirectId(externalResources[0]);
      addDiagnosticIssue(issues, {
        kind: "external-runtime-resource",
        severity: "warning",
        title: "外部运行资源",
        detail: `${externalResources.length} 个外部脚本/样式/框架资源可能影响离线编辑和导出`,
        elementId: optionalDirectId(externalResources[0])
      });
    }

    return {
      scriptCount: scripts.length,
      iframeCount: iframes.length,
      canvasCount: canvases.length,
      shadowRootCount: shadowHosts.length,
      runtimeRootCount: runtimeRoots.length,
      externalResourceCount: externalResources.length,
      overlayBlockerCount: overlayBlockers.length,
      runtimeRiskCount,
      runtimeRiskElementId
    };
  }

  function collectShadowRootHosts(doc) {
    const hosts = [];
    for (const node of doc.querySelectorAll("*")) {
      if (node.shadowRoot) hosts.push(node);
    }
    return hosts;
  }

  function collectExternalRuntimeResources(doc) {
    const resources = [
      ...doc.querySelectorAll("script[src]"),
      ...doc.querySelectorAll("link[rel~='stylesheet'][href]"),
      ...doc.querySelectorAll("iframe[src]")
    ];
    return resources.filter((node) => {
      const value = node.getAttribute("src") || node.getAttribute("href") || "";
      if (!value || value.startsWith("data:") || value.startsWith("blob:")) return false;
      try {
        const url = new URL(value, directBaseHref || doc.baseURI);
        return url.protocol === "http:" || url.protocol === "https:";
      } catch {
        return false;
      }
    });
  }

  function collectSelectionBlockingOverlays(doc) {
    return [...doc.querySelectorAll("[data-chiselo-selection-pass-through='true']")]
      .filter((node) => node.isConnected);
  }

  function visibleBodyObjectCount(doc) {
    return [...doc.body.querySelectorAll("body *")]
      .slice(0, 80)
      .filter((node) => {
        if (node.matches?.("script,style,meta,link,title")) return false;
        if (!isDirectNodeVisible(node)) return false;
        const rect = node.getBoundingClientRect();
        return rect.width >= 4 && rect.height >= 4;
      }).length;
  }

  function collectVisualDiffDiagnostics(doc, issues) {
    if (!directVisualBaseline?.entries) {
      return {
        visualChangeCount: 0,
        visualChangeElementId: null,
        visualChangeElementIds: [],
        visualChangeItems: [],
        visualChangeRecords: [],
        revertableVisualChangeCount: 0,
        inlineStyleChangeCount: 0
      };
    }

    const current = captureDirectVisualSnapshot(doc);
    const records = [];

    for (const [key, currentEntry] of current.entries) {
      const baselineEntry = directVisualBaseline.entries.get(key);
      const changeKind = baselineEntry ? visualEntryChangeKind(baselineEntry, currentEntry) : "新增对象";
      if (!changeKind) continue;
      records.push({ key, kind: changeKind, before: baselineEntry, after: currentEntry });
    }

    for (const key of directVisualBaseline.entries.keys()) {
      if (current.entries.has(key)) continue;
      records.push({ key, kind: "删除对象", before: directVisualBaseline.entries.get(key), after: null });
    }

    const filteredRecords = filterVisualChangeRecords(records);
    const changedKinds = new Set();
    let revertableVisualChangeCount = 0;
    let inlineStyleChangeCount = 0;
    let firstElementId = null;
    const targetElementIds = [];
    const visualChangeItems = [];

    for (const record of filteredRecords) {
      changedKinds.add(record.kind);
      const revertInfo = visualChangeRevertInfo(record.kind, record.before, record.after);
      if (revertInfo.canRevert) revertableVisualChangeCount += 1;
      if (visualChangeWritebackKind(record.before, record.after) === "inline-style") inlineStyleChangeCount += 1;
      if (visualChangeItems.length < MAX_VISUAL_CHANGE_PREVIEW_ITEMS) {
        visualChangeItems.push(visualChangePreviewItem({
          key: record.key,
          kind: record.kind,
          before: record.before,
          after: record.after,
          revertInfo
        }));
      }
      const elementId = (record.after || record.before)?.elementId;
      if (elementId) {
        if (!firstElementId) firstElementId = elementId;
        if (record.after) targetElementIds.push(elementId);
      }
    }

    const count = filteredRecords.length;
    if (count > 0) {
      const detail = [...changedKinds].slice(0, 4).join("、");
      addDiagnosticIssue(issues, {
        kind: "visual-change",
        severity: "warning",
        title: "视觉变更",
        detail: `${count} 个对象相对打开时发生变化：${detail}`,
        elementId: firstElementId
      });
    }

    return {
      visualChangeCount: count,
      visualChangeElementId: firstElementId,
      visualChangeElementIds: [...new Set(targetElementIds)],
      visualChangeItems,
      visualChangeRecords: filteredRecords,
      revertableVisualChangeCount,
      inlineStyleChangeCount
    };
  }

  function filterVisualChangeRecords(records) {
    return visualChangeLogic.filterRecords(records);
  }

  function visualChangePreviewItem(input) {
    return visualChangeLogic.previewItem(input);
  }

  function visualChangeWritebackKind(before, after) {
    return visualChangeLogic.writebackKind(before, after);
  }

  function visualChangeIsLocalFrameStabilityOnly(before, after) {
    return visualChangeLogic.isLocalFrameStabilityOnly(before, after);
  }

  function visualChangeRevertInfo(kind, before, after) {
    return visualChangeLogic.revertInfo(kind, before, after);
  }

  function visualEntryChangeKind(before, after) {
    return visualChangeLogic.entryChangeKind(before, after);
  }

  function collectSourceMaturityDiagnostics(doc, visualDiffDiagnostics, issues) {
    const styleNodes = [...doc.querySelectorAll("style")].filter((node) => !node.hasAttribute("data-chiselo-style"));
    const stylesheetLinks = [...doc.querySelectorAll("link[rel~='stylesheet'][href]")];
    const responsiveRuleCount = countResponsiveRules(doc, styleNodes);
    const responsiveReviewWidths = collectResponsiveReviewWidths(doc, styleNodes);
    const responsiveLayoutRiskCount = responsiveRuleCount + countResponsiveLayoutNodes(doc);
    const responsiveChangeDiagnostics = collectResponsiveChangeDiagnostics(doc, visualDiffDiagnostics, {
      responsiveRuleCount,
      responsiveLayoutRiskCount,
      responsiveReviewWidths
    });
    const stylesheetCount = styleNodes.length + stylesheetLinks.length;
    const externalStylesheetCount = stylesheetLinks.filter((node) => isExternalResource(node.getAttribute("href") || "", doc)).length;
    const changedObjects = Number(visualDiffDiagnostics.visualChangeCount || 0);
    const inlineStyleChangeCount = Number(visualDiffDiagnostics.inlineStyleChangeCount || 0);
    const stylesheetRuleWritebackDiagnostics = currentStylesheetRuleWritebackDiagnostics(doc);
    const stylesheetRuleWritebackCount = stylesheetRuleWritebackDiagnostics.count;
    const externalStylesheetAffectedChangeDiagnostics = collectExternalStylesheetAffectedChangeDiagnostics(doc, visualDiffDiagnostics, externalStylesheetCount);

    if (changedObjects > 0 && responsiveLayoutRiskCount > 0) {
      const affected = responsiveChangeDiagnostics.responsiveChangeCount;
      addDiagnosticIssue(issues, {
        kind: "responsive-review",
        severity: "warning",
        title: "多宽度复核",
        detail: affected > 0
          ? `${affected} 个已修改对象处在响应式布局影响链里，建议重点检查${responsiveWidthSummary(responsiveReviewWidths)}`
          : `检测到 ${responsiveRuleCount} 条响应式规则或网格/弹性布局，修改后建议检查${responsiveWidthSummary(responsiveReviewWidths)}`,
        elementId: responsiveChangeDiagnostics.responsiveChangeElementId
      });
    }

    if (inlineStyleChangeCount > 0 && stylesheetCount > 0) {
      addDiagnosticIssue(issues, {
        kind: "source-pollution-review",
        severity: "warning",
        title: "源码改写复核",
        detail: `${inlineStyleChangeCount} 个变化对象改动了 inline style；若原稿依赖 class/stylesheet，保存前建议确认源码仍可维护`
      });
    }

    if (stylesheetRuleWritebackCount > 0) {
      addDiagnosticIssue(issues, {
        kind: "stylesheet-rule-writeback",
        severity: "info",
        title: "样式表写回",
        detail: `${stylesheetRuleWritebackCount} 次样式修改已写入本地 class 规则，源码比 inline style 更易维护`
      });
    }

    if (externalStylesheetAffectedChangeDiagnostics.count > 0) {
      addDiagnosticIssue(issues, {
        kind: "stylesheet-edit-review",
        severity: "warning",
        title: "外部样式表",
        detail: `${externalStylesheetAffectedChangeDiagnostics.count} 个已修改对象可能受 ${externalStylesheetCount} 个外部样式表影响，保存前建议复核宽度和 class 效果`,
        elementId: externalStylesheetAffectedChangeDiagnostics.elementId
      });
    }

    return {
      responsiveRuleCount,
      responsiveLayoutRiskCount,
      responsiveReviewWidths,
      responsiveChangeCount: responsiveChangeDiagnostics.responsiveChangeCount,
      responsiveChangeElementId: responsiveChangeDiagnostics.responsiveChangeElementId,
      responsiveChangeElementIds: responsiveChangeDiagnostics.responsiveChangeElementIds,
      responsiveChangeItems: responsiveChangeDiagnostics.responsiveChangeItems,
      stylesheetCount,
      externalStylesheetCount,
      externalStylesheetAffectedChangeCount: externalStylesheetAffectedChangeDiagnostics.count,
      externalStylesheetAffectedChangeElementId: externalStylesheetAffectedChangeDiagnostics.elementId,
      externalStylesheetAffectedChangeElementIds: externalStylesheetAffectedChangeDiagnostics.elementIds,
      stylesheetRuleWritebackCount,
      stylesheetRuleWritebackSelectors: stylesheetRuleWritebackDiagnostics.selectors
    };
  }

  function collectExternalStylesheetAffectedChangeDiagnostics(doc, visualDiffDiagnostics, externalStylesheetCount) {
    if (!(externalStylesheetCount > 0)) {
      return { count: 0, elementId: null, elementIds: [] };
    }

    const records = visualDiffDiagnostics?.visualChangeRecords || [];
    if (!records.length) return { count: 0, elementId: null, elementIds: [] };

    const elementIds = [];
    const seen = new Set();
    for (const record of records) {
      const entry = record.after || record.before;
      const elementId = entry?.elementId || null;
      if (!elementId || seen.has(elementId)) continue;
      const node = doc.querySelector(`[data-chiselo-id="${cssEscape(elementId)}"]`);
      if (!node || !nodeMayBeStyledByExternalSheet(node)) continue;
      seen.add(elementId);
      elementIds.push(elementId);
    }

    return {
      count: elementIds.length,
      elementId: elementIds[0] || null,
      elementIds
    };
  }

  function nodeMayBeStyledByExternalSheet(node) {
    if (!node || node === node.ownerDocument?.documentElement) return false;
    if (node.id || (node.classList && node.classList.length > 0)) return true;
    const tag = node.tagName?.toLowerCase?.() || "";
    if (!tag) return false;
    return !["html", "head", "body", "script", "style", "meta", "link", "title"].includes(tag);
  }

  function currentStylesheetRuleWritebackDiagnostics(doc) {
    const baselineRules = directVisualBaseline?.stylesheetRules;
    if (!baselineRules) return { count: 0, selectors: [] };

    const currentRules = captureDirectStylesheetSnapshot(doc);
    const selectors = [];
    for (const [key, beforeRule] of baselineRules.entries()) {
      const afterRule = currentRules.get(key);
      if (!afterRule || String(beforeRule.styleText || "") === String(afterRule.styleText || "")) continue;
      selectors.push(afterRule.selector || beforeRule.selector);
    }
    return {
      count: selectors.length,
      selectors: uniqueIds(selectors)
    };
  }

  function collectResponsiveChangeDiagnostics(doc, visualDiffDiagnostics, context) {
    const output = {
      responsiveChangeCount: 0,
      responsiveChangeElementId: null,
      responsiveChangeElementIds: [],
      responsiveChangeItems: []
    };
    const records = visualDiffDiagnostics?.visualChangeRecords || [];
    if (!records.length || !(context.responsiveLayoutRiskCount > 0)) return output;

    const seen = new Set();
    const elementIds = [];
    for (const record of records) {
      const elementId = record?.after?.elementId || record?.before?.elementId;
      if (!elementId || seen.has(elementId)) continue;
      seen.add(elementId);

      const node = doc.querySelector(`[data-chiselo-id="${cssEscape(elementId)}"]`);
      if (!node) continue;
      const influence = responsiveInfluence(node, context);
      const reason = influence.reason;
      if (!reason) continue;

      output.responsiveChangeCount += 1;
      elementIds.push(elementId);
      if (!output.responsiveChangeElementId) output.responsiveChangeElementId = elementId;
      if (output.responsiveChangeItems.length < MAX_VISUAL_CHANGE_PREVIEW_ITEMS) {
        const revertInfo = visualChangeRevertInfo(record.kind, record.before, record.after);
        const item = visualChangePreviewItem({
          key: record.key,
          kind: record.kind,
          before: record.before,
          after: record.after,
          revertInfo
        });
        output.responsiveChangeItems.push({
          ...item,
          detail: `${item.detail || "对象发生变化。"} ${reason}，请检查${responsiveWidthSummary(context.responsiveReviewWidths)}。`,
          beforeValue: influence.reviewWidths.length ? `建议宽度 ${influence.reviewWidths.join(" / ")}px` : item.beforeValue,
          afterValue: reason,
          responsiveReason: reason,
          responsiveReviewWidths: influence.reviewWidths,
          responsiveRuleCount: context.responsiveRuleCount || 0,
          responsiveLayoutKind: influence.layoutKind
        });
      }
    }

    output.responsiveChangeElementIds = uniqueIds(elementIds);
    return output;
  }

  function responsiveInfluence(node, context) {
    const rulePart = context.responsiveRuleCount > 0 ? `${context.responsiveRuleCount} 条 @media/@container 规则` : "";
    const chainReason = responsiveLayoutChainReason(node);
    const matchesResponsiveRule = rulePart && nodeLikelyMatchesResponsiveSelector(node);
    let reason = null;
    if (rulePart && chainReason) reason = `${rulePart}，且位于${chainReason}内`;
    else if (chainReason) reason = `位于${chainReason}内`;
    else if (matchesResponsiveRule) reason = `匹配页面中的${rulePart}`;
    return {
      reason,
      layoutKind: chainReason,
      reviewWidths: context.responsiveReviewWidths || []
    };
  }

  function responsiveLayoutChainReason(node) {
    const doc = node.ownerDocument;
    let current = node;
    while (current && current !== doc.documentElement) {
      const style = doc.defaultView.getComputedStyle(current);
      if (style.display.includes("grid")) return current === node ? "网格布局对象" : "网格布局容器";
      if (style.display.includes("flex")) return current === node ? "弹性布局对象" : "弹性布局容器";
      if (style.position === "sticky") return current === node ? "粘性定位对象" : "粘性定位容器";
      current = current.parentElement;
    }
    return null;
  }

  function nodeLikelyMatchesResponsiveSelector(node) {
    const id = node.id ? `#${cssEscape(node.id)}` : "";
    const classes = [...(node.classList || [])].slice(0, 4).map((name) => `.${cssEscape(name)}`);
    const tag = node.tagName?.toLowerCase?.() || "";
    const selectors = [id, ...classes, tag].filter(Boolean);
    if (!selectors.length) return false;
    const styleText = [...node.ownerDocument.querySelectorAll("style")]
      .filter((style) => !style.hasAttribute("data-chiselo-style"))
      .map((style) => style.textContent || "")
      .join("\n");
    if (!/@media\b|@container\b/i.test(styleText)) return false;
    return selectors.some((selector) => styleText.includes(selector));
  }

  function countResponsiveRules(doc, styleNodes) {
    let count = 0;
    for (const node of styleNodes) {
      count += (node.textContent.match(/@media\b|@container\b/gi) || []).length;
    }

    for (const sheet of doc.styleSheets || []) {
      if (styleNodes.includes(sheet.ownerNode)) continue;
      try {
        for (const rule of sheet.cssRules || []) {
          if (rule.type === CSSRule.MEDIA_RULE || rule.type === CSSRule.CONTAINER_RULE) count += 1;
        }
      } catch {
        // Cross-origin stylesheet rules are not readable; external links are reported separately.
      }
    }
    return count;
  }

  function collectResponsiveReviewWidths(doc, styleNodes) {
    const widths = [];
    const addWidth = (value) => {
      const rounded = Math.round(Number(value));
      if (Number.isFinite(rounded) && rounded >= 240 && rounded <= 3840) widths.push(rounded);
    };

    const collectFromText = (text) => {
      const source = String(text || "");
      for (const match of source.matchAll(/@\b(?:media|container)\b[^{]*\((min|max)-width\s*:\s*([0-9.]+)px\)/gi)) {
        const kind = String(match[1] || "").toLowerCase();
        const width = Number(match[2]);
        if (!Number.isFinite(width)) continue;
        addWidth(width);
        addWidth(width - 1);
        addWidth(width + 1);
      }
    };

    for (const node of styleNodes) {
      collectFromText(node.textContent || "");
    }

    for (const sheet of doc.styleSheets || []) {
      if (styleNodes.includes(sheet.ownerNode)) continue;
      try {
        for (const rule of sheet.cssRules || []) {
          if (rule.type === CSSRule.MEDIA_RULE || rule.type === CSSRule.CONTAINER_RULE) {
            collectFromText(rule.conditionText || rule.cssText || "");
          }
        }
      } catch {
        // Cross-origin stylesheet rules are not readable; external links are reported separately.
      }
    }

    return [...new Set(widths)].sort((left, right) => left - right).slice(0, 6);
  }

  function responsiveWidthSummary(widths) {
    const usable = (widths || []).filter((width) => Number.isFinite(Number(width)) && Number(width) > 0);
    if (!usable.length) return "窄屏和宽屏";
    return `断点附近宽度（${usable.slice(0, 4).join(" / ")}px）`;
  }

  function countResponsiveLayoutNodes(doc) {
    return diagnosticLayoutNodes(doc)
      .slice(0, 120)
      .filter((node) => {
        const style = doc.defaultView.getComputedStyle(node);
        return style.display.includes("grid") || style.display.includes("flex") || style.position === "sticky";
      }).length;
  }

  function isExternalResource(value, doc) {
    if (!value || value.startsWith("data:") || value.startsWith("blob:")) return false;
    try {
      const url = new URL(value, directBaseHref || doc.baseURI);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }

  function collectPPTXMappingDiagnostics(doc, context) {
    const nodes = diagnosticLayoutNodes(doc).slice(0, MAX_HTML_DIAGNOSTIC_NODES);
    let textCount = 0;
    let imageCount = 0;
    let shapeCount = 0;
    let textElementId = null;
    let imageElementId = null;
    let shapeElementId = null;
    const textElementIds = [];
    const imageElementIds = [];
    const shapeElementIds = [];

    for (const node of nodes) {
      if (node.matches?.("script,style,meta,link,title,defs")) continue;
      if (node.matches?.("table,thead,tbody,tfoot,tr,td,th,caption,svg,canvas,iframe")) continue;

      if (node.matches?.("img")) {
        imageCount += 1;
        const elementId = ensureDirectId(node);
        if (!imageElementId) imageElementId = elementId;
        imageElementIds.push(elementId);
        continue;
      }

      if (isPPTXTextObject(node)) {
        textCount += 1;
        const elementId = ensureDirectId(node);
        if (!textElementId) textElementId = elementId;
        textElementIds.push(elementId);
        continue;
      }

      if (isPPTXShapeObject(node)) {
        shapeCount += 1;
        const elementId = ensureDirectId(node);
        if (!shapeElementId) shapeElementId = elementId;
        shapeElementIds.push(elementId);
      }
    }

    const runtime = context.runtimeDiagnostics || {};
    const reviewCount = Math.max(0,
      Number(context.tableCount || 0)
      + Number(context.svgCount || 0)
      + Number(context.pptxEffectDiagnostics?.pptxEffectRiskCount || 0)
      + Number(context.layoutDiagnostics?.overlapCount || 0)
    );
    const fallbackCount = Math.max(0,
      Number(runtime.iframeCount || 0)
      + Number(runtime.canvasCount || 0)
      + Number(runtime.shadowRootCount || 0)
      + Number(runtime.runtimeRootCount || 0)
    );
    const reviewElementIds = pptxReviewElementIds(doc, context);
    const fallbackElementIds = fallbackCount > 0 ? pptxFallbackElementIds(doc) : [];
    const reviewElementId = reviewElementIds[0] || null;
    const fallbackElementId = fallbackElementIds[0] || null;

    return {
      pptxTextObjectCount: textCount,
      pptxImageObjectCount: imageCount,
      pptxShapeObjectCount: shapeCount,
      pptxReviewObjectCount: reviewCount,
      pptxFallbackObjectCount: fallbackCount,
      pptxTextElementId: textElementId,
      pptxImageElementId: imageElementId,
      pptxShapeElementId: shapeElementId,
      pptxReviewElementId: reviewElementId,
      pptxFallbackElementId: fallbackElementId,
      pptxTextElementIds: uniqueIds(textElementIds),
      pptxImageElementIds: uniqueIds(imageElementIds),
      pptxShapeElementIds: uniqueIds(shapeElementIds),
      pptxReviewElementIds: reviewElementIds,
      pptxFallbackElementIds: fallbackElementIds
    };
  }

  function pptxReviewElementIds(doc, context) {
    const tables = [...doc.querySelectorAll("table")].map(ensureDirectId);
    const svgNodes = [...doc.querySelectorAll("svg")].map(ensureDirectId);
    const svgImages = [...doc.querySelectorAll("img")]
      .filter((image) => (image.getAttribute("src") || "").startsWith("data:image/svg"))
      .map(ensureDirectId);
    return uniqueIds([
      ...tables,
      ...svgNodes,
      ...svgImages,
      ...(context.pptxEffectDiagnostics?.pptxEffectRiskElementIds || []),
      ...(context.layoutDiagnostics?.overlapElementIds || [])
    ]);
  }

  function pptxFallbackElementIds(doc) {
    const runtimeRoots = [...doc.querySelectorAll(DIRECT_RUNTIME_ROOT_SELECTOR)]
      .filter((node) => node !== doc.body && node !== doc.documentElement);
    return uniqueIds([
      ...[...doc.querySelectorAll("iframe")].map(ensureDirectId),
      ...[...doc.querySelectorAll("canvas")].map(ensureDirectId),
      ...collectShadowRootHosts(doc).map(ensureDirectId),
      ...runtimeRoots.map(ensureDirectId)
    ]);
  }

  function uniqueIds(ids) {
    return [...new Set(ids.filter((id) => typeof id === "string" && id.length > 0))];
  }

  function isPPTXTextObject(node) {
    if (!directNodeAllowsTextEdit(node) || !normalizedText(node)) return false;
    const tag = node.tagName.toLowerCase();
    if (DIRECT_TEXT_BLOCK_SELECTOR.split(",").includes(tag)) return true;
    return hasMeaningfulDirectText(node);
  }

  function isPPTXShapeObject(node) {
    if (node.children.length > 0 && normalizedText(node)) return false;
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    if (pptxEffectRiskReason(style)) return false;
    const fill = cssBackground(style);
    const borderWidth = firstBorderWidth(style);
    const hasFill = fill && fill !== "transparent" && !isTransparent(fill);
    const hasBorder = borderWidth > 0.2 && !isTransparent(firstBorderColor(style));
    const hasRadius = (parseFloat(style.borderTopLeftRadius) || 0) > 0.2;
    const hasShadow = shadowValue(style.boxShadow) !== "none";
    return hasFill || hasBorder || hasRadius || hasShadow;
  }


  function collectPPTXEffectDiagnostics(doc, issues) {
    const nodes = diagnosticLayoutNodes(doc).slice(0, MAX_HTML_DIAGNOSTIC_NODES);
    const reasons = new Set();
    let count = 0;
    let firstElementId = null;
    const elementIds = [];

    for (const node of nodes) {
      const style = node.ownerDocument.defaultView.getComputedStyle(node);
      const reason = pptxEffectRiskReason(style);
      if (!reason) continue;

      count += 1;
      reasons.add(reason);
      const elementId = ensureDirectId(node);
      if (!firstElementId) firstElementId = elementId;
      elementIds.push(elementId);
    }

    if (count > 0) {
      const reasonList = [...reasons].slice(0, 4).join("、");
      addDiagnosticIssue(issues, {
        kind: "pptx-effect-risk",
        severity: "warning",
        title: "PPTX 效果复核",
        detail: `${count} 个对象含${reasonList}，导出 PPTX 后需复核高保真和可编辑程度`,
        elementId: firstElementId
      });
    }

    return { pptxEffectRiskCount: count, pptxEffectRiskElementId: firstElementId, pptxEffectRiskElementIds: uniqueIds(elementIds) };
  }

  function pptxEffectRiskReason(style) {
    if (!style) return null;
    const backgroundImage = String(style.backgroundImage || "").toLowerCase();
    if (backgroundImage && backgroundImage !== "none") {
      if (backgroundImage.includes("url(")) return "背景图片";
      if (/(radial|conic|repeating)-gradient\(/.test(backgroundImage)) return "复杂渐变";
    }

    if (hasNonNoneStyleValue(style.filter)) return "滤镜";
    if (hasNonNoneStyleValue(style.backdropFilter) || hasNonNoneStyleValue(style.webkitBackdropFilter)) return "背景滤镜";
    if (hasNonNoneStyleValue(style.clipPath)) return "裁切路径";
    if (hasNonNoneStyleValue(style.maskImage) || hasNonNoneStyleValue(style.webkitMaskImage)) return "蒙版";
    if (style.mixBlendMode && style.mixBlendMode !== "normal") return "混合模式";
    if (style.transform && style.transform.toLowerCase().startsWith("matrix3d(")) return "3D 变换";
    return null;
  }

  function hasNonNoneStyleValue(value) {
    const normalized = String(value || "").trim().toLowerCase();
    return normalized && normalized !== "none";
  }

  function collectLayoutDiagnostics(doc, issues) {
    return {
      ...collectTextOverflowIssues(doc, issues),
      ...collectOutOfBoundsIssues(doc, issues),
      ...collectClippedGeometryIssues(doc, issues),
      ...collectOverlapIssues(doc, issues)
    };
  }

  function collectPrecisionEditingDiagnostics(doc, issues) {
    const clipContainers = precisionClipContainerNodes(doc);
    const clippedContent = clipContainers.filter((node) => hasContainerOverflowContent(node));
    const tableClipRiskNodes = clipContainers.filter((node) => node.matches?.("table"));
    const layoutManagedNodes = diagnosticLayoutNodes(doc).filter((node) => isLayoutManagedGeometryNode(node));
    const clipContainerElementId = optionalDirectId(clipContainers[0] || null);
    const tableClipRiskElementId = optionalDirectId(tableClipRiskNodes[0] || null);
    const layoutManagedObjectElementId = optionalDirectId(layoutManagedNodes[0] || null);

    if (tableClipRiskNodes.length > 0) {
      addDiagnosticIssue(issues, {
        kind: "table-clip-risk",
        severity: "info",
        title: "表格裁剪边界",
        detail: `${tableClipRiskNodes.length} 个表格由 overflow 管理可视边界；改位置请选整张表，单元格只改字和样式`,
        elementId: tableClipRiskElementId
      });
    }

    const nonTableClipCount = clipContainers.length - tableClipRiskNodes.length;
    if (nonTableClipCount > 0) {
      addDiagnosticIssue(issues, {
        kind: "clip-container-risk",
        severity: "info",
        title: "裁剪容器",
        detail: `${clipContainers.length} 个容器会裁剪或滚动超出内容；拖动内部对象前先确认父容器和可视边界`,
        elementId: clipContainerElementId
      });
    }

    return {
      clipContainerCount: clipContainers.length,
      clippedContentCount: clippedContent.length,
      clipContainerElementId,
      tableClipRiskCount: tableClipRiskNodes.length,
      tableClipRiskElementId,
      layoutManagedObjectCount: layoutManagedNodes.length,
      layoutManagedObjectElementId
    };
  }

  function collectTextOverflowIssues(doc, issues) {
    const selector = `${DIRECT_TEXT_BLOCK_SELECTOR},${DIRECT_SAFE_INLINE_SELECTOR},div,label,a,button`;
    const candidates = [...doc.querySelectorAll(selector)].slice(0, MAX_HTML_DIAGNOSTIC_NODES);
    let count = 0;
    let firstElementId = null;

    for (const node of candidates) {
      if (!isTextOverflowDiagnosticCandidate(node)) continue;
      if (!hasTextOverflow(node)) continue;

      count += 1;
      const elementId = ensureDirectId(node);
      if (!firstElementId) firstElementId = elementId;
      addDiagnosticIssue(issues, {
        kind: "text-overflow",
        severity: "error",
        title: "文字溢出",
        detail: truncateDiagnosticText(normalizedText(node), "文本超出当前框"),
        elementId
      });
    }

    return { textOverflowCount: count, textOverflowElementId: firstElementId };
  }

  function collectOutOfBoundsIssues(doc, issues) {
    const nodes = diagnosticLayoutNodes(doc);
    let count = 0;
    let firstElementId = null;

    for (const node of nodes) {
      const frame = diagnosticFrameForNode(node);
      if (!frame) continue;
      const rect = directNodeRect(node);
      const overflow = rectOverflowAmount(rect, frame);
      if (overflow <= 4) continue;

      count += 1;
      const elementId = ensureDirectId(node);
      if (!firstElementId) firstElementId = elementId;
      addDiagnosticIssue(issues, {
        kind: "out-of-bounds",
        severity: "error",
        title: "元素越界",
        detail: `${diagnosticNodeLabel(node)} 超出可视容器 ${Math.round(overflow)}px`,
        elementId
      });
    }

    return { outOfBoundsCount: count, outOfBoundsElementId: firstElementId };
  }

  function collectClippedGeometryIssues(doc, issues) {
    const nodes = diagnosticLayoutNodes(doc)
      .filter((node) => isPositionedDiagnosticNode(node));
    let count = 0;
    let firstElementId = null;

    for (const node of nodes) {
      const frameNode = clippingFrameNodeFor(node, { includeScroll: true, scrollOnly: true });
      if (!frameNode) continue;
      const frame = diagnosticFrameForClipNode(frameNode);
      const rect = directNodeRect(node);
      const overflow = rectOverflowAmount(rect, frame);
      if (overflow <= 4) continue;

      count += 1;
      const elementId = ensureDirectId(node);
      const relatedElementId = ensureDirectId(frameNode);
      if (!firstElementId) firstElementId = elementId;
      addDiagnosticIssue(issues, {
        kind: "clipped-geometry",
        severity: "error",
        title: "内容被裁剪",
        detail: `${diagnosticNodeLabel(node)} 超出 ${diagnosticNodeLabel(frameNode)} 的滚动/裁剪边界 ${Math.round(overflow)}px`,
        elementId,
        relatedElementId
      });
    }

    return { clippedGeometryCount: count, clippedGeometryElementId: firstElementId };
  }

  function collectOverlapIssues(doc, issues) {
    const nodes = diagnosticLayoutNodes(doc)
      .filter((node) => isOverlapDiagnosticNode(node))
      .slice(0, 90);
    let count = 0;
    let firstElementId = null;
    const elementIds = [];
    const reported = new Set();

    for (let index = 0; index < nodes.length; index += 1) {
      const first = nodes[index];
      const firstRect = directNodeRect(first);
      for (let nextIndex = index + 1; nextIndex < nodes.length; nextIndex += 1) {
        const second = nodes[nextIndex];
        if (first.contains(second) || second.contains(first)) continue;
        if (!shouldCompareOverlap(first, second)) continue;

        const secondRect = directNodeRect(second);
        const overlap = rectIntersection(firstRect, secondRect);
        if (!overlap) continue;

        const smallerArea = Math.min(rectArea(firstRect), rectArea(secondRect));
        const overlapRatio = rectArea(overlap) / Math.max(1, smallerArea);
        if (overlapRatio < 0.48 || rectArea(overlap) < 320) continue;

        count += 1;
        const elementId = first.dataset.chiseloId || ensureDirectId(first);
        if (!firstElementId) firstElementId = elementId;
        elementIds.push(elementId);
        const key = `${ensureDirectId(first)}:${ensureDirectId(second)}`;
        if (reported.has(key)) continue;
        reported.add(key);
        addDiagnosticIssue(issues, {
          kind: "overlap",
          severity: "warning",
          title: "元素重叠",
          detail: `${diagnosticNodeLabel(first)} 与 ${diagnosticNodeLabel(second)} 重叠`,
          elementId
        });
      }
    }

    return { overlapCount: count, overlapElementId: firstElementId, overlapElementIds: uniqueIds(elementIds) };
  }

  function addDiagnosticIssue(issues, issue) {
    if (issues.length >= MAX_HTML_DIAGNOSTIC_ISSUES) return;
    issues.push({
      id: `${issue.kind}-${issues.length + 1}`,
      kind: issue.kind,
      severity: issue.severity || "warning",
      title: issue.title,
      detail: issue.detail,
      elementId: issue.elementId || null,
      relatedElementId: issue.relatedElementId || null
    });
  }

  function diagnosticResourceDetail(node, fallback) {
    const src = node.getAttribute("src") || node.getAttribute("href") || "";
    const label = node.getAttribute("alt") || node.getAttribute("aria-label") || src;
    return truncateDiagnosticText(label, fallback);
  }

  function isTextOverflowDiagnosticCandidate(node) {
    if (!node || node.matches?.("html,body,script,style,svg")) return false;
    if (!isDirectNodeVisible(node) || isDecorativeDirectNode(node)) return false;
    if (!directNodeAllowsTextEdit(node) || !normalizedText(node)) return false;

    const tag = node.tagName.toLowerCase();
    if (["div", "section", "article", "header", "footer", "aside"].includes(tag) && !hasMeaningfulDirectText(node)) {
      return false;
    }

    return node.clientWidth > 0 && node.clientHeight > 0;
  }

  function hasTextOverflow(node) {
    const tolerance = 2;
    return node.scrollWidth > node.clientWidth + tolerance || node.scrollHeight > node.clientHeight + tolerance;
  }

  function diagnosticLayoutNodes(doc) {
    const nodes = [...doc.querySelectorAll("[data-chiselo-id]")]
      .slice(0, MAX_HTML_DIAGNOSTIC_NODES)
      .filter((node) => {
        if (!node || node.matches?.("html,body,script,style,meta,link,title,defs")) return false;
        if (!isDirectNodeVisible(node) || isDecorativeDirectNode(node)) return false;
        const rect = directNodeRect(node);
        if (rect.w < 8 || rect.h < 8) return false;
        const frame = diagnosticFrameNodeFor(node);
        return !frame || frame !== node;
      });

    return uniqueElements(nodes);
  }

  function diagnosticFrameForNode(node) {
    const frameNode = diagnosticFrameNodeFor(node);
    if (frameNode) {
      const rect = directNodeRect(frameNode);
      const width = frameNode.clientWidth || rect.w;
      const height = frameNode.clientHeight || rect.h;
      return { x: rect.x, y: rect.y, w: Math.max(1, width), h: Math.max(1, height) };
    }

    return null;
  }

  function diagnosticFrameNodeFor(node) {
    return fixedPageFrameNodeFor(node) || clippingFrameNodeFor(node);
  }

  function fixedPageFrameNodeFor(node) {
    return directPageFrameNodeFor(node);
  }

  function clippingFrameNodeFor(node, options = {}) {
    const doc = node.ownerDocument;
    let parent = node.parentElement;
    while (parent && parent !== doc.body && parent !== doc.documentElement) {
      if (isDiagnosticClipFrame(parent, options)) return parent;
      parent = parent.parentElement;
    }
    return null;
  }

  function isDiagnosticClipFrame(node, options = {}) {
    if (!node || node.matches?.("html,body")) return false;
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    const overflow = `${style.overflowX} ${style.overflowY}`.toLowerCase();
    const pattern = options.includeScroll ? /(hidden|clip|auto|scroll)/ : /(hidden|clip)/;
    if (!pattern.test(overflow)) return false;
    if (options.scrollOnly && !/(auto|scroll)/.test(overflow)) return false;

    const rect = node.getBoundingClientRect();
    return rect.width >= 80 && rect.height >= 40;
  }

  function diagnosticFrameForClipNode(node) {
    const rect = directNodeRect(node);
    const width = node.clientWidth || rect.w;
    const height = node.clientHeight || rect.h;
    return { x: rect.x, y: rect.y, w: Math.max(1, width), h: Math.max(1, height) };
  }

  function precisionClipContainerNodes(doc) {
    const nodes = [...doc.querySelectorAll("body *")]
      .slice(0, MAX_HTML_DIAGNOSTIC_NODES)
      .filter((node) => {
        if (!node || node.matches?.("script,style,meta,link,title,defs")) return false;
        if (!isDirectNodeVisible(node) || isDecorativeDirectNode(node)) return false;
        if (!isDiagnosticClipFrame(node, { includeScroll: true })) return false;
        const rect = node.getBoundingClientRect();
        return rect.width >= 80 && rect.height >= 32;
      });
    return uniqueElements(nodes);
  }

  function hasContainerOverflowContent(node) {
    if (!node) return false;
    const tolerance = 2;
    return node.scrollWidth > node.clientWidth + tolerance || node.scrollHeight > node.clientHeight + tolerance;
  }

  function isLayoutManagedGeometryNode(node) {
    if (!node || node.matches?.("html,body")) return false;
    if (directGeometryLockedNode(node)) return true;
    const win = node.ownerDocument.defaultView;
    const style = win.getComputedStyle(node);
    const parentStyle = node.parentElement ? win.getComputedStyle(node.parentElement) : null;
    const parentDisplay = String(parentStyle?.display || "");
    return parentDisplay.includes("flex")
      || parentDisplay.includes("grid")
      || style.display.includes("table")
      || style.position === "sticky";
  }

  function isOverlapDiagnosticNode(node) {
    const tag = node.tagName.toLowerCase();
    if (["td", "th", "tr", "thead", "tbody", "tfoot"].includes(tag)) return false;
    if (!diagnosticFrameNodeFor(node) && !isPositionedDiagnosticNode(node)) return false;
    if (normalizedText(node)) return true;
    if (node.matches?.("img,picture,svg,canvas,video,table,button,a")) return true;
    return false;
  }

  function isPositionedDiagnosticNode(node) {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    return style.position === "absolute" || style.position === "fixed" || style.position === "sticky" || style.transform !== "none";
  }

  function shouldCompareOverlap(first, second) {
    const firstFrame = diagnosticFrameNodeFor(first);
    const secondFrame = diagnosticFrameNodeFor(second);
    if (firstFrame || secondFrame) return firstFrame === secondFrame;
    return isPositionedDiagnosticNode(first) && isPositionedDiagnosticNode(second);
  }

  function diagnosticNodeLabel(node) {
    const tag = node.tagName.toLowerCase();
    const id = node.id ? `#${node.id}` : "";
    const text = normalizedText(node);
    if (text) return `${tag}${id}「${truncateDiagnosticText(text, "")}」`;
    const alt = node.getAttribute("alt") || node.getAttribute("aria-label") || "";
    if (alt) return `${tag}${id}「${truncateDiagnosticText(alt, "")}」`;
    return `${tag}${id || ""}`;
  }

  function truncateDiagnosticText(value, fallback) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (!text) return fallback;
    return text.length > 34 ? `${text.slice(0, 33)}...` : text;
  }

  function selectHTML(selector, options = {}) {
    if (editorMode !== "html") return null;
    const node = directFrame?.contentDocument?.querySelector(selector);
    if (!node || isDirectRootNode(node) || isDirectNonEditableElement(node)) return null;
    if (options?.additive) {
      setDirectSelection([...directSelectionNodes(), node], node);
    } else {
      selectDirectNode(node);
    }
    if (options?.reveal !== false) revealDirectNode(node, { immediate: options?.immediate });
    return selectedElement();
  }

  function addHTMLToSelection(selector) {
    return selectHTML(selector, { additive: true });
  }

  function selectHTMLById(id, additive = false) {
    if (editorMode !== "html") return null;
    const escapedId = cssEscape(id);
    const node = directFrame?.contentDocument?.querySelector(`[data-chiselo-id="${escapedId}"]`);
    if (!node || isDirectRootNode(node) || isDirectNonEditableElement(node)) return null;
    if (additive) {
      setDirectSelection([...directSelectionNodes(), node], node);
    } else {
      selectDirectNode(node);
    }
    revealDirectNode(node);
    return selectedElement();
  }

  function selectHTMLAtPoint(x, y, additive = false) {
    if (editorMode !== "html") return null;
    const doc = directFrame?.contentDocument;
    if (!doc) return null;

    const node = directTopSelectableTargetAtPoint(doc, x, y);
    if (!node) return null;

    const selectionPayload = directElementPayloadForNode(node, directNodeRect(node));
    if (additive) {
      setDirectSelection([...directSelectionNodes(), node], node);
    } else {
      setDirectSelection([node], node, {
        payload: {
          element: selectionPayload,
          slideIndex: currentSlideIndex,
          path: directNodePath(node)
        }
      });
    }
    return selectionPayload;
  }

  function directTopSelectableTargetAtPoint(doc, x, y) {
    const target = doc.elementFromPoint(x, y) || doc.body;
    return directSelectableElementAtPoint({ target, clientX: x, clientY: y });
  }

  function cssEscape(value) {
    if (window.CSS?.escape) return CSS.escape(value);
    return String(value).replace(/["\\]/g, "\\$&");
  }

  function setSelectedHTMLText(text) {
    if (editorMode !== "html" || !directSelectedNode || !directNodeAllowsTextEdit(directSelectedNode)) return null;
    pushHistory({ label: "修改文字" });
    lockDirectLocalEditFrame(directSelectedNode);
    directSelectedNode.textContent = text;
    updateSelectionBox();
    updateDirectSelectionPayloadCache({ text });
    scheduleHTMLTreeChanged();
    postSelectionChanged();
    return selectedElement();
  }

  function staticElementHTML(element) {
    const base = [
      `left:${element.x}px`,
      `top:${element.y}px`,
      `width:${element.w}px`,
      `height:${element.h}px`,
      `z-index:${element.z}`,
      `transform:rotate(${element.rotation || 0}deg)`
    ].join(";");

    if (element.type === "text") {
      const style = element.style || {};
      const textStyle = [
        `font-family:${style.fontFamily || "-apple-system, BlinkMacSystemFont, sans-serif"}`,
        `font-size:${style.fontSize || 28}px`,
        `font-weight:${style.fontWeight || 400}`,
        `line-height:${style.lineHeight || 1.2}`,
        `color:${style.color || "#111827"}`,
        `text-align:${style.textAlign || "left"}`,
        `background:${style.fill || "transparent"}`,
        `border:${style.strokeWidth || 0}px solid ${style.stroke || "transparent"}`,
        `border-radius:${style.radius || 0}px`,
        `box-shadow:${shadowValue(style.shadow)}`
      ].join(";");

      return `    <div class="element" style="${base}"><div class="text-content" style="${textStyle}">${escapeHTML(element.text || "")}</div></div>`;
    }

    if (element.type === "image") {
      const style = element.style || {};
      const imageStyle = [
        "width:100%",
        "height:100%",
        "display:block",
        `object-fit:${objectFitValue(style.objectFit, "cover")}`,
        `border:${style.strokeWidth || 0}px solid ${style.stroke || "transparent"}`,
        `border-radius:${style.radius || 0}px`,
        `box-shadow:${shadowValue(style.shadow)}`
      ].join(";");
      return `    <div class="element" style="${base}"><img class="image-content" src="${escapeHTML(element.imageSource || "")}" alt="${escapeHTML(element.imageAlt || "")}" style="${imageStyle}"></div>`;
    }

    const style = element.style || {};
    const shapeStyle = [
      `background:${style.fill || "#ffffff"}`,
      `border:${style.strokeWidth || 0}px solid ${style.stroke || "transparent"}`,
      `border-radius:${style.radius || 0}px`,
      `box-shadow:${shadowValue(style.shadow)}`
    ].join(";");

    return `    <div class="element" style="${base}"><div class="shape-content" style="${shapeStyle}"></div></div>`;
  }

  function escapeHTML(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  stage.addEventListener("pointerdown", (event) => {
    if (event.target === stage || event.target === surface || event.target === layer) {
      clearSelection();
    }
  });

  window.addEventListener("resize", () => {
    fitStage({ preserveScale: editorMode === "html" });
    updatePageBoundaryOverlay();
    scheduleSelectionBoxUpdate();
  });
  viewport.addEventListener("wheel", handleViewportWheel, { passive: false });

  function handleEditorKeydown(event) {
    if (isEditingText()) return;

    if (editorMode === "html" && event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const node = directTextEditTarget(directSelectedNode);
      if (node) {
        event.preventDefault();
        beginDirectTextEdit(node);
      }
      return;
    }

    const step = event.shiftKey ? 10 : 1;
    const nudgeMap = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step]
    };

    if (event.key in nudgeMap) {
      event.preventDefault();
      const [dx, dy] = nudgeMap[event.key];
      nudgeSelected(dx, dy);
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      deleteSelected();
      return;
    }

    if (!(event.metaKey || event.ctrlKey)) return;
    if (event.key.toLowerCase() === "z" && event.shiftKey) {
      event.preventDefault();
      redo();
    } else if (event.key.toLowerCase() === "z") {
      event.preventDefault();
      undo();
    }
  }

  window.addEventListener("keydown", handleEditorKeydown);

  function setBackdropStyle(style) {
    const allowed = new Set(["clean", "grid", "dots"]);
    document.documentElement.dataset.backdrop = allowed.has(style) ? style : "clean";
  }

  function setHTMLPreviewWidth(width) {
    if (editorMode !== "html") return null;
    const numericWidth = Number(width);
    directPreviewWidth = width !== null && width !== undefined && Number.isFinite(numericWidth)
      ? clampNumber(Math.round(numericWidth), 320, 2560)
      : null;
    directCanvasSize = null;
    // One synchronous layout pass keeps the iframe's CSS viewport in sync
    // immediately and avoids the previous render-then-render-again jump.
    renderDirectHTML({ preserveScale: true });
    scheduleHTMLDiagnosticsChanged({ delay: 40, idleTimeout: 800 });
    return { width: directPreviewWidth, mode: directPreviewWidth ? "fixed" : "original" };
  }

  function getVisualReviewSnapshotRect() {
    return visualReviewSnapshotInfo().rect;
  }

  function visualReviewSnapshotInfo() {
    const rect = stage.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    const left = Math.max(rect.left, view.left);
    const top = Math.max(rect.top, view.top);
    const right = Math.min(rect.right, view.right);
    const bottom = Math.min(rect.bottom, view.bottom);
    const contentWidth = stageOuter.offsetWidth || rect.width;
    const contentHeight = stageOuter.offsetHeight || rect.height;
    return {
      rect: {
        x: Math.max(0, left),
        y: Math.max(0, top),
        width: Math.max(1, right - left),
        height: Math.max(1, bottom - top)
      },
      offsetX: Math.max(0, left - rect.left),
      offsetY: Math.max(0, top - rect.top),
      contentWidth,
      contentHeight,
      scale,
      canvasWidth: editorMode === "html" ? directCanvas().width : deck.canvas.width,
      canvasHeight: editorMode === "html" ? directCanvas().height : deck.canvas.height
    };
  }

  function prepareVisualReviewSnapshot() {
    const state = {
      userZoom,
      scrollLeft: viewport.scrollLeft,
      scrollTop: viewport.scrollTop
    };
    const canvas = editorMode === "html" ? directCanvas() : deck.canvas;
    const bounds = viewport.getBoundingClientRect();
    const fitX = Math.max(0.1, (bounds.width - 68) / canvas.width);
    const nextScale = clampNumber(Math.min(fitX, 1.35), 0.05, 8);
    userZoom = nextScale / Math.max(fitScale, 0.001);
    fitStage();
    viewport.scrollTo({ left: 0, top: 0, behavior: "instant" });
    updateSelectionBox();
    return {
      state,
      snapshot: visualReviewSnapshotInfo()
    };
  }

  function scrollVisualReviewSnapshotTo(offsetY = 0) {
    viewport.scrollTo({
      left: 0,
      top: clampNumber(Number(offsetY || 0), 0, Math.max(0, viewport.scrollHeight - viewport.clientHeight)),
      behavior: "instant"
    });
    updateSelectionBox();
    return visualReviewSnapshotInfo();
  }

  function restoreVisualReviewSnapshot(state) {
    if (!state || typeof state !== "object") return;
    userZoom = clampNumber(Number(state.userZoom || 1), MIN_USER_ZOOM, MAX_USER_ZOOM);
    fitStage();
    viewport.scrollTo({
      left: Number(state.scrollLeft || 0),
      top: Number(state.scrollTop || 0),
      behavior: "instant"
    });
    updateSelectionBox();
  }

  function isEditingText() {
    const active = document.activeElement;
    if (active?.isContentEditable || active?.matches?.("input, textarea")) return true;

    const directActive = directFrame?.contentDocument?.activeElement;
    return Boolean(directActive?.isContentEditable || directActive?.matches?.("input, textarea"));
  }

  window.ChiseloEditor = {
    addHTMLToSelection,
    applySelectedHTMLAttributes,
    applySelectedHTMLSource,
    applySelectedStylesheetRule,
    command,
    exportHTML,
    exportHTMLSavePayload,
    exportHTMLForRendering,
    getDeck: () => clone(deck),
    clearDirty,
    markSavedFromBase64,
    getHTMLTree: buildHTMLTree,
    getHTMLSummary,
    getImportDiagnostics,
    getPageFrames: () => pageFramesForCurrentMode().map((frame) => ({
      index: frame.index,
      label: frame.label,
      x: frame.rect.x,
      y: frame.rect.y,
      w: frame.rect.w,
      h: frame.rect.h
    })),
    getVisualReviewSnapshotRect,
    getHistoryState: historyState,
    getHistorySnapshot,
    getHistorySnapshotBase64: () => encodeBase64(JSON.stringify(getHistorySnapshot())),
    restoreHistorySnapshot,
    prepareVisualReviewSnapshot,
    revertVisualChange,
    scrollVisualReviewSnapshotTo,
    restoreVisualReviewSnapshot,
    getViewportState: () => ({
      scale,
      fitScale,
      userZoom,
      viewportScrollLeft: viewport.scrollLeft,
      viewportScrollTop: viewport.scrollTop,
      stageWidth: stage.offsetWidth,
      stageHeight: stage.offsetHeight,
      stageOuterWidth: stageOuter.offsetWidth,
      stageOuterHeight: stageOuter.offsetHeight
    }),
    getSelection: () => selectedElement(),
    importHTMLFromBase64,
    loadDeck,
    loadDeckFromBase64,
    newDeck,
    openHTMLFromBase64,
    getPseudoPreviewState: () => directPseudoPreviewState,
    selectElementById,
    selectGroupById,
    selectSlide,
    selectHTML,
    selectHTMLById,
    selectHTMLAtPoint,
    setPseudoPreviewState,
    replaceSelectedImageFromBase64,
    replaceSelectedImageSrc,
    selectNodesForSelectedStylesheetRule,
    settleSelectedImage,
    setBackdropStyle,
    setHTMLPreviewWidth,
    setHTMLZoomPreset,
    setSelectedHTMLText,
    validateSelectedStylesheetRule,
    validateSelectedHTMLSource,
    updateElement
  };

  setBackdropStyle("clean");
  render();
  postSelectionChanged({ immediate: true });
  postMessage("bridgeReady");
})();
