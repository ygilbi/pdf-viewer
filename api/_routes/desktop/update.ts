// GET /api/desktop/update?platform=win32|darwin&arch=x64|arm64 — the desktop app's update feed.
// Public (the releases are public on GitHub; nothing secret is returned). Answers the published
// desktop-v* releases that have an installer for that platform, newest first:
//   { releases: [{ version, notes, publishedAt, asset: { name, url, size, sha256 } }] }
// The app asks before every install, downloads from `url` (GitHub) and checks the SHA-256.
// Vercel's CDN keeps an answer for 5 minutes so app launches do not spend the GitHub API quota.
import { buildFeed, parseArch, parsePlatform, type GhFeedRelease } from '../../_lib/desktopReleases.js';
import { clientIp, createRateLimiter, jsonResponse } from '../../_lib/http.js';

const limiter = createRateLimiter(60, 60 * 1000);
const TIMEOUT_MS = 8000;
const CDN_CACHE = { 'Vercel-CDN-Cache-Control': 'max-age=300, stale-while-revalidate=600' };

export async function GET(req: Request): Promise<Response> {
  if (!limiter.hit(clientIp(req))) {
    return jsonResponse({ ok: false, code: 'rate_limited' }, 429, { 'Retry-After': '60' });
  }
  const url = new URL(req.url);
  const platform = parsePlatform(url.searchParams.get('platform'));
  const arch = parseArch(url.searchParams.get('arch')) ?? 'x64';
  if (!platform) return jsonResponse({ ok: false, code: 'bad_platform' }, 400);

  const repo = (process.env.GITHUB_REPO ?? '').trim() || 'ygilbi/pdf-viewer';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return jsonResponse({ ok: false, code: 'bad_repo' }, 500);
  const token = (process.env.GITHUB_TOKEN ?? '').trim();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'advanced-pdf-desktop-update-feed',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let releases: GhFeedRelease[];
  try {
    const list = (h: Record<string, string>) =>
      fetch(`https://api.github.com/repos/${repo}/releases?per_page=50`, { headers: h, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let res = await list(headers);
    // The releases are public: a rejected token (expired / revoked) must not stop updates.
    if ((res.status === 401 || res.status === 403) && headers.Authorization) {
      await res.body?.cancel().catch(() => {});
      console.error(`[desktop-update] GitHub rejected the token (HTTP ${res.status}); retrying without it`);
      const anon = { ...headers };
      delete anon.Authorization;
      res = await list(anon);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      console.error(`[desktop-update] GitHub list releases: HTTP ${res.status}`);
      return jsonResponse({ ok: false, code: 'github_error', status: res.status }, 502);
    }
    releases = (await res.json()) as GhFeedRelease[];
  } catch (err) {
    console.error('[desktop-update] GitHub unreachable:', (err as Error)?.name);
    return jsonResponse({ ok: false, code: 'github_unreachable' }, 502);
  }
  return jsonResponse({ ok: true, platform, arch, releases: buildFeed(releases, repo, platform, arch) }, 200, CDN_CACHE);
}
