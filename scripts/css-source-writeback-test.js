// Executed by the local stylesheet save regression in the real WKWebView.
(() => {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const api = window.ChiseloCSSWriteback;
  const integrityToken = "css-writeback-regression-token";
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const fixture = (source, original = source, urls = {}) => {
    doc.head.innerHTML = "";
    const style = doc.createElement("style");
    const encode = value => btoa(String.fromCharCode(...new TextEncoder().encode(value)));
    style.textContent = source;
    style.dataset.chiseloLinkedStylesheetFile = "file:///tmp/chiselo-writeback.css";
    style.dataset.chiseloIntegrity = integrityToken;
    style.dataset.chiseloCssSource = encode(original);
    style.dataset.chiseloCssUrls = encode(JSON.stringify(urls));
    doc.head.appendChild(style);
    api.register(doc, integrityToken);
    return style.sheet;
  };
  try {
    const source = `/* before */
@future-rule { .card { color: purple; } }
@media screen { .card { color: red; } /* between */ .card { color: blue; } }
@media screen { .card { color: yellow; } }
.card { color: black; }
.panel>.title { color: navy; }
/* after */`;
    const sheet = fixture(source);
    const top = [...sheet.cssRules].find(rule => rule.selectorText === ".card");
    check(api.canWrite(top), "Top-level selector colliding with media rules was not mapped");
    top.style.color = "green";
    let expected = source.replace(".card { color: black; }", ".card { color: green; }");
    check(api.sourceText(sheet) === expected, "Top-level edit touched a grouped/unknown rule");
    const groups = [...sheet.cssRules].filter(rule => rule.type === CSSRule.MEDIA_RULE);
    check(api.canWrite(groups[0].cssRules[1]), "Second child in a group was not mapped");
    groups[0].cssRules[1].style.color = "orange";
    expected = expected.replace(".card { color: blue; }", ".card { color: orange; }");
    groups[1].cssRules[0].style.color = "pink";
    expected = expected.replace(".card { color: yellow; }", ".card { color: pink; }");
    const normalized = [...sheet.cssRules].find(rule => rule.selectorText?.includes(".panel"));
    check(api.canWrite(normalized), "CSSOM whitespace normalization blocked source mapping");
    normalized.style.color = "teal";
    expected = expected.replace(".panel>.title { color: navy; }", ".panel>.title { color: teal; }");
    check(api.sourceText(sheet) === expected, "Grouped occurrence or normalized selector mapped incorrectly");

    const repeats = fixture(".same { color: red; }\n.same { color: blue; }");
    repeats.cssRules[1].style.color = "green";
    check(api.sourceText(repeats) === ".same { color: red; }\n.same { color: green; }", "Repeated sibling selector changed the wrong occurrence");

    const quoted = fixture(`[data-label="{"] { content: "}"; color: red; }`);
    check(api.canWrite(quoted.cssRules[0]), "Quoted braces confused source spans");
    quoted.cssRules[0].style.color = "blue";
    check(api.sourceText(quoted).includes('content: "}"; color: blue;'), "Quoted content was damaged");

    const absolute = "file:///tmp/css/logo.png";
    const runtime = `.url { background: url("${absolute}"), url("${absolute}-large"); content: "${absolute}"; color: red; }`;
    const original = runtime.replace(`url("${absolute}")`, 'url("../logo.png")');
    const urls = fixture(runtime, original, { [absolute]: "../logo.png" });
    urls.cssRules[0].style.color = "blue";
    const saved = api.sourceText(urls);
    check(saved.includes('url("../logo.png")') && saved.includes(`url("${absolute}-large")`) && saved.includes(`content: "${absolute}"`), "URL reversal changed an ordinary string or overlapping URL");

    const unsafe = fixture(".unsafe { --tokens: { key: value }; color: red; }");
    check(!api.canWrite(unsafe.cssRules[0]), "Replacing a nested declaration body was incorrectly allowed");
    const incomplete = fixture(".incomplete { color: red;");
    check(!api.canWrite(incomplete.cssRules[0]), "Unclosed source was incorrectly treated as mappable");
    const mismatch = fixture(".actual { color: red; }", ".different { color: red; }");
    check(!api.canWrite(mismatch.cssRules[0]), "Source/CSSOM mismatch was incorrectly allowed");
  } finally { frame.remove(); }
})();
