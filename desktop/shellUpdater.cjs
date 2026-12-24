/**
 * Program updates for the desktop app itself (required by main.cjs; plain Node, no Electron APIs,
 * so it is unit-tested with node: desktop/test/shellUpdater.test.mjs).
 *
 * updater.cjs keeps the web content fresh; THIS module replaces the installed program
 * (main.cjs, preload.cjs, Electron) with a newer — or, for "חזור לגרסה הקודמת", an older — release.
 *
 * Feed: GET <site>/api/desktop/update?platform=&arch=  (api/_routes/desktop/update.ts)
 *   { releases: [{ version, notes, publishedAt, asset: { name, url, size, sha256 } }] }, newest first.
 * Rules (owner's answers, 2026-12-06):
 *   - checked on every launch (and from the update manager), never installed without asking;
 *   - the file comes from the repository's public GitHub release URL only, and is used only when
 *     its size and SHA-256 match the feed;
 *   - installers are kept under userData/shell-updates/ (at most two), so a retry does not download again.
 * Install commands: Windows = the NSIS installer silently, as an update, relaunching the app
 * (`/S --updated --force-run`); macOS = a small sh script that waits for the app to quit, swaps the
 * .app bundle for the unzipped new one and opens it. Every failure is a result, never a throw.
 */
'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

const DIR = 'shell-updates';
const FETCH_TIMEOUT_MS = 20 * 1000;
/** Idle time allowed between two chunks of the download. */
const STALL_TIMEOUT_MS = 60 * 1000;
const MAX_ASSET_BYTES = 1024 * 1024 * 1024;
const KEEP_FILES = 2;

// ---------------------------------------------------------------- pure helpers

function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v == null ? '' : v).trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** Feed entries that are safe to offer: right shape, our repository's release URL, sane size and hash. */
function sanitizeFeed(json, repo) {
  const prefix = `https://github.com/${repo}/releases/download/`;
  const list = json && Array.isArray(json.releases) ? json.releases : null;
  if (!list) return null;
  const out = [];
  for (const r of list) {
    if (!r || !parseVersion(r.version) || !r.asset) continue;
    const a = r.asset;
    if (typeof a.name !== 'string' || !/^[\w.-]+\.(exe|zip)$/.test(a.name)) continue;
    if (typeof a.url !== 'string' || !a.url.startsWith(prefix) || !a.url.endsWith(`/${a.name}`)) continue;
    if (!Number.isSafeInteger(a.size) || a.size <= 0 || a.size > MAX_ASSET_BYTES) continue;
    if (typeof a.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(a.sha256)) continue;
    out.push({
      version: r.version,
      notes: typeof r.notes === 'string' ? r.notes.slice(0, 4000) : '',
      publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : null,
      asset: { name: a.name, url: a.url, size: a.size, sha256: a.sha256 },
    });
  }
  out.sort((x, y) => compareVersions(y.version, x.version));
  return out;
}

/** Newest release above `current`, and the newest one below it (the rollback target). */
function pickReleases(releases, current) {
  let latest = null;
  let previous = null;
  for (const r of releases) {
    const c = compareVersions(r.version, current);
    if (c > 0 && (!latest || compareVersions(r.version, latest.version) > 0)) latest = r;
    if (c < 0 && (!previous || compareVersions(r.version, previous.version) > 0)) previous = r;
  }
  return { latest, previous };
}

/** Windows: run the NSIS installer silently as an update and start the app again afterwards. */
function windowsInstallCommand(installer) {
  return { command: installer, args: ['/S', '--updated', '--force-run'] };
}

/**
 * Starts the installer as its own process. Resolves once Windows really started it; rejects when it
 * was refused (antivirus / Smart App Control / missing file). Node reports most of those as an
 * 'error' EVENT: without a listener it is an uncaught exception, i.e. the app crashes.
 */
function startDetached(spawn, command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', reject); // stays attached: a late error must not crash the app either
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/** sh single-quoting. */
function q(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/**
 * macOS: wait for the running app (pid) to exit, swap the bundle, open the new one. On a failed
 * swap the old bundle is put back and opened. `newApp` is the unzipped "Advanced PDF.app".
 */
function macInstallScript({ pid, appPath, newApp, workDir }) {
  const old = `${appPath}.old-${process.pid}`;
  return [
    '#!/bin/sh',
    `PID=${Number(pid) | 0}`,
    'i=0',
    'while kill -0 "$PID" 2>/dev/null && [ $i -lt 120 ]; do sleep 0.5; i=$((i+1)); done',
    `rm -rf ${q(old)}`,
    `if mv ${q(appPath)} ${q(old)}; then`,
    `  if mv ${q(newApp)} ${q(appPath)}; then`,
    `    rm -rf ${q(old)}`,
    '  else',
    `    mv ${q(old)} ${q(appPath)}`,
    '  fi',
    'fi',
    `xattr -dr com.apple.quarantine ${q(appPath)} 2>/dev/null`,
    `open ${q(appPath)}`,
    `rm -rf ${q(workDir)}`,
    '',
  ].join('\n');
}

// ---------------------------------------------------------------- updater

/**
 * @param {{
 *   userDataDir: string, currentVersion: string, platform: string, arch: string,
 *   feedUrl: string, repo: string,
 *   fetch: (url: string, init?: object) => Promise<Response>,
 *   log?: (...a: unknown[]) => void, now?: () => number,
 * }} opts
 */
function createShellUpdater(opts) {
  const log = opts.log || (() => {});
  const now = opts.now || Date.now;
  const dir = path.join(opts.userDataDir, DIR);
  const supported = opts.platform === 'win32' || opts.platform === 'darwin';

  const state = {
    current: opts.currentVersion,
    supported,
    checking: false,
    lastCheck: null,
    error: null,
    latest: null,
    previous: null,
    /** {version, received, total} while a download runs */
    download: null,
  };
  let releases = [];
  let busy = null;
  /** @type {Set<(s: object) => void>} */
  const listeners = new Set();

  const snapshot = () => JSON.parse(JSON.stringify(state));
  const emit = () => {
    const s = snapshot();
    for (const cb of listeners) {
      try {
        cb(s);
      } catch (err) {
        log('[shell-update] listener failed', err);
      }
    }
  };

  async function check() {
    if (!supported) return { status: 'unsupported', state: snapshot() };
    if (state.checking) return { status: 'busy', state: snapshot() };
    state.checking = true;
    state.error = null;
    emit();
    try {
      const url = `${opts.feedUrl}?platform=${encodeURIComponent(opts.platform)}&arch=${encodeURIComponent(opts.arch)}`;
      const res = await opts.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), cache: 'no-store' });
      if (!res.ok) throw new Error(`feed HTTP ${res.status}`);
      const list = sanitizeFeed(await res.json(), opts.repo);
      if (!list) throw new Error('feed is not in the expected format');
      releases = list;
      const { latest, previous } = pickReleases(list, opts.currentVersion);
      state.latest = latest;
      state.previous = previous;
      state.lastCheck = now();
      log('[shell-update] checked', { latest: latest && latest.version, previous: previous && previous.version });
      return { status: latest ? 'available' : 'up-to-date', state: snapshot() };
    } catch (err) {
      state.error = String((err && err.message) || err);
      log('[shell-update] check failed', state.error);
      return { status: 'error', error: state.error, state: snapshot() };
    } finally {
      state.checking = false;
      emit();
    }
  }

  async function sha256File(file) {
    const h = crypto.createHash('sha256');
    await new Promise((resolve, reject) => {
      fs.createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', resolve);
    });
    return h.digest('hex');
  }

  async function cleanup(keepName) {
    let names = [];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return;
    }
    const files = [];
    for (const n of names) {
      const p = path.join(dir, n);
      if (n.endsWith('.part')) {
        await fsp.rm(p, { force: true, recursive: true }).catch(() => {});
        continue;
      }
      try {
        files.push({ n, p, t: (await fsp.stat(p)).mtimeMs });
      } catch {
        /* gone */
      }
    }
    files.sort((a, b) => b.t - a.t);
    const keep = new Set([keepName]);
    for (const f of files) if (keep.size < KEEP_FILES) keep.add(f.n);
    for (const f of files) if (!keep.has(f.n)) await fsp.rm(f.p, { force: true, recursive: true }).catch(() => {});
  }

  async function downloadOnce(rel) {
    const a = rel.asset;
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, a.name);
    // A complete, verified file from an earlier attempt is reused.
    try {
      if ((await fsp.stat(file)).size === a.size && (await sha256File(file)) === a.sha256) {
        log('[shell-update] reusing', file);
        return file;
      }
    } catch {
      /* not there */
    }
    const part = `${file}.part`;
    await fsp.rm(part, { force: true });
    state.download = { version: rel.version, received: 0, total: a.size };
    emit();

    const ctrl = new AbortController();
    let stall = setTimeout(() => ctrl.abort(), STALL_TIMEOUT_MS);
    const res = await opts.fetch(a.url, { signal: ctrl.signal, cache: 'no-store', redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`download HTTP ${res.status}`);
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(part);
    let received = 0;
    let lastEmit = 0;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(stall);
        stall = setTimeout(() => ctrl.abort(), STALL_TIMEOUT_MS);
        received += value.byteLength;
        if (received > a.size) throw new Error('download is larger than expected');
        hash.update(value);
        if (!out.write(value)) await new Promise((r) => out.once('drain', r));
        if (now() - lastEmit > 250) {
          lastEmit = now();
          state.download = { version: rel.version, received, total: a.size };
          emit();
        }
      }
    } finally {
      clearTimeout(stall);
      await new Promise((r) => out.end(r));
    }
    if (received !== a.size) throw new Error(`download incomplete (${received} of ${a.size} bytes)`);
    if (hash.digest('hex') !== a.sha256) throw new Error('the downloaded file does not match its SHA-256');
    await fsp.rename(part, file);
    return file;
  }

  /** Downloads + verifies the installer of `version` (one of the feed's releases). → {status, file?} */
  function download(version) {
    if (busy) return Promise.resolve({ status: 'busy' });
    const rel = releases.find((r) => r.version === version);
    if (!rel) return Promise.resolve({ status: 'error', error: 'unknown version (check again)' });
    busy = (async () => {
      try {
        const file = await downloadOnce(rel);
        await cleanup(path.basename(file));
        return { status: 'ready', file, version: rel.version };
      } catch (err) {
        state.error = String((err && err.message) || err);
        log('[shell-update] download failed', state.error);
        await fsp.rm(path.join(dir, `${rel.asset.name}.part`), { force: true }).catch(() => {});
        return { status: 'error', error: state.error };
      } finally {
        state.download = null;
        busy = null;
        emit();
      }
    })();
    return busy;
  }

  return {
    check,
    download,
    state: snapshot,
    /** Subscribe to state changes. Returns unsubscribe. */
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    get dir() {
      return dir;
    },
  };
}

module.exports = {
  createShellUpdater,
  sanitizeFeed,
  pickReleases,
  compareVersions,
  windowsInstallCommand,
  startDetached,
  macInstallScript,
};
