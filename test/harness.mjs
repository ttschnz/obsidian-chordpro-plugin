// End-to-end harness: launches the desktop Obsidian app fully isolated from the
// user's real Obsidian profile, opens one vault with one community plugin
// enabled, and exposes a small Chrome DevTools Protocol client.
//
// Node 22 ESM, no npm dependencies (uses global fetch / WebSocket).
//
// Isolation:
//  - fresh temp Electron profile (--user-data-dir) containing an obsidian.json
//    that lists ONLY the given vault; updates disabled (updateDisabled: true)
//    and no obsidian-*.asar in the profile, so the bundled app.asar runs.
//  - HOME / XDG_* point into the temp profile: Obsidian's CLI socket
//    ($XDG_RUNTIME_DIR/.obsidian-cli.sock), the obsidian:// protocol-handler
//    registration (xdg-settings -> mimeapps.list) and any ~/.config fallback
//    cannot touch the real ones. D-Bus session bus is disabled.
//  - Separate user-data-dir => separate Electron single-instance lock, so it
//    never talks to a running real Obsidian.
//  - Invisible: runs on a private Xvfb display when available, else
//    --ozone-platform=headless.
//  - Spawned detached (own process group); the whole group is killed on
//    close(), on process exit and on SIGINT/SIGTERM.

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- processes

const liveGroups = new Set();
function killGroup(pid, sig = 'SIGKILL') {
  try { process.kill(-pid, sig); } catch {}
}
let exitHooksInstalled = false;
function installExitHooks() {
  if (exitHooksInstalled) return;
  exitHooksInstalled = true;
  process.on('exit', () => { for (const pid of liveGroups) killGroup(pid); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => {
      for (const pid of liveGroups) killGroup(pid);
      process.exit(128 + (os.constants.signals[sig] || 1));
    });
  }
}

function groupAlive(pid) {
  try { process.kill(-pid, 0); return true; } catch { return false; }
}

async function terminateGroup(pid, graceMs = 3000) {
  if (!pid) return;
  killGroup(pid, 'SIGTERM');
  const end = Date.now() + graceMs;
  while (Date.now() < end && groupAlive(pid)) await sleep(100);
  if (groupAlive(pid)) {
    killGroup(pid, 'SIGKILL');
    const end2 = Date.now() + 2000;
    while (Date.now() < end2 && groupAlive(pid)) await sleep(50);
  }
  liveGroups.delete(pid);
}

function which(cmd) {
  for (const dir of (process.env.PATH || '').split(':')) {
    const p = path.join(dir, cmd);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
  }
  return null;
}

async function startXvfb(w, h, logFile) {
  const xvfb = which('Xvfb');
  if (!xvfb) return null;
  const out = fs.openSync(logFile, 'a');
  const proc = spawn(xvfb, ['-displayfd', '3', '-screen', '0', `${w}x${h}x24`, '-nolisten', 'tcp', '-noreset'], {
    detached: true,
    stdio: ['ignore', out, out, 'pipe'],
  });
  fs.closeSync(out);
  liveGroups.add(proc.pid);
  const display = await new Promise((resolve) => {
    let buf = '';
    const t = setTimeout(() => resolve(null), 10000);
    proc.stdio[3].on('data', (d) => {
      buf += d;
      if (buf.includes('\n')) { clearTimeout(t); resolve(buf.trim()); }
    });
    proc.on('exit', () => { clearTimeout(t); resolve(null); });
  });
  if (!display) { await terminateGroup(proc.pid, 500); return null; }
  return { pid: proc.pid, display: ':' + display };
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

// ---------------------------------------------------------------- CDP client

class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (e) => reject(new Error('CDP websocket error ' + (e.message || ''))), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message} ${msg.error.data || ''}`));
        else p.resolve(msg.result);
      } else {
        for (const l of this.listeners) { try { l(msg.method, msg.params); } catch {} }
      }
    });
    this.ws.addEventListener('close', () => {
      for (const p of this.pending.values()) p.reject(new Error('CDP connection closed'));
      this.pending.clear();
    });
  }
  send(method, params = {}, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close() { try { this.ws.close(); } catch {} }
}

// ---------------------------------------------------------------- main API

/**
 * @param {object} o
 * @param {string} o.vaultDir    vault folder (created if missing; owned by caller, never deleted)
 * @param {string} o.pluginId    manifest id of the plugin under test
 * @param {string} o.pluginDir   folder containing main.js, manifest.json, [styles.css]
 * @param {boolean|'phone'|'tablet'} [o.mobile=false]  enable Obsidian's mobile emulation
 *        (true = whatever the window size gives: >=600x600 -> tablet, else phone;
 *         'phone' additionally forces a 390x844 viewport via CDP device metrics)
 * @param {number} [o.width=1200]
 * @param {number} [o.height=850]
 * @param {string} [o.tmpRoot]   where temp profiles go (default $OBSIDIAN_HARNESS_TMP or os.tmpdir())
 * @param {'auto'|'xvfb'|'headless'|'visible'} [o.display='auto']
 * @param {string} [o.obsidianBin] launcher (default `obsidian` on PATH or $OBSIDIAN_BIN)
 * @param {number} [o.timeoutMs=60000] startup timeout
 * @param {boolean} [o.verbose=false] log progress to stderr
 */
export async function launchObsidian({
  vaultDir, pluginId, pluginDir, mobile = false, width = 1200, height = 850,
  tmpRoot = process.env.OBSIDIAN_HARNESS_TMP || path.join(os.tmpdir(), 'obsidian-harness'),
  display = process.env.OBSIDIAN_HARNESS_DISPLAY || 'auto',
  obsidianBin = process.env.OBSIDIAN_BIN || which('obsidian'),
  timeoutMs = 60000,
  verbose = !!process.env.OBSIDIAN_HARNESS_VERBOSE,
} = {}) {
  if (!vaultDir) throw new Error('vaultDir required');
  if (!pluginId || !pluginDir) throw new Error('pluginId and pluginDir required');
  if (!obsidianBin) throw new Error('obsidian launcher not found on PATH (set OBSIDIAN_BIN)');
  installExitHooks();
  const log = (...a) => { if (verbose) console.error('[harness]', ...a); };

  vaultDir = path.resolve(vaultDir);
  pluginDir = path.resolve(pluginDir);
  const realCfg = path.join(os.homedir(), '.config', 'obsidian');

  // --- temp profile
  fs.mkdirSync(tmpRoot, { recursive: true });
  const profile = fs.mkdtempSync(path.join(tmpRoot, 'p-'));
  if (path.resolve(profile).startsWith(realCfg)) throw new Error('refusing: profile inside real obsidian config');
  const userData = path.join(profile, 'ud');
  const home = path.join(profile, 'home');
  const runtimeDir = path.join(profile, 'run');
  for (const d of [userData, home, runtimeDir, path.join(home, '.config'), path.join(home, '.cache'), path.join(home, '.local', 'share')]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  // --- vault + plugin install
  const pluginTarget = path.join(vaultDir, '.obsidian', 'plugins', pluginId);
  fs.mkdirSync(pluginTarget, { recursive: true });
  for (const f of ['main.js', 'manifest.json', 'styles.css']) {
    const src = path.join(pluginDir, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(pluginTarget, f));
    else if (f !== 'styles.css') throw new Error(`plugin file missing: ${src}`);
    else fs.rmSync(path.join(pluginTarget, f), { force: true });
  }
  fs.writeFileSync(path.join(vaultDir, '.obsidian', 'community-plugins.json'), JSON.stringify([pluginId]));

  // --- obsidian.json listing only this vault; vault id chosen by us (= app.appId)
  const vaultId = crypto.randomBytes(8).toString('hex');
  fs.writeFileSync(path.join(userData, 'obsidian.json'), JSON.stringify({
    vaults: { [vaultId]: { path: vaultDir, ts: Date.now(), open: true } },
    updateDisabled: true,
  }));
  // per-vault window state (read by main process: <userData>/<vaultId>.json)
  fs.writeFileSync(path.join(userData, vaultId + '.json'), JSON.stringify({
    x: 0, y: 0, width, height, isMaximized: false, devTools: false, zoom: 0,
  }));

  // --- display
  let xvfb = null;
  let mode = display;
  if (mode === 'auto' || mode === 'xvfb') {
    xvfb = await startXvfb(width + 200, height + 200, path.join(profile, 'xvfb.log'));
    if (xvfb) mode = 'xvfb';
    else if (mode === 'xvfb') throw new Error('Xvfb requested but failed to start');
    else mode = 'headless';
  }
  log('display mode', mode, xvfb?.display || '');

  const env = { ...process.env };
  for (const k of ['WAYLAND_DISPLAY', 'NIXOS_OZONE_WL', 'XDG_SESSION_TYPE', 'ELECTRON_RUN_AS_NODE', 'XAUTHORITY',
    'GNOME_KEYRING_CONTROL', 'SSH_AUTH_SOCK', 'DESKTOP_STARTUP_ID', 'XDG_ACTIVATION_TOKEN']) delete env[k];
  Object.assign(env, {
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_RUNTIME_DIR: runtimeDir,
    DBUS_SESSION_BUS_ADDRESS: 'disabled:',
  });
  if (mode === 'xvfb') env.DISPLAY = xvfb.display;
  else if (mode === 'headless') delete env.DISPLAY;

  const port = await freePort();
  const args = [
    `--user-data-dir=${userData}`,
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    '--password-store=basic',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--force-device-scale-factor=1', // Xvfb otherwise yields odd DPRs (1.046875)
  ];
  if (mode === 'xvfb') args.push('--ozone-platform=x11');
  if (mode === 'headless') args.push('--ozone-platform=headless');

  const outFd = fs.openSync(path.join(profile, 'obsidian.stdout.log'), 'a');
  const proc = spawn(obsidianBin, args, { detached: true, env, cwd: home, stdio: ['ignore', outFd, outFd] });
  fs.closeSync(outFd);
  liveGroups.add(proc.pid);
  let exited = null;
  proc.on('exit', (code, sig) => { exited = { code, sig }; });
  log('spawned', obsidianBin, 'pid', proc.pid, 'port', port);

  const errors = [];
  let cdp = null;
  let closed = false;

  const close = async () => {
    if (closed) return;
    closed = true;
    try { cdp?.close(); } catch {}
    await terminateGroup(proc.pid);
    if (xvfb) await terminateGroup(xvfb.pid, 1000);
    if (!process.env.OBSIDIAN_HARNESS_KEEP_PROFILE) fs.rmSync(profile, { recursive: true, force: true });
  };

  try {
    const deadline = Date.now() + timeoutMs;
    const remaining = () => Math.max(0, deadline - Date.now());

    // --- find the vault window page target
    let target = null;
    while (!target) {
      if (exited) throw new Error(`Obsidian exited early (${JSON.stringify(exited)}); see ${profile}/obsidian.stdout.log`);
      if (Date.now() > deadline) throw new Error('timed out waiting for vault window target');
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find((t) => t.type === 'page' && /^app:\/\/obsidian\.md\/index\.html/.test(t.url) && t.webSocketDebuggerUrl);
      } catch {}
      if (!target) await sleep(200);
    }
    log('target', target.url);

    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.connect();
    cdp.on((method, p) => {
      if (method === 'Runtime.exceptionThrown') {
        const d = p.exceptionDetails;
        errors.push({ type: 'exception', text: d.exception?.description || d.text, url: d.url, line: d.lineNumber });
      } else if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) {
        errors.push({ type: 'console.' + p.type, text: p.args.map((a) => a.value ?? a.description ?? a.type).join(' ') });
      } else if (method === 'Log.entryAdded' && p.entry.level === 'error') {
        errors.push({ type: 'log.' + p.entry.source, text: p.entry.text, url: p.entry.url });
      }
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Log.enable');

    const js = async (expr) => {
      const expression = typeof expr === 'function' ? `(${expr})()` : String(expr);
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('page exception: ' + (d.exception?.description || d.text));
      }
      return r.result.value;
    };

    // evaluate an expression; non-serialisable objects (e.g. app.workspace) become `true`
    const wrapForValue = (expr) => `(async () => { const v = await (${expr}); if (v && typeof v === 'object') { try { return JSON.parse(JSON.stringify(v)); } catch { return true; } } return v; })()`;

    // fn: page expression string (polled until truthy; its value is returned) or a Node
    // (async) function. Errors thrown by fn are retried, unless they have `.fatal = true`.
    const waitFor = async (fn, label = String(fn), ms = 15000) => {
      const end = Date.now() + ms;
      let lastErr = null;
      for (;;) {
        try {
          const v = typeof fn === 'function' ? await fn() : await js(wrapForValue(fn));
          if (v) return v;
        } catch (e) { if (e.fatal) throw e; lastErr = e; }
        if (exited) throw new Error(`Obsidian exited while waiting for ${label}`);
        if (Date.now() > end) throw new Error(`timed out after ${ms}ms waiting for ${label}` + (lastErr ? ` (last error: ${lastErr.message})` : ''));
        await sleep(100);
      }
    };

    const screenshot = async (file) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };

    const reloadAndWait = async () => {
      const loaded = new Promise((resolve) => {
        const off = cdp.on((m) => { if (m === 'Page.loadEventFired') { off(); resolve(); } });
      });
      await cdp.send('Page.reload', { ignoreCache: false });
      await Promise.race([loaded, sleep(remaining())]);
    };

    // --- wait for the app object, then trust plugins (fresh profile = restricted mode)
    await waitFor(`typeof app !== 'undefined' && app.appId && app.plugins && app.workspace`, 'app object', remaining());
    const appId = await js('app.appId');
    if (appId !== vaultId) log(`warning: appId ${appId} != vaultId ${vaultId}`);

    // Window size: the per-vault <id>.json bounds usually apply already; enforce via CDP
    // (needed e.g. for --ozone-platform=headless, whose virtual screen is tiny).
    try {
      const { windowId } = await cdp.send('Browser.getWindowForTarget');
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: 0, top: 0, width, height, windowState: 'normal' } });
    } catch (e) { log('setWindowBounds failed', e.message); }
    if (!mobile || mobile === true || mobile === 'tablet') {
      const iw = await js('innerWidth');
      if (Math.abs(iw - width) > 20) {
        log(`viewport ${iw}px != ${width}px, using device metrics override`);
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      }
    }
    if (mobile === 'phone') {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    }

    // Restricted mode lives in localStorage['enable-plugin-<appId>'] ('true' = plugins allowed).
    // On a fresh profile it is unset, so Obsidian opens the "Do you trust the author of this
    // vault?" modal and does NOT load plugins. Setting the key and reloading the window gives a
    // normal startup with plugins loaded before layoutReady (exactly what a user sees after
    // trusting). Mobile emulation is the same mechanism (app.emulateMobile(true) ===
    // localStorage.EmulateMobile = 1 + reload), so both go into one reload.
    const needReload = await js(`(() => {
      let reload = false;
      const k = 'enable-plugin-' + app.appId;
      if (localStorage.getItem(k) !== 'true') { localStorage.setItem(k, 'true'); reload = true; }
      if (${!!mobile} && !localStorage.getItem('EmulateMobile')) { localStorage.setItem('EmulateMobile', '1'); reload = true; }
      return reload;
    })()`);
    if (needReload) {
      log('reloading after enabling plugins' + (mobile ? ' + mobile emulation' : ''));
      errors.length = 0; // errors from the restricted-mode boot are irrelevant
      await reloadAndWait();
    }

    await waitFor(`typeof app !== 'undefined' && app.workspace && app.workspace.layoutReady`, 'workspace.layoutReady', remaining());
    const pid = JSON.stringify(pluginId);
    if (!(await js(`!!app.plugins.manifests[${pid}]`))) {
      throw new Error(`Obsidian found no manifest for plugin id ${pluginId} (manifest.json "id" must equal pluginId)`);
    }
    // Obsidian keeps a half-loaded instance in app.plugins.plugins when onload() throws and only
    // logs "Plugin failure: <id>", so watch the console for that and fail fast.
    await waitFor(async () => {
      const fail = errors.find((x) => x.text?.startsWith('Plugin failure: ' + pluginId));
      if (fail) throw Object.assign(new Error(`plugin ${pluginId} failed to load: ${fail.text}`), { fatal: true });
      return js(`!!(app.plugins.plugins[${pid}]?._loaded && app.plugins.enabledPlugins.has(${pid}) && app.plugins.loadingPluginId !== ${pid})`);
    }, `plugin ${pluginId} loaded`, remaining());
    // Close any leftover modal (e.g. trust dialog if something went wrong, onboarding)
    await js(`document.querySelectorAll('.modal-container .modal-close-button').forEach(b => b.click())`);
    if (mobile) await waitFor(`app.isMobile && document.body.classList.contains('is-mobile')`, 'mobile layout', remaining());
    log('ready');

    return {
      js, cdp: (method, params) => cdp.send(method, params), screenshot, waitFor, errors, close,
      reload: async () => { await reloadAndWait(); await waitFor('app.workspace.layoutReady', 'layoutReady after reload', timeoutMs); },
      pid: proc.pid, profileDir: profile, userDataDir: userData, vaultId, displayMode: mode,
    };
  } catch (e) {
    const logTail = (() => { try { return fs.readFileSync(path.join(profile, 'obsidian.stdout.log'), 'utf8').split('\n').slice(-20).join('\n'); } catch { return ''; } })();
    await close();
    e.message += logTail ? `\n--- obsidian log tail ---\n${logTail}` : '';
    if (errors.length) e.message += `\n--- page errors ---\n${errors.map((x) => x.text).join('\n')}`;
    throw e;
  }
}

/** List PIDs of any obsidian/electron-obsidian processes (for leak checks). */
export function obsidianProcesses() {
  try {
    const out = execFileSync('ps', ['-eo', 'pid=,pgid=,args='], { encoding: 'utf8' });
    return out.split('\n').filter((l) => /obsidian/i.test(l) && /electron|app\.asar|\/bin\/obsidian/.test(l));
  } catch { return []; }
}
