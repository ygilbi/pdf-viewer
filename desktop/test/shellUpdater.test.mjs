// Unit tests for desktop/shellUpdater.cjs (runs under the root vitest; plain Node, no Electron).
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createShellUpdater, sanitizeFeed, pickReleases, windowsInstallCommand, startDetached, macInstallScript } = require('../shellUpdater.cjs');

const REPO = 'ygilbi/pdf-viewer';
const FEED = 'https://site.test/api/desktop/update';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const url = (v, name) => `https://github.com/${REPO}/releases/download/desktop-v${v}/${name}`;

function release(version, bytes, notes = `- ${version}`) {
  const name = `PDF-Viewer-Setup-${version}.exe`;
  return { version, notes, publishedAt: '2026-12-01T00:00:00Z', asset: { name, url: url(version, name), size: bytes.length, sha256: sha(bytes) } };
}

/** Fake network: the feed + installer bodies (streamed in 3 chunks). */
function fakeNet(files) {
  const net = { releases: [], requests: [], corrupt: false, failFeed: false };
  net.fetch = async (u) => {
    net.requests.push(u);
    if (u.startsWith(FEED)) {
      if (net.failFeed) return new Response('x', { status: 502 });
      return new Response(JSON.stringify({ ok: true, releases: net.releases }), { status: 200 });
    }
    const body = files[u];
    if (!body) return new Response('nf', { status: 404 });
    const b = net.corrupt ? Buffer.concat([body.subarray(0, -1), Buffer.from('!')]) : body;
    const third = Math.ceil(b.length / 3);
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < b.length; i += third) c.enqueue(new Uint8Array(b.subarray(i, i + third)));
        c.close();
      },
    });
    return new Response(stream, { status: 200 });
  };
  return net;
}

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-upd-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const B3 = Buffer.from('installer 0.3.0');
const B4 = Buffer.from('installer 0.4.0 ...');
const B5 = Buffer.from('installer 0.5.0 ......');

function make(net, current = '0.4.0', platform = 'win32') {
  return createShellUpdater({ userDataDir: tmp, currentVersion: current, platform, arch: 'x64', feedUrl: FEED, repo: REPO, fetch: net.fetch });
}

describe('shellUpdater: feed', () => {
  it('keeps only entries for our repository with a sane size and hash, newest first', () => {
    const good = release('0.4.0', B4);
    const out = sanitizeFeed(
      {
        releases: [
          release('0.3.0', B3),
          good,
          { ...good, version: '0.9.0', asset: { ...good.asset, url: 'https://evil.test/PDF-Viewer-Setup-0.4.0.exe' } },
          { ...good, version: '0.8.0', asset: { ...good.asset, sha256: 'nothex' } },
          { ...good, version: '0.7.0', asset: { ...good.asset, name: '../x.exe' } },
          { ...good, version: '0.6.0-beta' },
        ],
      },
      REPO,
    );
    expect(out.map((r) => r.version)).toEqual(['0.4.0', '0.3.0']);
    expect(sanitizeFeed({ nope: 1 }, REPO)).toBeNull();
  });

  it('picks the newer release to offer and the older one to roll back to', () => {
    const list = [release('0.5.0', B5), release('0.4.0', B4), release('0.3.0', B3)];
    expect(pickReleases(list, '0.4.0')).toMatchObject({ latest: { version: '0.5.0' }, previous: { version: '0.3.0' } });
    expect(pickReleases(list, '0.5.0')).toMatchObject({ latest: null, previous: { version: '0.4.0' } });
  });

  it('check() reports available / up-to-date / error and never throws', async () => {
    const net = fakeNet({});
    net.releases = [release('0.5.0', B5), release('0.3.0', B3)];
    const u = make(net);
    const r = await u.check();
    expect(r.status).toBe('available');
    expect(r.state.latest.version).toBe('0.5.0');
    expect(r.state.previous.version).toBe('0.3.0');
    expect(net.requests[0]).toBe(`${FEED}?platform=win32&arch=x64`);

    net.releases = [release('0.4.0', B4)];
    expect((await u.check()).status).toBe('up-to-date');

    net.failFeed = true;
    const e = await u.check();
    expect(e.status).toBe('error');
    expect(e.state.error).toContain('502');
  });

  it('is a no-op on platforms without an installer', async () => {
    const net = fakeNet({});
    expect((await make(net, '0.4.0', 'linux').check()).status).toBe('unsupported');
    expect(net.requests).toEqual([]);
  });
});

describe('shellUpdater: download', () => {
  it('downloads, verifies the SHA-256 and reuses a verified file', async () => {
    const r5 = release('0.5.0', B5);
    const net = fakeNet({ [r5.asset.url]: B5 });
    net.releases = [r5];
    const u = make(net);
    await u.check();
    const states = [];
    u.subscribe((s) => states.push(s.download));
    const d = await u.download('0.5.0');
    expect(d.status).toBe('ready');
    expect(fs.readFileSync(d.file)).toEqual(B5);
    expect(states.some((s) => s && s.version === '0.5.0')).toBe(true);
    expect(u.state().download).toBeNull();

    const n = net.requests.length;
    expect((await u.download('0.5.0')).status).toBe('ready');
    expect(net.requests.length).toBe(n); // reused, not downloaded again
  });

  it('refuses a file whose hash does not match and leaves nothing behind', async () => {
    const r5 = release('0.5.0', B5);
    const net = fakeNet({ [r5.asset.url]: B5 });
    net.releases = [r5];
    net.corrupt = true;
    const u = make(net);
    await u.check();
    const d = await u.download('0.5.0');
    expect(d.status).toBe('error');
    expect(d.error).toContain('SHA-256');
    expect(fs.readdirSync(u.dir)).toEqual([]);
  });

  it('downloads the rollback version too, and keeps at most two installers', async () => {
    const r3 = release('0.3.0', B3);
    const r5 = release('0.5.0', B5);
    const r6 = release('0.6.0', Buffer.from('installer 0.6.0 ........'));
    const net = fakeNet({ [r3.asset.url]: B3, [r5.asset.url]: B5, [r6.asset.url]: Buffer.from('installer 0.6.0 ........') });
    net.releases = [r6, r5, r3];
    const u = make(net);
    await u.check();
    expect((await u.download('0.3.0')).status).toBe('ready');
    await new Promise((r) => setTimeout(r, 15));
    expect((await u.download('0.5.0')).status).toBe('ready');
    await new Promise((r) => setTimeout(r, 15));
    expect((await u.download('0.6.0')).status).toBe('ready');
    expect(fs.readdirSync(u.dir).sort()).toEqual(['PDF-Viewer-Setup-0.5.0.exe', 'PDF-Viewer-Setup-0.6.0.exe']);
  });

  it('answers busy for a second download at the same time and errors for an unknown version', async () => {
    const r5 = release('0.5.0', B5);
    const net = fakeNet({ [r5.asset.url]: B5 });
    net.releases = [r5];
    const u = make(net);
    await u.check();
    const a = u.download('0.5.0');
    expect((await u.download('0.5.0')).status).toBe('busy');
    expect((await a).status).toBe('ready');
    expect((await u.download('9.9.9')).status).toBe('error');
  });
});

describe('shellUpdater: install commands', () => {
  it('Windows runs the installer silently as an update and restarts the app', () => {
    expect(windowsInstallCommand('C:\\u\\PDF-Viewer-Setup-0.5.0.exe')).toEqual({
      command: 'C:\\u\\PDF-Viewer-Setup-0.5.0.exe',
      args: ['/S', '--updated', '--force-run'],
    });
  });

  it('macOS script waits for the app, swaps the bundle (restoring it on failure) and quotes paths', () => {
    const s = macInstallScript({ pid: 4242, appPath: "/Applications/Advanced PDF.app", newApp: "/tmp/x/Advanced PDF.app", workDir: "/tmp/x" });
    expect(s).toContain('PID=4242');
    expect(s).toContain("mv '/Applications/Advanced PDF.app' '/Applications/Advanced PDF.app.old-");
    expect(s).toContain("mv '/tmp/x/Advanced PDF.app' '/Applications/Advanced PDF.app'");
    expect(s).toContain("open '/Applications/Advanced PDF.app'");
    expect(macInstallScript({ pid: 1, appPath: "/A/it's.app", newApp: '/n', workDir: '/w' })).toContain("'/A/it'\\''s.app'");
  });
});

describe('startDetached', () => {
  const fake = () => Object.assign(new EventEmitter(), { unref: () => {} });

  it('resolves only once the installer really started', async () => {
    const child = fake();
    let done = false;
    const p = startDetached(() => child, 'setup.exe', ['/S']).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    child.emit('spawn');
    await p;
    expect(done).toBe(true);
  });

  it('a blocked installer is a rejection, not an uncaught error event', async () => {
    const child = fake();
    const p = startDetached(() => child, 'setup.exe', []);
    child.emit('error', new Error('spawn EACCES'));
    await expect(p).rejects.toThrow('EACCES');
    expect(() => child.emit('error', new Error('late'))).not.toThrow();
  });

  it('a synchronous spawn failure is a rejection too', async () => {
    const boom = () => {
      throw new Error('spawn UNKNOWN');
    };
    await expect(startDetached(boom, 'setup.exe', [])).rejects.toThrow('UNKNOWN');
  });
});
