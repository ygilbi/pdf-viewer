// Update feed for the desktop app (GET /api/desktop/update): the published desktop-v* GitHub releases
// that carry an installer for the asking platform, newest first, with the SHA-256 GitHub records for
// every release asset (`digest`). The app downloads the file itself from GitHub's public release URL and
// refuses it unless the bytes match this hash. Pure helpers here; the route does the fetching.

import { TAG_PREFIX } from './github.js';

export type DesktopPlatform = 'win32' | 'darwin';
export type DesktopArch = 'x64' | 'arm64';

export interface GhFeedAsset {
  name: string;
  size: number;
  digest?: string | null;
  browser_download_url: string;
}
export interface GhFeedRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  created_at: string;
  body?: string | null;
  assets: GhFeedAsset[];
}

export interface FeedRelease {
  version: string;
  /** Hebrew "what's new" text written for this version (may be empty). */
  notes: string;
  publishedAt: string | null;
  asset: { name: string; url: string; size: number; sha256: string };
}

/** Only the stable x.y.z versions the app's own version check understands. */
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export const MAX_FEED_RELEASES = 20;
const NOTES_START = '<!-- whats-new -->';
const NOTES_END = '<!-- /whats-new -->';
const MAX_NOTES = 4000;

export function parseVersion(v: string): [number, number, number] | null {
  const m = VERSION_RE.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** The installer asset name for this platform / version (see desktop/package.json artifactName). */
export function assetNameFor(platform: DesktopPlatform, arch: DesktopArch, version: string): string {
  return platform === 'win32' ? `PDF-Viewer-Setup-${version}.exe` : `PDF-Viewer-${version}-mac-${arch}.zip`;
}

/** Asset names a release may use: the current one and the one after the rename to "Advanced PDF". */
export function assetNamesFor(platform: DesktopPlatform, arch: DesktopArch, version: string): string[] {
  const renamed = platform === 'win32' ? `Advanced-PDF-Setup-${version}.exe` : `Advanced-PDF-${version}-mac-${arch}.zip`;
  return [renamed, assetNameFor(platform, arch, version)];
}

/** The text between the whats-new markers of a release body (the release workflow writes it there). */
export function extractNotes(body: string | null | undefined): string {
  const text = String(body ?? '');
  const a = text.indexOf(NOTES_START);
  if (a < 0) return '';
  const b = text.indexOf(NOTES_END, a + NOTES_START.length);
  if (b < 0) return '';
  return text.slice(a + NOTES_START.length, b).replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTES);
}

export function parsePlatform(v: string | null): DesktopPlatform | null {
  return v === 'win32' || v === 'darwin' ? v : null;
}
export function parseArch(v: string | null): DesktopArch | null {
  return v === 'x64' || v === 'arm64' ? v : null;
}

/** Releases with a verified-hash installer for this platform, newest version first. */
export function buildFeed(releases: GhFeedRelease[], repo: string, platform: DesktopPlatform, arch: DesktopArch): FeedRelease[] {
  const urlPrefix = `https://github.com/${repo}/releases/download/`;
  const seen = new Set<string>();
  const out: FeedRelease[] = [];
  for (const r of Array.isArray(releases) ? releases : []) {
    if (!r || r.draft || r.prerelease || typeof r.tag_name !== 'string' || !r.tag_name.startsWith(TAG_PREFIX)) continue;
    const version = r.tag_name.slice(TAG_PREFIX.length);
    if (!parseVersion(version) || seen.has(version)) continue;
    const want = assetNamesFor(platform, arch, version);
    const assets = Array.isArray(r.assets) ? r.assets : [];
    const a = want.map((n) => assets.find((x) => x && x.name === n)).find(Boolean);
    if (!a) continue;
    const m = /^sha256:([a-f0-9]{64})$/.exec(String(a.digest ?? ''));
    if (!m) continue; // no hash, no update: the app would refuse the file anyway
    if (typeof a.browser_download_url !== 'string' || !a.browser_download_url.startsWith(urlPrefix)) continue;
    if (!Number.isFinite(a.size) || a.size <= 0) continue;
    seen.add(version);
    out.push({
      version,
      notes: extractNotes(r.body),
      publishedAt: r.published_at ?? null,
      asset: { name: a.name, url: a.browser_download_url, size: a.size, sha256: m[1] },
    });
  }
  out.sort((x, y) => compareVersions(y.version, x.version));
  return out.slice(0, MAX_FEED_RELEASES);
}
