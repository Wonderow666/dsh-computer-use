// A browser the model can actually talk to: Chrome DevTools Protocol over the
// WebSocket built into Node. No Playwright, no npm install - one process, one
// socket, and the same "no dependencies" rule as the rest of the plugin.
//
// The point is not "drive a browser instead of the desktop". It is that a web
// console has a DOM, and a DOM has names. `click button[data-testid=create]`
// survives a resize, a theme change and a scroll; `click 1840 612` does not.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const EDGE = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
];
const CHROME = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
];

export function findBrowser(exe) {
  if (exe) return fs.existsSync(exe) ? exe : null;
  for (const p of EDGE.concat(CHROME)) if (fs.existsSync(p)) return p;
  return null;
}

async function getJson(url, timeoutMs = 2000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Is something already listening on this debugging port? */
export async function probe(port) {
  const v = await getJson(`http://127.0.0.1:${port}/json/version`, 1200);
  return v && v.webSocketDebuggerUrl ? v : null;
}

/**
 * Make sure a debuggable browser exists. Attaching to the person's own window is
 * not possible without the flag (Chromium refuses), so the honest options are
 * "reuse the one we started earlier" or "start one with its own profile, which
 * keeps its cookies between runs".
 */
export async function ensureBrowser(opts = {}) {
  const port = Number(opts.port) || 9222;
  const existing = await probe(port);
  if (existing) {
    return { port, spawned: false, browser: existing.Browser || "chromium", version: existing["Browser"] || null };
  }
  const exe = findBrowser(opts.exe);
  if (!exe) throw new Error("no Edge or Chrome found; pass exe in the plugin config or install one");
  const profileDir = opts.profileDir || path.join(opts.artifacts || process.cwd(), "browser-profile");
  fs.mkdirSync(profileDir, { recursive: true });
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=Translate",
    "--disable-background-networking"
  ];
  if (opts.headless) args.push("--headless=new", "--disable-gpu", "--window-size=1280,900");
  else args.push("--start-maximized");
  const child = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    const v = await probe(port);
    if (v) return { port, exe, spawned: true, pid: child.pid, browser: v.Browser || "chromium", version: v.Browser || null };
  }
  throw new Error(`the browser did not open a debugging port at ${port}; start it yourself with --remote-debugging-port=${port}`);
}

export async function listTabs(port) {
  const list = await getJson(`http://127.0.0.1:${port}/json/list`, 2000);
  if (!Array.isArray(list)) throw new Error(`no debugging endpoint at 127.0.0.1:${port} - run browser "open" first`);
  return list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl).map((t) => ({
    id: t.id, title: t.title, url: t.url, ws: t.webSocketDebuggerUrl
  }));
}

/**
 * Minimal CDP connection. One socket, one page; requests carry an id and either
 * resolve or reject, events go to whoever subscribed.
 */
export function connect(wsUrl, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(wsUrl); } catch (e) { reject(new Error(`cannot open a CDP socket: ${e.message}`)); return; }
    const pending = new Map();
    const listeners = new Set();
    let nextId = 0;
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; try { ws.close(); } catch {} reject(new Error("CDP connection timed out")); } }, timeoutMs);

    const api = {
      send(method, params = {}) {
        const id = ++nextId;
        return new Promise((res, rej) => {
          pending.set(id, { res, rej });
          try { ws.send(JSON.stringify({ id, method, params })); }
          catch (e) { pending.delete(id); rej(new Error(`CDP send failed: ${e.message}`)); }
        });
      },
      on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      waitFor(method, ms = 10000) {
        return new Promise((res, rej) => {
          const t = setTimeout(() => { off(); rej(new Error(`no ${method} within ${ms}ms`)); }, ms);
          const off = api.on((msg) => { if (msg.method === method) { clearTimeout(t); off(); res(msg.params); } });
        });
      },
      close() { try { ws.close(); } catch { /* already gone */ } }
    };

    ws.addEventListener("open", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(api);
    });
    ws.addEventListener("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error("the CDP socket refused to open (is the browser still running?)"));
    });
    ws.addEventListener("close", () => {
      for (const [, p] of pending) p.rej(new Error("the browser closed the CDP socket"));
      pending.clear();
    });
    ws.addEventListener("message", (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message || "CDP error"));
        else p.res(msg.result);
        return;
      }
      if (msg.method) for (const fn of listeners) { try { fn(msg); } catch { /* a listener must not kill the socket */ } }
    });
  });
}

/** Run an expression in the page and bring back a JSON-safe value. */
export async function evaluate(cdp, expression) {
  const r = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || "evaluation failed";
    throw new Error(String(text).split("\n")[0].slice(0, 300));
  }
  const v = r.result || {};
  return v.value;
}

export async function waitReady(cdp, ms = 15000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      const state = await evaluate(cdp, "document.readyState");
      if (state === "complete" || state === "interactive") return state;
    } catch { /* navigating */ }
    await sleep(150);
  }
  return "timeout";
}

export async function navigate(cdp, url, ms = 20000) {
  await cdp.send("Page.enable").catch(() => {});
  await cdp.send("Page.navigate", { url });
  const state = await waitReady(cdp, ms);
  // A new document forgets the page-level download rule, so set it again here.
  await pageDownloads(cdp);
  return state;
}

export async function textOf(cdp, selector) {
  if (!selector) return evaluate(cdp, "document.body ? document.body.innerText : ''");
  const sel = JSON.stringify(selector);
  return evaluate(cdp, `(() => { const e = document.querySelector(${sel}); return e ? (e.innerText || e.value || "") : null; })()`);
}

/** Real mouse events at the element's centre: a JS .click() lies to some apps. */
export async function clickSelector(cdp, selector) {
  const sel = JSON.stringify(selector);
  // Ask the page why it cannot be clicked, not just "not found". The four real
  // answers are: not in the DOM / no box / covered by a layer / disabled.
  const box = await evaluate(cdp, `(() => {
    const e = document.querySelector(${sel});
    if (!e) {
      const frames = document.querySelectorAll("iframe").length;
      const hosts = Array.from(document.querySelectorAll("*")).filter((x) => x.shadowRoot).length;
      return { missing: true, frames, hosts };
    }
    e.scrollIntoView({ block: "center", inline: "center" });
    const r = e.getBoundingClientRect();
    const inShadow = e.getRootNode && e.getRootNode() !== document;
    const disabled = !!(e.disabled || e.getAttribute("aria-disabled") === "true" || e.getAttribute("disabled") !== null);
    if (!r.width || !r.height) {
      const cs = getComputedStyle(e);
      return { hidden: true, tag: e.tagName, inShadow, disabled, display: cs.display, visibility: cs.visibility };
    }
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    const coveredBy = top && top !== e && !e.contains(top)
      ? (top.tagName.toLowerCase() + (top.id ? "#" + top.id : "") + (top.className && typeof top.className === "string" ? "." + top.className.split(" ")[0] : ""))
      : null;
    return { x, y, tag: e.tagName, text: (e.innerText || "").slice(0, 40), inShadow, disabled, coveredBy };
  })()`);
  if (!box) throw new Error(`the page did not answer for ${selector}`);
  if (box.missing) {
    const where = [];
    if (box.frames) where.push(box.frames + " iframe(s)");
    if (box.hosts) where.push(box.hosts + " shadow root(s)");
    throw new Error(
      `no element matches ${selector}` +
      (where.length ? ` - it may live in ${where.join(" or ")}, which a plain selector does not see` : "")
    );
  }
  if (box.hidden) {
    throw new Error(
      `the element matches ${selector} but has no box on screen (display: ${box.display}, visibility: ${box.visibility})` +
      (box.inShadow ? " - it is inside a shadow root" : "")
    );
  }
  if (box.disabled) {
    throw new Error(`the element matches ${selector} but is disabled - check the app state before clicking it`);
  }
  if (box.coveredBy) {
    throw new Error(
      `the element matches ${selector} but ${box.coveredBy} covers its centre - that is usually a guide layer or a dialog: try action=dismiss, or close the dialog first`
    );
  }
  const hit = await evaluate(cdp, `(() => { const e = document.elementFromPoint(${box.x}, ${box.y}); return e ? (e.id || e.tagName) : null; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", {
      type, x: box.x, y: box.y, button: "left", clickCount: 1, buttons: type === "mousePressed" ? 1 : 0
    });
  }
  return { ...box, hit };
}

/**
 * Fill a field the way a person would: focus, set the value through the native
 * setter (React and Vue listen to that one, not to el.value = x), then tell them
 * it changed.
 */
export async function fillSelector(cdp, selector, text) {
  const sel = JSON.stringify(selector);
  const val = JSON.stringify(String(text));
  const got = await evaluate(cdp, `(() => {
    const e = document.querySelector(${sel});
    if (!e) return { missing: true };
    if (e.disabled || e.getAttribute("aria-disabled") === "true") return { disabled: true, tag: e.tagName };
    if (e.readOnly) return { readonly: true, tag: e.tagName };
    e.focus();
    const proto = e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : (e instanceof HTMLInputElement ? HTMLInputElement.prototype : null);
    const desc = proto && Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(e, ${val}); else e.value = ${val};
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
    return { value: e.value };
  })()`);
  if (!got) throw new Error(`the page did not answer for ${selector}`);
  if (got.missing) throw new Error(`no element matches ${selector}`);
  if (got.disabled) throw new Error(`the field matches ${selector} but is disabled - check the app state`);
  if (got.readonly) throw new Error(`the field matches ${selector} but is read-only - it is not the value you set`);
  return got.value;
}

export async function screenshot(cdp, out) {
  const r = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(r.data, "base64"));
  return { path: out, bytes: fs.statSync(out).size };
}

/** Hand a file to a real <input type=file>, no dialog involved. */
export async function setFileInput(cdp, selector, file) {
  const target = path.resolve(file);
  if (!fs.existsSync(target)) throw new Error(`no such file ${target}`);
  await cdp.send("DOM.enable").catch(() => {});
  const { root } = await cdp.send("DOM.getDocument", { depth: 1 });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`no element matches ${selector}`);
  await cdp.send("DOM.setFileInputFiles", { nodeId, files: [target] });
  return target;
}

/** Downloads go where we say, instead of somewhere in a profile nobody reads. */
let downloadDir = null;

// The rule lives as long as the browser-level CDP session that made it. Closing
// that session silently restores "save to the user's Downloads", so it is kept
// open for the life of this process and doubles as the download event listener.
let downloadSession = null;
const downloadNames = new Map(); // guid -> suggested filename

function keepDownloads(browserCdp) {
  downloadSession = browserCdp;
  browserCdp.on((msg) => {
    if (msg.method === "Browser.downloadWillBegin") {
      downloadNames.set(msg.params.guid, msg.params.suggestedFilename || msg.params.guid);
      return;
    }
    if (msg.method !== "Browser.downloadProgress") return;
    const { guid, state } = msg.params;
    if (state !== "completed") return;
    const name = downloadNames.get(guid) || guid;
    downloadNames.delete(guid);
    const from = path.join(downloadDir, guid);
    const to = path.join(downloadDir, name);
    if (!downloadDir) return;
    // allowAndName stores the file under its guid; the person wants the name
    // the page suggested. Retry briefly: the progress event can precede the
    // final write by a few milliseconds.
    let tries = 0;
    const settle = () => {
      try { fs.renameSync(from, to); }
      catch (e) {
        if (tries++ < 20) setTimeout(settle, 100);
      }
    };
    settle();
  });
}

async function pageDownloads(cdp) {
  // Deliberately empty. On Edge 158 a page-level "allow" overrides the
  // browser-level rule with "save to the user's Downloads", so the only
  // setting we make is the browser-wide allowAndName in setDownloads().
  return cdp;
}

/** A tab of its own. Pages that open popups deserve a place to live, not a fight. */
export async function newTab(browserCdp, url) {
  const got = await browserCdp.send("Target.createTarget", { url: url || "about:blank" });
  return got.targetId;
}

/** Close one tab by the target id listTabs() reported. */
export async function closeTab(browserCdp, targetId) {
  await browserCdp.send("Target.closeTarget", { targetId });
  return targetId;
}

/** back / forward / reload on the page we are already attached to. */
export async function pageHistory(cdp, op, timeoutMs = 15000) {
  if (op === "reload") {
    await cdp.send("Page.reload", {});
  } else {
    const expr = op === "forward" ? "history.forward()" : "history.back()";
    await evaluate(cdp, expr);
  }
  const state = await waitReady(cdp, timeoutMs);
  const url = await evaluate(cdp, "location.href");
  const title = await evaluate(cdp, "document.title");
  return { state, url, title };
}

/**
 * Answer a JS dialog (alert/confirm/prompt). Chromium holds the page until it is
 * answered, so this is not politeness - it is the only way the page moves again.
 */
export async function handleDialog(cdp, accept, promptText) {
  const params = { accept: Boolean(accept) };
  if (typeof promptText === "string") params.promptText = promptText;
  try {
    // Page must already be enabled on this session by the time the dialog opens:
    // enabling it while the renderer is paused just waits forever.
    await cdp.send("Page.handleJavaScriptDialog", params);
  } catch (e) {
    throw new Error(`no dialog is open (${String(e.message || e).slice(0, 120)})`);
  }
  return { accepted: Boolean(accept) };
}

/** Kept for callers that want to know whether downloads are configured. */
export async function applyDownloads(cdp) {
  await pageDownloads(cdp);
  return downloadDir;
}

// Cloud consoles love a guide layer: the page dims, clicks land on nothing,
    // and the only way out is a small X in a corner. This clicks the apologies
    // by name - 关闭 / 我知道了 / 跳过 / Got it / Skip - inside anything that
    // looks like a modal, mask or tour, and reports what it closed.
    export async function dismissOverlays(cdp, dry) {
      // A guide layer can live inside a shadow root or a same-origin frame. A
      // plain document.querySelectorAll misses it, which is exactly the case
      // that wastes ten minutes looking at a dimmed page.
      const expr = `(() => {
        const DRY = ${dry ? "true" : "false"};
        const NAMES = /^(关闭|关闭提示|关闭引导|我知道了|知道了|跳过|跳过引导|下次再说|稍后再说|稍后|不再提示|不用了|got it|close|dismiss|skip|not now|maybe later|no thanks)$/i;
        const vis = (el) => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 30 && r.height > 20 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity || 1) > 0.05;
        };
        const txt = (el) => (el.innerText || el.textContent || "").trim().slice(0, 40);
        const roots = [];
        const visit = (node) => {
          roots.push(node);
          let all = [];
          try { all = Array.from(node.querySelectorAll("*")); } catch (e) { all = []; }
          for (const el of all) {
            if (el.shadowRoot) visit(el.shadowRoot);
            if (el.tagName === "IFRAME") {
              try { if (el.contentDocument) visit(el.contentDocument); } catch (e) { /* cross-origin */ }
            }
          }
        };
        visit(document);
        const pick = (sel) => roots.flatMap((r) => {
          try { return Array.from(r.querySelectorAll(sel)); } catch (e) { return []; }
        });
        const overlays = pick('[role=dialog],[class*=modal],[class*=mask],[class*=overlay],[class*=guide],[class*=tour],[class*=popover],[class*=drawer]').filter(vis);
        const hits = [];
        for (const root of overlays) {
          const cands = Array.from(root.querySelectorAll('button,[role=button],a,[class*=close],[aria-label]')).filter(vis);
          for (const c of cands) {
            const label = (c.getAttribute('aria-label') || c.getAttribute('title') || txt(c) || "").trim();
            if (!NAMES.test(label)) continue;
            hits.push({ el: c, label, overlay: String(root.className || "").slice(0, 60) });
            break;
          }
        }
        if (!hits.length) {
          for (const el of pick('button,[role=button],a')) {
            if (!vis(el)) continue;
            const label = txt(el);
            if (!NAMES.test(label)) continue;
            hits.push({ el, label, overlay: String((el.parentElement && el.parentElement.className) || "").slice(0, 60) });
            if (hits.length >= 3) break;
          }
        }
        if (!hits.length) {
          // Icon-only close buttons: no label, but a size and a place. Only
          // inside a layer we already recognised, so a maximise box in the app
          // chrome is never a candidate.
          const shown = (el) => {
            const r = el.getBoundingClientRect();
            const s = getComputedStyle(el);
            return r.width >= 10 && r.height >= 10 && s.visibility !== "hidden" && s.display !== "none";
          };
          for (const root of overlays) {
            const rr = root.getBoundingClientRect();
            for (const el of Array.from(root.querySelectorAll('button,[role=button],a,[class*=close],svg,span')).filter(shown)) {
              const r = el.getBoundingClientRect();
              if (r.width > 44 || r.height > 44) continue;
              const nearRight = r.left > rr.right - 80;
              const nearTop = r.top < rr.top + 80;
              if (!nearRight || !nearTop) continue;
              hits.push({ el: el.closest("button,a,[role=button]") || el, label: "(corner)", overlay: String(root.className || "").slice(0, 60), via: "corner" });
              break;
            }
            if (hits.length) break;
          }
        }
        const out = [];
        for (const h of hits.slice(0, 3)) {
          out.push({ label: h.label, tag: h.el.tagName.toLowerCase(), overlay: h.overlay, via: h.via || "name" });
          if (!DRY) h.el.click();
        }
        return { found: out, frames: roots.length };
      })()`;
      return evaluate(cdp, expr);
    }

    export async function setDownloads(browserCdp, dir, port) {
  const target = path.resolve(dir);
  fs.mkdirSync(target, { recursive: true });
  downloadDir = target;
  // "allow" is silently ignored on this build (Edge 158 writes to the user's
  // Downloads anyway); "allowAndName" is honoured and names files by guid, so
  // keepDownloads() renames them to the suggested name on completion.
  keepDownloads(browserCdp);
  await browserCdp.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: target, eventsEnabled: true });
  if (port) {
    for (const tab of await listTabs(port).catch(() => [])) {
      const cdp = await connect(tab.ws).catch(() => null);
      if (!cdp) continue;
      await pageDownloads(cdp);
      cdp.close();
    }
  }
  return target;
}
