import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as feed } from '../_routes/desktop/update.js';
import { buildFeed, compareVersions, extractNotes, type GhFeedRelease } from '../_lib/desktopReleases.js';
import { get } from './helpers.js';

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const REPO = 'ygilbi/pdf-viewer';
const H = (c: string) => `sha256:${c.repeat(64)}`;
const dl = (tag: string, name: string) => `https://github.com/${REPO}/releases/download/${tag}/${name}`;

function rel(version: string, extra: Partial<GhFeedRelease> = {}, assets?: GhFeedRelease['assets']): GhFeedRelease {
  const tag = `desktop-v${version}`;
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: '2026-12-01T00:00:00Z',
    created_at: '2026-12-01T00:00:00Z',
    body: `## Advanced PDF\n<!-- whats-new -->\n- תיקון ${version}\n<!-- /whats-new -->\n### התקנה`,
    assets: assets ?? [
      { name: `PDF-Viewer-Setup-${version}.exe`, size: 1000, digest: H('a'), browser_download_url: dl(tag, `PDF-Viewer-Setup-${version}.exe`) },
      { name: `PDF-Viewer-${version}-mac-arm64.zip`, size: 2000, digest: H('b'), browser_download_url: dl(tag, `PDF-Viewer-${version}-mac-arm64.zip`) },
    ],
    ...extra,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('desktop update feed (pure)', () => {
  it('lists releases with a hashed installer for the platform, newest version first', () => {
    const out = buildFeed([rel('0.3.0'), rel('0.10.0'), rel('0.4.0')], REPO, 'win32', 'x64');
    expect(out.map((r) => r.version)).toEqual(['0.10.0', '0.4.0', '0.3.0']);
    expect(out[0]).toEqual({
      version: '0.10.0',
      notes: '- תיקון 0.10.0',
      publishedAt: '2026-12-01T00:00:00Z',
      asset: { name: 'PDF-Viewer-Setup-0.10.0.exe', url: dl('desktop-v0.10.0', 'PDF-Viewer-Setup-0.10.0.exe'), size: 1000, sha256: 'a'.repeat(64) },
    });
  });

  it('finds installers under the new "Advanced PDF" name next to the old ones', () => {
    const tag = 'desktop-v0.5.0';
    const renamed = rel('0.5.0', {}, [
      { name: 'Advanced-PDF-Setup-0.5.0.exe', size: 1200, digest: H('c'), browser_download_url: dl(tag, 'Advanced-PDF-Setup-0.5.0.exe') },
    ]);
    const out = buildFeed([rel('0.4.3'), renamed], REPO, 'win32', 'x64');
    expect(out.map((r) => [r.version, r.asset.name])).toEqual([
      ['0.5.0', 'Advanced-PDF-Setup-0.5.0.exe'],
      ['0.4.3', 'PDF-Viewer-Setup-0.4.3.exe'],
    ]);
  });

  it('picks the mac zip of the asked architecture only', () => {
    expect(buildFeed([rel('0.4.0')], REPO, 'darwin', 'arm64').map((r) => r.asset.name)).toEqual(['PDF-Viewer-0.4.0-mac-arm64.zip']);
    expect(buildFeed([rel('0.4.0')], REPO, 'darwin', 'x64')).toEqual([]);
  });

  it('skips drafts, pre-releases, other tags, odd versions, missing hashes and foreign URLs', () => {
    const tag = 'desktop-v0.5.0';
    const out = buildFeed(
      [
        rel('0.6.0', { draft: true }),
        rel('0.7.0', { prerelease: true }),
        rel('0.8.0', { tag_name: 'web-v0.8.0' }),
        rel('0.9.0-beta', {}),
        rel('0.5.0', {}, [{ name: 'PDF-Viewer-Setup-0.5.0.exe', size: 10, digest: null, browser_download_url: dl(tag, 'PDF-Viewer-Setup-0.5.0.exe') }]),
        rel('0.4.0', {}, [{ name: 'PDF-Viewer-Setup-0.4.0.exe', size: 10, digest: H('c'), browser_download_url: 'https://evil.example/PDF-Viewer-Setup-0.4.0.exe' }]),
        rel('0.3.0'),
      ],
      REPO,
      'win32',
      'x64',
    );
    expect(out.map((r) => r.version)).toEqual(['0.3.0']);
  });

  it('reads the notes only between the markers', () => {
    expect(extractNotes('a <!-- whats-new -->\r\n- אחת\r\n- שתיים\r\n<!-- /whats-new --> b')).toBe('- אחת\n- שתיים');
    expect(extractNotes('no markers')).toBe('');
    expect(extractNotes(null)).toBe('');
  });

  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.3.0', '0.4.0')).toBe(-1);
  });
});

describe('GET /api/desktop/update', () => {
  it('answers the feed for the platform and lets the CDN keep it for 5 minutes', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([rel('0.4.0'), rel('0.3.0')]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await feed(get('/api/desktop/update?platform=win32&arch=x64'));
    expect(res.status).toBe(200);
    expect(res.headers.get('vercel-cdn-cache-control')).toContain('max-age=300');
    const body = (await res.json()) as J;
    expect(body.ok).toBe(true);
    expect(body.releases.map((r: J) => r.version)).toEqual(['0.4.0', '0.3.0']);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(`https://api.github.com/repos/${REPO}/releases?per_page=50`);
  });

  it('rejects an unknown platform', async () => {
    const res = await feed(get('/api/desktop/update?platform=linux'));
    expect(res.status).toBe(400);
  });

  it('reports GitHub failures as 502 without caching', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 403 })));
    const res = await feed(get('/api/desktop/update?platform=darwin&arch=arm64'));
    expect(res.status).toBe(502);
    expect(res.headers.get('vercel-cdn-cache-control')).toBeNull();
  });

  it('retries without a token GitHub rejects (public releases), and reports the status when it still fails', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'expired-token');
    const fetchMock = vi.fn(async (_u: unknown, init?: { headers?: Record<string, string> }) =>
      init?.headers?.Authorization ? new Response('bad credentials', { status: 401 }) : new Response(JSON.stringify([rel('0.5.2')]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await feed(get('/api/desktop/update?platform=win32&arch=x64'));
    expect(res.status).toBe(200);
    expect(((await res.json()) as J).releases.map((r: J) => r.version)).toEqual(['0.5.2']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('limit', { status: 403 })));
    const bad = await feed(get('/api/desktop/update?platform=win32&arch=x64'));
    expect(bad.status).toBe(502);
    expect(((await bad.json()) as J).status).toBe(403);
    vi.unstubAllEnvs();
  });
});
