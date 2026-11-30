(() => {
  "use strict";

  const MISSING_ATTRIBUTE = "__chiselo_safe_missing__";
  const BLOCKED_SCRIPT_TYPE = "application/x-chiselo-blocked";
  const URL_ATTRIBUTES = [
    { name: "href", marker: "data-chiselo-safe-url-href" },
    { name: "src", marker: "data-chiselo-safe-url-src" },
    { name: "xlink:href", marker: "data-chiselo-safe-url-xlink-href" },
    { name: "action", marker: "data-chiselo-safe-url-action" },
    { name: "formaction", marker: "data-chiselo-safe-url-formaction" },
    { name: "data", marker: "data-chiselo-safe-url-data" }
  ];

  function createToken() {
    return globalThis.crypto?.randomUUID?.() || `chiselo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function signedValue(token, value) {
    return `${token}:${value}`;
  }

  function restoredValue(token, value) {
    if (!token || typeof value !== "string" || !value.startsWith(`${token}:`)) return null;
    return value.slice(token.length + 1);
  }

  function isUnsafeURL(value) {
    const normalized = String(value ?? "").replace(/[\u0000-\u0020\u007f]/g, "");
    if (!normalized) return false;
    if (/^(?:javascript|vbscript):/i.test(normalized)) return true;
    return /^data:/i.test(normalized)
      && !/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(normalized);
  }

  function prepareHTML(html, integrityToken = "") {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    // DOMParser parses noscript as markup. Use a temporary transparent wrapper
    // while scripting is enabled for the editor bridge, then restore on save.
    for (const node of [...parsed.querySelectorAll("noscript")]) {
      const wrapper = parsed.createElement("chiselo-noscript");
      for (const attr of node.attributes) wrapper.setAttribute(attr.name, attr.value);
      wrapper.setAttribute("data-chiselo-safe-noscript", integrityToken);
      wrapper.append(...node.childNodes);
      node.replaceWith(wrapper);
    }
    const nodes = [parsed.documentElement, ...parsed.querySelectorAll("*")];

    for (const node of nodes) {
      if (node.matches?.("script")) {
        node.setAttribute(
          "data-chiselo-safe-script-type",
          signedValue(integrityToken, node.hasAttribute("type") ? (node.getAttribute("type") || "") : MISSING_ATTRIBUTE)
        );
        node.setAttribute("type", BLOCKED_SCRIPT_TYPE);
      }

      for (const attribute of [...(node.attributes || [])]) {
        if (!/^on[a-z0-9_-]+$/i.test(attribute.name)) continue;
        node.setAttribute(`data-chiselo-safe-event-${attribute.name.toLowerCase()}`, signedValue(integrityToken, attribute.value));
        node.removeAttribute(attribute.name);
      }

      for (const item of URL_ATTRIBUTES) {
        if (!node.hasAttribute?.(item.name)) continue;
        const value = node.getAttribute(item.name) || "";
        if (!isUnsafeURL(value)) continue;
        node.setAttribute(item.marker, signedValue(integrityToken, value));
        node.removeAttribute(item.name);
      }

      if (node.matches?.("meta[http-equiv]") && /^refresh$/i.test(node.getAttribute("http-equiv") || "")) {
        node.setAttribute("data-chiselo-safe-meta-http-equiv", signedValue(integrityToken, node.getAttribute("http-equiv") || ""));
        node.removeAttribute("http-equiv");
      }

      if (node.matches?.("object,embed,applet")) {
        node.setAttribute("data-chiselo-safe-embed", integrityToken);
        for (const name of ["data", "src", "code", "codebase", "archive", "type"]) {
          if (!node.hasAttribute(name)) continue;
          node.setAttribute(`data-chiselo-safe-embed-${name}`, signedValue(integrityToken, node.getAttribute(name)));
          node.removeAttribute(name);
        }
        node.setAttribute("type", BLOCKED_SCRIPT_TYPE);
      }
      if (node.matches?.("set,animate,animateMotion,animateTransform")) {
        node.setAttribute("data-chiselo-safe-animation", integrityToken);
        for (const name of ["attributeName", "href", "xlink:href", "begin"]) {
          if (!node.hasAttribute(name)) continue;
          node.setAttribute(`data-chiselo-safe-animation-${name.replace(":", "-").toLowerCase()}`, signedValue(integrityToken, node.getAttribute(name)));
          node.removeAttribute(name);
        }
        node.setAttribute("begin", "indefinite");
      }
      if (node.matches?.("iframe")) {
        node.setAttribute(
          "data-chiselo-safe-frame-sandbox",
          signedValue(integrityToken, node.hasAttribute("sandbox") ? (node.getAttribute("sandbox") || "") : MISSING_ATTRIBUTE)
        );
        node.setAttribute("sandbox", "");
      }
    }

    return `${/^\s*<!doctype\b/i.test(html) ? "<!doctype html>\n" : ""}${parsed.documentElement.outerHTML}`;
  }

  function setURLAttribute(node, name, value) {
    const item = URL_ATTRIBUTES.find((attribute) => attribute.name === name);
    if (item) node.removeAttribute(item.marker);
    node.setAttribute(name, value);
  }

  function removeURLAttribute(node, name) {
    const item = URL_ATTRIBUTES.find((attribute) => attribute.name === name);
    if (item) node.removeAttribute(item.marker);
    node.removeAttribute(name);
  }

  function restoreNode(node, integrityToken = "") {
    if (!node?.attributes || !integrityToken) return;
    if (node.getAttribute("data-chiselo-safe-embed") === integrityToken) {
      node.removeAttribute("type");
      for (const name of ["data", "src", "code", "codebase", "archive", "type"]) {
        const marker = `data-chiselo-safe-embed-${name}`;
        const value = restoredValue(integrityToken, node.getAttribute(marker));
        if (value !== null) node.setAttribute(name, value);
      }
    }
    if (node.getAttribute("data-chiselo-safe-animation") === integrityToken) {
      node.removeAttribute("begin");
      for (const name of ["attributeName", "href", "xlink:href", "begin"]) {
        const marker = `data-chiselo-safe-animation-${name.replace(":", "-").toLowerCase()}`;
        const value = restoredValue(integrityToken, node.getAttribute(marker));
        if (value !== null) node.setAttribute(name, value);
      }
    }
    if (node.getAttribute("data-chiselo-safe-noscript") === integrityToken) {
      const restored = node.ownerDocument.createElement("noscript");
      for (const attr of node.attributes) {
        if (!attr.name.startsWith("data-chiselo")) restored.setAttribute(attr.name, attr.value);
      }
      restored.append(...node.childNodes);
      node.replaceWith(restored);
      node = restored;
    }

    const scriptType = restoredValue(integrityToken, node.getAttribute("data-chiselo-safe-script-type"));
    if (scriptType !== null) {
      if (scriptType === MISSING_ATTRIBUTE) node.removeAttribute("type");
      else node.setAttribute("type", scriptType);
    }

    for (const attribute of [...node.attributes]) {
      const prefix = "data-chiselo-safe-event-";
      if (!attribute.name.startsWith(prefix)) continue;
      const value = restoredValue(integrityToken, attribute.value);
      if (value !== null) node.setAttribute(attribute.name.slice(prefix.length), value);
    }

    for (const item of URL_ATTRIBUTES) {
      const value = restoredValue(integrityToken, node.getAttribute(item.marker));
      if (value !== null) node.setAttribute(item.name, value);
    }

    const refresh = restoredValue(integrityToken, node.getAttribute("data-chiselo-safe-meta-http-equiv"));
    if (refresh !== null) node.setAttribute("http-equiv", refresh);

    const sandbox = restoredValue(integrityToken, node.getAttribute("data-chiselo-safe-frame-sandbox"));
    if (sandbox !== null) {
      if (sandbox === MISSING_ATTRIBUTE) node.removeAttribute("sandbox");
      else node.setAttribute("sandbox", sandbox);
    }
  }

  window.ChiseloRuntimeSafety = Object.freeze({
    createToken,
    isUnsafeURL,
    prepareHTML,
    restoreNode,
    setURLAttribute,
    removeURLAttribute
  });
})();
