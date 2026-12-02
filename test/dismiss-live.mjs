// Live check for v0.33.0: element state + a dry-run dismiss on this desktop.
import { loadTool } from "./_harness.mjs";

const t = await loadTool({ artifactsDir: "F:/Dharness/computer-use/artifacts/v0330" });

const ui = await t.run({ action: "ui", max: 12 });
console.log("ui:", JSON.stringify(ui).slice(0, 900));

const dry = await t.run({ action: "dismiss", dryRun: true });
console.log("dismiss dry:", JSON.stringify(dry).slice(0, 700));

const real = await t.run({ action: "dismiss" });
console.log("dismiss:", JSON.stringify(real).slice(0, 700));

process.exit(0);
