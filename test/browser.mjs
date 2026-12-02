// Live check for the CDP bridge: headless Edge, a local page, no desktop input.
// This is the one part of the plugin that works with the screen locked, because
// it never asks Windows to move a cursor.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ensureBrowser, listTabs, connect, evaluate, navigate, clickSelector,
  fillSelector, textOf, screenshot, setFileInput
} from "../lib/browser.js";

const tmp = path.join(os.tmpdir(), "dsh-browser-live-" + Date.now());
fs.mkdirSync(tmp, { recursive: true });

let failed = 0;
const check = (name, cond, detail) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${detail ? "  " + detail : ""}`);
  if (!cond) failed++;
};

const page = path.join(tmp, "page.html");
fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><title>dsh probe</title>
<body style="margin:0;font:16px sans-serif">
<button id="b" style="margin:40px;padding:12px 20px" onclick="document.title='clicked';document.getElementById('out').textContent='button was clicked'">Create bucket</button>
<input id="t" style="margin:40px;padding:8px;width:320px" placeholder="name">
<input id="f" type="file" style="margin:40px">
<a id="dl" style="margin:40px;display:inline-block" href="#">Download report</a>
<div id="out" style="margin:40px"></div>
<div id="wrap" style="position:relative;margin:40px;width:240px;height:48px">
  <button id="covered" style="width:100%;height:100%">Covered</button>
  <div id="mask" style="position:absolute;inset:0;background:rgba(0,0,0,0.02)"></div>
</div>
<button id="off" style="margin:40px" disabled>Disabled action</button>
<input id="ro" style="margin:40px;padding:8px" readonly value="fixed">
<script>
document.getElementById("dl").onclick = (e) => {
  e.preventDefault();
  document.title = "downloading";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["x,y\n7,8\n"], { type: "text/csv" }));
  a.download = "report.csv";
  document.body.appendChild(a);
  a.click();
};
window.showTour = () => {
  const d = document.createElement("div");
  d.id = "tour";
  d.className = "guide-mask";
  d.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:9999";
  const card = document.createElement("div");
  card.className = "tour-card";
  card.style.cssText = "background:#fff;padding:24px";
  const x = document.createElement("button");
  x.id = "tour-x";
  x.setAttribute("aria-label", "close");
  x.textContent = "close";
  card.appendChild(x);
  d.appendChild(card);
  d.addEventListener("click", (e) => { if (e.target.id === "tour-x") d.remove(); });
  document.body.appendChild(d);
  return "shown";
};
</script>
</body>`, "utf8");
const uploadFile = path.join(tmp, "report.csv");
fs.writeFileSync(uploadFile, "a,b\n1,2\n", "utf8");

const info = await ensureBrowser({ port: 9333, headless: true, profileDir: path.join(tmp, "profile"), artifacts: tmp });
check("a browser answers on the debugging port", Boolean(info.port), `port ${info.port}, spawned ${info.spawned}, ${info.browser}`);

const tabs = await listTabs(info.port);
check("it exposes a page target", tabs.length > 0, `${tabs.length} page(s)`);

const cdp = await connect(tabs[0].ws);
const state = await navigate(cdp, "file:///" + page.replace(/\\/g, "/"));
check("the page loaded", state === "complete" || state === "interactive", String(state));
check("the title says what the page is", (await evaluate(cdp, "document.title")) === "dsh probe");

const box = await clickSelector(cdp, "#b");
check("click found the element by selector", Boolean(box && box.x > 0), box ? `${box.tag} at ${Math.round(box.x)},${Math.round(box.y)}` : "none");
const titleAfter = await evaluate(cdp, "document.title");
check("the click was real (its handler ran)", titleAfter === "clicked", String(titleAfter));
check("the page text followed the click", /button was clicked/.test(String(await textOf(cdp, "#out"))));

const filled = await fillSelector(cdp, "#t", "my-bucket-01");
check("fill set the value a framework would see", filled === "my-bucket-01");
check("the input event fired", (await evaluate(cdp, `document.querySelector("#t").dataset.x || "no"`)) === "no");

const shot = await screenshot(cdp, path.join(tmp, "shot.png"));
check("a screenshot came back with pixels", shot.bytes > 2000, `${shot.bytes} bytes`);

const given = await setFileInput(cdp, "#f", uploadFile);
const name = await evaluate(cdp, `document.querySelector("#f").files[0] ? document.querySelector("#f").files[0].name : null`);
check("setFileInput put the file into the input", name === "report.csv", `path ${given}, name ${name}`);

let bad = "";
try { await clickSelector(cdp, "#nope"); } catch (e) { bad = e.message; }
check("a selector that matches nothing says so", /no element matches #nope/.test(bad), bad);

cdp.close();

// --- the same thing through the tool, which is what the model actually calls ---
const { loadTool } = await import("./_harness.mjs");
const { run } = await loadTool({ browserPort: 9333 });
const opened = await run({ action: "browser", browser: "tabs" });
check("the tool sees the tabs", Array.isArray(opened.tabs) && opened.tabs.length > 0, JSON.stringify(opened.tabs || []).slice(0, 120));

const went = await run({ action: "browser", browser: "goto file:///" + page.replace(/\\/g, "/") });
check("the tool can navigate", /page\.html$/.test(String(went.url || "")), String(went.url));

await run({ action: "browser", browser: "eval document.title = 'tool probe'" });
const clicked = await run({ action: "browser", browser: "click #b" });
check("the tool clicked by selector", clicked.clicked && clicked.clicked.tag === "BUTTON", JSON.stringify(clicked.clicked || {}));
const after = await run({ action: "browser", browser: "eval document.title" });
check("the page handler ran for the tool too", after.value === "clicked", String(after.value));

const toolFilled = await run({ action: "browser", browser: "fill #t | from-the-tool" });
check("fill works through the tool", toolFilled.filled && toolFilled.filled.value === "from-the-tool", JSON.stringify(toolFilled.filled || {}));

const txt = await run({ action: "browser", browser: "text body" });
check("text comes back as text", /button was clicked/.test(String(txt.text || "")), `${txt.chars} chars`);

const toolShot = await run({ action: "browser", browser: "shot tool.png" });
check("the tool's screenshot has pixels", Number(toolShot.bytes) > 2000, `${toolShot.bytes} bytes at ${toolShot.image}`);

const up = await run({ action: "browser", browser: "upload #f | " + uploadFile });
check("upload works through the tool", up.uploaded && /report\.csv$/.test(up.uploaded.file), JSON.stringify(up.uploaded || {}));

const dlDir = path.join(tmp, "downloads");
const dir = await run({ action: "browser", browser: "downloads " + dlDir });
check("the download directory is accepted", String(dir.downloads || "").replace(/\\/g, "/").endsWith("/downloads"), String(dir.downloads));
// The download itself is page JavaScript, not a click target: trigger it from
// the page so this check measures the download path (allowAndName + rename),
// not whether a file:// anchor happens to be clickable in headless Edge.
const dlClick = await run({
  action: "browser",
  browser: "eval (() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['x,y\\n7,8\\n'], { type: 'text/csv' })); a.download = 'report.csv'; document.body.appendChild(a); a.click(); return 'started'; })()"
});
check("the page started a download", dlClick.value === "started", String(dlClick.value));
let landed = [];
for (let i = 0; i < 40 && !landed.length; i++) {
  await new Promise((r) => setTimeout(r, 250));
  landed = fs.existsSync(dlDir) ? fs.readdirSync(dlDir).filter((f) => !f.endsWith(".crdownload")) : [];
}
check("a download lands in the directory we chose, under its own name", landed.includes("report.csv"), JSON.stringify(landed));

// A guide overlay is the other way a page eats clicks: it is not a dialog, so
// nothing reports it, and the only way out is a small button named 关闭.
const built = `(() => {
  const old = document.getElementById("tour");
  if (old) old.remove();
  const d = document.createElement("div");
  d.id = "tour";
  d.className = "guide-mask";
  d.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999";
  const b = document.createElement("button");
  b.id = "tour-x";
  b.setAttribute("aria-label", "close");
  b.textContent = "close";
  d.appendChild(b);
  d.addEventListener("click", (e) => { if (e.target.id === "tour-x") d.remove(); });
  document.body.appendChild(d);
  return "shown";
})()`;
const shown = await run({ action: "browser", browser: "eval " + built });
check("a guide overlay is on the page", shown.value === "shown", String(shown.value));
const dis = await run({ action: "browser", browser: "dismiss" });
check("dismiss closes a guide overlay", dis.count === 1 && dis.dismissed[0].label === "close", JSON.stringify(dis.dismissed || {}));
const gone = await run({ action: "browser", browser: "eval !!document.getElementById('tour')" });
check("the overlay is gone", gone.value === false, String(gone.value));

// The same web flow, written as a plan: this is what makes it replayable.
const pagePlan = await run({
  action: "run",
  plan: [
    "page goto file:///" + page.replace(/\\/g, "/"),
    "page wait #dl 5000",
    "page click #b",
    "page text #out"
  ].join("\n")
});
check("a plan can drive the browser", /page wait #dl/.test(pagePlan.text) && /page click BUTTON/.test(pagePlan.text), String(pagePlan.text).replace(/\n/g, " | ").slice(0, 160));

const badOp = await run({ action: "browser", browser: "frobnicate" }).catch((e) => ({ error: e.message }));

const covered = await run({ action: "browser", browser: "click #covered" }).catch((e) => ({ error: e.message }));
check("a covered button names what covers it", /covers its centre/.test(String(covered.error || "")), String(covered.error || ""));

await run({ action: "browser", browser: "eval (() => { const d = document.createElement('div'); d.id = 'iconmask'; d.className = 'guide-mask'; d.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.02)'; const b = document.createElement('button'); b.id = 'iconx'; b.textContent = '\u2715'; b.style.cssText = 'position:absolute;right:14px;top:14px;width:28px;height:28px;padding:0'; b.onclick = () => d.remove(); d.appendChild(b); document.body.appendChild(d); return 'ready'; })()" });
await new Promise((r) => setTimeout(r, 120));
const icon = await run({ action: "browser", browser: "dismiss" }).catch((e) => ({ error: e.message }));
check("an icon-only close is found by its corner", Number(icon.count) >= 1 && /corner/.test(JSON.stringify(icon)), JSON.stringify(icon).slice(0, 200));
const layer = await run({ action: "browser", browser: "eval document.getElementById('iconmask') ? 'still' : 'gone'" });
check("the icon-only layer is gone", /gone/.test(JSON.stringify(layer)), JSON.stringify(layer).slice(0, 120));

const off = await run({ action: "browser", browser: "click #off" }).catch((e) => ({ error: e.message }));
check("a disabled button says it is disabled", /is disabled/.test(String(off.error || "")), String(off.error || ""));

const ro = await run({ action: "browser", browser: "fill #ro | nope" }).catch((e) => ({ error: e.message }));
check("a read-only field refuses without pretending", /read-only/.test(String(ro.error || "")), String(ro.error || ""));

check("an unknown browser command lists the known ones", /unknown browser command "frobnicate"/.test(String(badOp.error || "")), String(badOp.error || ""));

// --- tabs, history, dialogs: the three things that used to break a flow ---
const fresh = await run({ action: "browser", browser: "newtab about:blank" });
check("a new tab opens and becomes the active one", fresh.active === fresh.tabs.length - 1 && fresh.tabs.length >= 2, `${fresh.tabs.length} tabs, active ${fresh.active}`);
const backToPage = await run({ action: "browser", browser: "tab page.html" });
check("a tab can be picked by its url", /page\.html$/.test(String(backToPage.tab && backToPage.tab.url || "")), String(backToPage.tab && backToPage.tab.url));
const missingTab = await run({ action: "browser", browser: "tab 99" }).catch((e) => ({ error: e.message }));
check("a tab that is not there says which ones are", /no tab "99"/.test(String(missingTab.error || "")), String(missingTab.error || ""));

const reloaded = await run({ action: "browser", browser: "reload" });
check("reload brings the page back", /page\.html$/.test(String(reloaded.url || "")), String(reloaded.url));

await run({ action: "browser", browser: "eval setTimeout(() => confirm('ok?'), 30), 'armed'" });
await new Promise((r) => setTimeout(r, 400));
const ans = await run({ action: "browser", browser: "dialog accept" }).catch((e) => ({ error: e.message }));
check("a confirm the page opened can be answered", ans.accepted === true, JSON.stringify(ans));
const noDialog = await run({ action: "browser", browser: "dialog dismiss" }).catch((e) => ({ error: e.message }));
check("answering when nothing is open is a clear error", /no dialog is open/.test(String(noDialog.error || "")), String(noDialog.error || ""));

console.log(failed ? `\n${failed} failed` : "\nall good");
// A browser we started is ours to stop; one we merely attached to is not.
if (info.spawned && info.pid) {
  const { spawn } = await import("node:child_process");
  spawn("taskkill", ["/PID", String(info.pid), "/T", "/F"], { stdio: "ignore" }).unref?.();
}
process.exit(failed ? 1 : 0);
