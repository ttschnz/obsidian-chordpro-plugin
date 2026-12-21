// Screenshots for README.md (docs/*.png), from the public-domain fixture songs.
// Run: OBSIDIAN_HARNESS_TMP=<dir> node test/readme-shots.mjs   (after npm run build)
import { cpSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { launchObsidian } from "./harness.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "docs");
const vault = mkdtempSync(join(tmpdir(), "cp-shots-"));
mkdirSync(join(vault, "Songs"), { recursive: true });
for (const f of ["amazing-grace.cho", "stille-nacht.cho"]) cpSync(join(here, "fixtures", "songs", f), join(vault, "Songs", f));
// a hymn with many verses for the column layout (all verses public domain, John Newton 1779)
writeFileSync(join(vault, "Songs", "amazing-grace-long.cho"), [
  "{title: Amazing Grace}", "{artist: John Newton (1779)}", "{key: G}", "",
  ...[
    ["A[G]mazing [G7]grace, how [C]sweet the [G]sound", "That saved a wretch like [D]me", "I [G]once was [G7]lost, but [C]now am [G]found", "Was [Em]blind, but [D]now I [G]see"],
    ["'Twas [G]grace that [G7]taught my [C]heart to [G]fear", "And grace my fears re[D]lieved", "How [G]precious [G7]did that [C]grace ap[G]pear", "The [Em]hour I [D]first be[G]lieved"],
    ["Through [G]many [G7]dangers, [C]toils and [G]snares", "I have already [D]come", "'Tis [G]grace hath [G7]brought me [C]safe thus [G]far", "And [Em]grace will [D]lead me [G]home"],
    ["The [G]Lord has [G7]promised [C]good to [G]me", "His word my hope se[D]cures", "He [G]will my [G7]shield and [C]portion [G]be", "As [Em]long as [D]life en[G]dures"],
    ["Yea, [G]when this [G7]flesh and [C]heart shall [G]fail", "And mortal life shall [D]cease", "I [G]shall pos[G7]sess, with[C]in the [G]veil", "A [Em]life of [D]joy and [G]peace"],
    ["The [G]earth shall [G7]soon dis[C]solve like [G]snow", "The sun forbear to [D]shine", "But [G]God, who [G7]called me [C]here be[G]low", "Will [Em]be for[D]ever [G]mine"],
  ].flatMap((v) => ["{start_of_verse}", ...v, "{end_of_verse}", ""]),
].join("\n"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ob = await launchObsidian({ vaultDir: vault, pluginId: "chordpro-songs", pluginDir: join(here, "..", "dist"), width: 1280, height: 800 });
try {
  const V = `app.workspace.activeLeaf.view`;
  const open = async (f, mode = "view") => {
    await ob.js(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify("Songs/" + f)}), { state: { mode: ${JSON.stringify(mode)} } })`);
    await ob.waitFor(`!!document.querySelector(".cp-mode-${mode} .cp-chord")`, "song open");
    await sleep(600);
  };
  const set = (k, v) => ob.js(`(() => { const p = app.plugins.plugins["chordpro-songs"]; p.settings[${JSON.stringify(k)}] = ${JSON.stringify(v)}; p.refreshViews(); })()`);
  await ob.js(`app.workspace.getLeavesOfType("file-explorer")[0]?.view.revealInFolder(app.vault.getAbstractFileByPath("Songs/amazing-grace.cho"))`);

  await set("viewFontSize", 22);
  await open("stille-nacht.cho");
  await set("tones", true);
  await set("german", true);
  await sleep(500);
  await ob.screenshot(join(out, "reading-view.png"));
  await set("tones", false);
  await set("german", false);

  await ob.js(`app.workspace.leftSplit.collapse()`);
  await open("amazing-grace-long.cho");
  await ob.screenshot(join(out, "columns.png"));

  await open("amazing-grace.cho", "edit");
  const p = await ob.js(`(() => { const r = document.querySelector('.cp-chord[data-li="8"][data-ci="1"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await ob.cdp("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
  await sleep(500);
  await ob.screenshot(join(out, "editing.png"));

  await ob.js(`app.emulateMobile(true)`).catch(() => {});
  await sleep(1500);
  await ob.waitFor(`document.body.classList.contains("is-mobile") && app.workspace.layoutReady && !!app.plugins.plugins["chordpro-songs"]`, "mobile");
  await ob.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 1, mobile: true });
  await set("viewFontSize", 20);
  await open("amazing-grace.cho");
  await ob.screenshot(join(out, "phone.png"));
  console.log("screenshots written to", out);
} finally {
  await ob.close();
  rmSync(vault, { recursive: true, force: true });
}
