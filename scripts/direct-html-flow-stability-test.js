void (async () => {
  const editor = window.ChiseloEditor;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const encode = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const rect = node => {
    const value = node.getBoundingClientRect();
    return { x: value.x, y: value.y, w: value.width, h: value.height };
  };
  const same = (before, after, label, keys = ["x", "y", "w", "h"]) => {
    for (const key of keys) check(Math.abs(before[key] - after[key]) < 0.6, `${label}.${key}: ${before[key]} -> ${after[key]}`);
  };
  const load = async (css, body) => {
    await editor.openHTMLFromBase64(encode(`<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:0; padding:24px; font:16px/1.25 monospace; } p { margin:0; } ${css}
</style></head><body>${body}</body></html>`), "");
    await wait(80);
    return document.querySelector("iframe.html-frame").contentDocument;
  };
  const viewport = () => {
    const box = document.getElementById("stage").getBoundingClientRect();
    return { x: box.x, y: box.y, w: box.width, h: box.height };
  };
  const failures = [], passed = [];
  const run = async (name, fn) => {
    try { await fn(); passed.push(name); }
    catch (error) { failures.push(`${name}: ${error.message || error}`); }
  };

  await run("content-box drag and resize preserve peers", async () => {
    const doc = await load("#target { width:240px; padding:20px; border:3px solid; } #peer { height:40px; }", '<div id="target">Target</div><p id="peer">Peer</p>');
    const target = doc.querySelector("#target"), peer = doc.querySelector("#peer");
    const before = rect(target), peerBefore = rect(peer), canvas = viewport();
    const selected = editor.selectHTML("#target", { reveal: false });
    editor.updateElement({ id: selected.id, x: selected.x + 17, y: selected.y + 9 });
    await wait(90);
    same(peerBefore, rect(peer), "drag peer");
    same({ ...before, x: before.x + 17, y: before.y + 9 }, rect(target), "drag target");
    const moved = editor.getSelection();
    editor.updateElement({ id: moved.id, w: moved.w + 40, h: moved.h + 20 });
    await wait(90);
    same(peerBefore, rect(peer), "resize peer");
    same(canvas, viewport(), "canvas");
    const source = editor.exportHTML();
    check(!source.includes("data-chiselo") && doc.querySelectorAll("#peer").length === 1, "Export contains editor artifacts or duplicate peers");
  });

  for (const layout of ["flex", "grid"]) {
    await run(`${layout} text and border preserve neighbors`, async () => {
      const css = layout === "flex"
        ? "#row { display:flex; width:600px; gap:20px; } #row > p { flex:1; padding:8px; border:2px solid; }"
        : "#row { display:grid; width:600px; grid-template-columns:auto auto; gap:20px; } #row > p { padding:8px; border:2px solid; }";
      const doc = await load(css, '<div id="row"><p id="target">Short</p><p id="peer">Longer peer text</p></div><p id="after">After row</p>');
      const target = doc.querySelector("#target"), peer = doc.querySelector("#peer"), after = doc.querySelector("#after");
      const before = rect(target), peerBefore = rect(peer), afterBefore = rect(after), canvas = viewport();
      editor.selectHTML("#target", { reveal: false });
      editor.setSelectedHTMLText("Much longer text ".repeat(20));
      await wait(60);
      same(before, rect(target), "text target");
      same(peerBefore, rect(peer), "text peer");
      same(afterBefore, rect(after), "text below");
      editor.updateElement({ id: editor.getSelection().id, style: { fontSize: 28, strokeWidth: 8, paddingTop: 12 } });
      await wait(70);
      same(before, rect(target), "style target");
      same(peerBefore, rect(peer), "style peer");
      same(afterBefore, rect(after), "style below");
      same(canvas, viewport(), "style canvas");
      check(editor.getImportDiagnostics().textOverflowCount > 0, "Clipped text was not reported by preflight diagnostics");
      const saved = editor.exportHTML();
      await editor.openHTMLFromBase64(encode(saved), "");
      const reopened = document.querySelector("iframe.html-frame").contentDocument;
      same(peerBefore, rect(reopened.querySelector("#peer")), "reopened peer");
    });
  }

  await run("inline text keeps native line fragments", async () => {
    const doc = await load("#paragraph { width:250px; }", '<p id="paragraph">Prefix <span id="target">many words wrapping naturally across several lines in a paragraph</span> suffix</p><p id="peer">Below</p>');
    const target = doc.querySelector("#target"), peer = doc.querySelector("#peer");
    check(target.getClientRects().length > 1, "Fixture does not have multiple inline fragments");
    const peerBefore = rect(peer), canvas = viewport();
    const source = editor.exportHTML();
    editor.selectHTML("#target", { reveal: false });
    check(editor.exportHTML() === source, "Selection modified source");
    editor.setSelectedHTMLText("Even more words wrapping naturally over many lines in this paragraph ".repeat(3));
    await wait(80);
    check(doc.defaultView.getComputedStyle(target).display === "inline" && !target.style.width && !target.style.height, "Inline text was made into a fixed block");
    check(target.getClientRects().length > 1, "Inline fragments disappeared");
    same(peerBefore, rect(peer), "inline outside peer");
    same(canvas, viewport(), "inline canvas");
    check(editor.getSelection().editability === "inline-flow", "Inline geometry lock was not exposed to the inspector");
    await editor.command("undo");
    check(editor.exportHTML() === source, "Undo failed to remove frame protection");
  });

  await run("stylesheet transforms survive move and text edit", async () => {
    const doc = await load("#target { width:240px; padding:8px; transform:scale(1.2); transform-origin:20% 30%; }", '<div id="target">Target</div><p id="peer">Peer</p>');
    const target = doc.querySelector("#target"), peer = doc.querySelector("#peer");
    const before = rect(target), peerBefore = rect(peer);
    const selected = editor.selectHTML("#target", { reveal: false });
    editor.updateElement({ id: selected.id, x: selected.x + 17, y: selected.y + 9 });
    await wait(60);
    same({ ...before, x: before.x + 17, y: before.y + 9 }, rect(target), "transformed move");
    editor.setSelectedHTMLText("Long replacement ".repeat(8));
    await wait(60);
    same({ ...before, x: before.x + 17, y: before.y + 9 }, rect(target), "transformed text");
    same(peerBefore, rect(peer), "transformed peer");
  });

  await run("scaled parent and negative motion preserve coordinates", async () => {
    const doc = await load("#parent { transform:scale(1.4); transform-origin:0 0; width:500px; } #target { width:180px; padding:8px; transform:scale(1.1); }", '<main id="parent"><div id="target">Target</div><p id="peer">Peer</p></main>');
    const target = doc.querySelector("#target"), peer = doc.querySelector("#peer");
    const peerBefore = rect(peer);
    editor.selectHTML("#target", { reveal: false });
    for (const [dx, dy] of [[-35, 27], [64, -18]]) {
      const selected = editor.getSelection();
      editor.updateElement({ id: selected.id, x: selected.x + dx, y: selected.y + dy });
      same({ ...rect(target), x: selected.x + dx, y: selected.y + dy }, rect(target), "scaled move");
      same(peerBefore, rect(peer), "scaled peer");
    }
    const selected = editor.getSelection();
    editor.updateElement({ id: selected.id, w: selected.w + 35, h: selected.h + 20 });
    same({ x: selected.x, y: selected.y, w: selected.w + 35, h: selected.h + 20 }, rect(target), "scaled resize");
    same(peerBefore, rect(peer), "scaled resize peer");
  });

  await run("native inline editing never changes display or canvas", async () => {
    const doc = await load("#paragraph { width:250px; }", '<p id="paragraph">Prefix <strong id="target">many words wrapping naturally across several lines in a paragraph</strong> suffix</p><p id="peer">Below</p>');
    const target = doc.querySelector("#target"), peer = doc.querySelector("#peer"), win = doc.defaultView;
    const before = rect(target), peerBefore = rect(peer), canvas = viewport(), source = editor.exportHTML();
    editor.selectHTML("#target", { reveal: false });
    editor.command("editText");
    await wait(120);
    check(target.isContentEditable, "Native editor did not focus the inline target");
    check(win.getComputedStyle(target).display === "inline", "Entering editing changed inline display");
    same(before, rect(target), "focus geometry");
    same(peerBefore, rect(peer), "focus peer");
    same(canvas, viewport(), "focus canvas");
    for (let i = 0; i < 6; i++) {
      target.dispatchEvent(new win.InputEvent("beforeinput", { bubbles:true, inputType:"insertParagraph" }));
      target.appendChild(doc.createElement("br"));
      target.appendChild(doc.createTextNode("Additional line of text"));
      target.dispatchEvent(new win.InputEvent("input", { bubbles:true, inputType:"insertParagraph" }));
      await wait(45);
      same(peerBefore, rect(peer), "input peer");
      same(canvas, viewport(), "input canvas");
    }
    target.dispatchEvent(new win.KeyboardEvent("keydown", { key:"Escape", bubbles:true }));
    await wait(90);
    same(canvas, viewport(), "blur canvas");
    check(win.getComputedStyle(target).display === "inline", "Exiting editing changed inline display");
    await editor.command("undo");
    check(editor.exportHTML() === source, "Native editing undo did not restore source");
  });

  await run("free mode preserves an existing flow slot", async () => {
    const doc = await load("#row { display:flex; gap:20px; } #row > div { width:120px; height:50px; }", '<main id="row"><div id="target">Target</div><div id="peer">Peer</div></main>');
    const target = doc.querySelector("#target"), peer = doc.querySelector("#peer");
    const before = rect(target), peerBefore = rect(peer);
    const selected = editor.selectHTML("#target", { reveal: false });
    editor.command("setLayoutFree");
    editor.updateElement({ id: selected.id, x: selected.x + 15, y: selected.y + 7, w: selected.w + 30 });
    await wait(90);
    same(peerBefore, rect(peer), "free peer");
    same({ ...before, x: before.x + 15, y: before.y + 7, w: before.w + 30 }, rect(target), "free target");
    editor.command("setLayoutTransform");
  });

  if (failures.length) throw new Error(failures.join("\n"));
  window.webkit.messageHandlers.flowStability.postMessage({ passed });
})().catch(error => window.webkit.messageHandlers.flowStability.postMessage({ error: `${error.message || error}\n${error.stack || ""}` }));
