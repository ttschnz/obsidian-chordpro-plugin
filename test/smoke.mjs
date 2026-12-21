// Smoke test for harness.mjs: launches isolated Obsidian with a trivial dummy
// plugin (desktop, then mobile emulation), checks it loaded, takes screenshots,
// and verifies no Obsidian process is left behind.
//
//   OBSIDIAN_HARNESS_TMP=/some/tmp node test/smoke.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { launchObsidian } from './harness.mjs';

const tmpRoot = path.resolve(process.env.OBSIDIAN_HARNESS_TMP || path.join(os.tmpdir(), 'obsidian-harness'));
const pluginId = 'harness-dummy';
const pluginDir = path.join(tmpRoot, 'dummy-plugin');
const vaultDir = path.join(tmpRoot, 'vault-smoke');
const shotDir = path.join(tmpRoot, 'screenshots');

// --- dummy plugin
fs.mkdirSync(pluginDir, { recursive: true });
fs.writeFileSync(path.join(pluginDir, 'manifest.json'), JSON.stringify({
  id: pluginId, name: 'Harness Dummy', version: '0.0.1', minAppVersion: '1.0.0',
  description: 'Dummy plugin for the e2e harness smoke test', author: 'harness', isDesktopOnly: false,
}, null, 2));
fs.writeFileSync(path.join(pluginDir, 'main.js'), `
const { Plugin, Notice } = require('obsidian');
module.exports = class HarnessDummy extends Plugin {
  async onload() {
    this.addCommand({ id: 'say-hello', name: 'Say hello', callback: () => new Notice('hello from dummy') });
    this.addRibbonIcon('music', 'Harness dummy', () => new Notice('ribbon clicked'));
    window.__harnessDummyLoaded = (window.__harnessDummyLoaded || 0) + 1;
  }
};
`);
fs.writeFileSync(path.join(pluginDir, 'styles.css'), `.harness-dummy-marker { color: red; }\n`);

// --- fresh vault
fs.rmSync(vaultDir, { recursive: true, force: true });
fs.mkdirSync(vaultDir, { recursive: true });
fs.writeFileSync(path.join(vaultDir, 'Hello.md'), '# Hello\n\nSmoke test note.\n');

const spawnedPids = [];
const t0 = Date.now();
const elapsed = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';

async function run(mobile) {
  const label = mobile ? 'mobile' : 'desktop';
  const ob = await launchObsidian({ vaultDir, pluginId, pluginDir, mobile, tmpRoot, verbose: true });
  spawnedPids.push(ob.pid);
  try {
    console.log(`[${label}] ready after ${elapsed()} (display: ${ob.displayMode})`);
    assert.equal(await ob.js(`!!app.plugins.plugins['${pluginId}']`), true, 'plugin instance exists');
    assert.equal(await ob.js(`app.plugins.isEnabled()`), true, 'restricted mode off');
    assert.equal(await ob.js(`!!app.commands.commands['${pluginId}:say-hello']`), true, 'command registered');
    assert.equal(await ob.js(`window.__harnessDummyLoaded`), 1, 'onload ran once');
    assert.equal(await ob.js(`app.vault.adapter.basePath`), vaultDir, 'correct vault');
    assert.equal(await ob.js(`app.isMobile`), !!mobile, 'isMobile');
    await ob.js(`app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath('Hello.md'))`);
    await ob.waitFor(`app.workspace.getActiveFile()?.path === 'Hello.md'`, 'Hello.md open');
    assert.equal(await ob.js(`app.commands.executeCommandById('${pluginId}:say-hello')`), true, 'command executes');
    await ob.waitFor(`[...document.querySelectorAll('.notice')].some(n => n.textContent.includes('hello from dummy'))`, 'notice');
    if (!mobile) {
      assert.equal(await ob.js(`!!document.querySelector('.side-dock-ribbon-action[aria-label="Harness dummy"]')`), true, 'ribbon icon');
    } else {
      const cls = await ob.js(`[...document.body.classList].filter(c => /mobile|phone|tablet/.test(c)).join(' ')`);
      assert.match(cls, /is-phone/, 'phone layout');
      console.log(`[${label}] body classes: ${cls}`);
    }
    const file = await ob.screenshot(path.join(shotDir, `smoke-${label}.png`));
    console.log(`[${label}] screenshot: ${file}`);
    if (ob.errors.length) console.log(`[${label}] page errors:`, ob.errors);
  } finally {
    await ob.close();
  }
}

try {
  await run(false);
  await run('phone');
} finally {
  // leak check: none of our process groups alive, no process referencing our tmp root
  const alive = spawnedPids.filter((pid) => { try { process.kill(-pid, 0); return true; } catch { return false; } });
  const procs = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).split('\n');
  // our Obsidian/Electron processes carry --user-data-dir=<tmpRoot>/p-XXXX/ud
  const ps = procs.filter((l) => l.includes(path.join(tmpRoot, 'p-')));
  const anyObs = procs.filter((l) => /\/bin\/obsidian|obsidian-\d|obsidian\/app\.asar|Xvfb/.test(l));
  console.log('obsidian/Xvfb processes now:', anyObs.length ? anyObs : 'none');
  assert.deepEqual(alive, [], 'process groups still alive');
  assert.deepEqual(ps, [], 'processes referencing tmp root still running');
}
console.log(`SMOKE OK (${elapsed()})`);
