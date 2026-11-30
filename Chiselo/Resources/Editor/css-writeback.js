(() => {
  "use strict";
  // A conservative span scanner, not a CSS parser. WebKit normalizes headers;
  // any structural mismatch disables writeback before the user edits a rule.
  function blocks(source) {
    const root = { children: [], cursor: 0 }, stack = [root];
    let quote = "", comment = false, parens = 0, brackets = 0;
    for (let i = 0; i < source.length; i++) {
      const c = source[i], next = source[i + 1];
      if (comment) { if (c === "*" && next === "/") { comment = false; i++; } continue; }
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = ""; continue; }
      if (c === "/" && next === "*") { comment = true; i++; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === "\\") { i++; continue; }
      if (c === "(") parens++;
      if (c === ")") parens--;
      if (c === "[") brackets++;
      if (c === "]") brackets--;
      if (parens < 0 || brackets < 0) return null;
      if (parens || brackets) continue;
      const parent = stack[stack.length - 1];
      if (c === "{") {
        const block = { header: source.slice(parent.cursor, i), start: i + 1, cursor: i + 1, children: [] };
        parent.children.push(block);
        stack.push(block);
      } else if (c === "}") {
        if (stack.length === 1) return null;
        stack.pop().end = i;
        stack[stack.length - 1].cursor = i + 1;
      } else if (c === ";") parent.cursor = i + 1;
    }
    return stack.length === 1 && !quote && !comment && !parens && !brackets ? root.children : null;
  }
  const states = new WeakMap();
  const decode = value => new TextDecoder().decode(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
  const isStyle = rule => rule.type === CSSRule.STYLE_RULE;
  const isGroup = rule => !isStyle(rule) && rule.cssRules && rule.type !== CSSRule.KEYFRAMES_RULE;
  function ruleKey(rule) {
    if (isStyle(rule)) return `style:${rule.selectorText}`;
    if (!isGroup(rule)) return null;
    const spans = blocks(rule.cssText);
    return spans?.length === 1 ? `group:${spans[0].header.trim()}` : null;
  }
  function styleRules(rules, result = []) {
    for (const rule of rules || []) {
      if (isStyle(rule)) result.push(rule);
      else if (isGroup(rule)) styleRules(rule.cssRules, result);
    }
    return result;
  }
  function register(doc, integrityToken = "") {
    const sheets = [...doc.styleSheets];
    // Parse empty block headers only, never @import or resource declarations.
    const probe = doc.createElement("style");
    probe.setAttribute("data-chiselo-style", "css-source-probe");
    probe.media = "not all";
    doc.head.appendChild(probe);
    try {
      const headerKey = header => {
        try {
          probe.sheet.insertRule(`${header} {}`, 0);
          const key = ruleKey(probe.sheet.cssRules[0]);
          probe.sheet.deleteRule(0);
          return key;
        } catch { return null; }
      };
      for (const sheet of sheets) {
        const owner = sheet.ownerNode;
        if (!owner?.matches?.("style:not([data-chiselo-style])")) continue;
        let source = owner.textContent || "", urls = {}, metadataValid = true;
        const trustedMirror = Boolean(
          integrityToken
          && owner.hasAttribute("data-chiselo-linked-stylesheet-file")
          && owner.getAttribute("data-chiselo-integrity") === integrityToken
        );
        try {
          if (trustedMirror && owner.dataset.chiseloCssSource) source = decode(owner.dataset.chiseloCssSource);
          if (trustedMirror && owner.dataset.chiseloCssUrls) urls = JSON.parse(decode(owner.dataset.chiseloCssUrls));
          if (!urls || typeof urls !== "object" || Array.isArray(urls)) metadataValid = false;
        } catch { metadataValid = false; }
        const mappings = new Map();
        function pair(sourceBlocks, liveRules) {
          if (!sourceBlocks) return;
          const spans = sourceBlocks.map(span => ({ ...span, key: headerKey(span.header) })).filter(span => span.key);
          const rules = [...liveRules].map(rule => ({ rule, key: ruleKey(rule) })).filter(item => item.key);
          // Validate complete sibling sequences before pairing occurrences.
          // A skipped rule must never shift a later edit to another source span.
          if (spans.length !== rules.length || spans.some((span, i) => span.key !== rules[i].key)) return;
          spans.forEach((span, i) => {
            const rule = rules[i].rule;
            if (isStyle(rule)) {
              if (!span.children.length && !rule.cssRules?.length) mappings.set(rule, span);
            } else pair(span.children, rule.cssRules);
          });
        }
        if (metadataValid) pair(blocks(source), sheet.cssRules);
        const rules = styleRules(sheet.cssRules);
        states.set(sheet, { source, urls, mappings, rules, baseline: rules.map(rule => rule.cssText) });
      }
    } finally { probe.remove(); }
  }
  function canWrite(rule) {
    return Boolean(states.get(rule?.parentStyleSheet)?.mappings.has(rule));
  }
  function restoreURLs(text, urls) {
    // Only restore exact URL operands, preserving ordinary strings and prefixes.
    return text.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s)'";]+))\s*\)/gi,
      (token, double, single, bare) => {
        const url = double ?? single ?? bare;
        if (url === undefined || !Object.prototype.hasOwnProperty.call(urls, url)) return token;
        const relative = String(urls[url]).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\a ").replace(/\r/g, "\\d ");
        return `url("${relative}")`;
      });
  }
  function sourceText(sheet) {
    const state = states.get(sheet);
    if (!state) throw new Error("样式表源文本不可用，已取消 CSS 写回。");
    const rules = styleRules(sheet.cssRules);
    if (rules.length !== state.rules.length || rules.some((rule, i) => rule !== state.rules[i])) {
      throw new Error("CSS 规则结构已变化，已取消 CSS 写回。");
    }
    const edits = [];
    rules.forEach((rule, index) => {
      if (rule.cssText === state.baseline[index]) return;
      const span = state.mappings.get(rule);
      if (!span) throw new Error("CSS 规则无法安全映射回源文件，已取消 CSS 写回。");
      edits.push({ ...span, text: ` ${restoreURLs(rule.style.cssText, state.urls)} ` });
    });
    let source = state.source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
    }
    return source;
  }
  window.ChiseloCSSWriteback = Object.freeze({ register, canWrite, sourceText });
})();
