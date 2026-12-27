// POST /api/auth/google/drive-token → { ok: true, token, expiresIn }, once: the drive.file access token of the
// files just picked on Google's page. The callback left it in a short-lived HttpOnly cookie (never in a URL);
// this hands it to the page, which downloads the files directly from Google, and deletes the cookie.
import { authError, currentUser } from '../../../_lib/auth.js';
import { DRIVE_TOKEN_COOKIE, clearDriveTokenCookie } from '../../../_lib/google.js';
import { configOrError, jsonError, jsonWithCookies } from '../../../_lib/http.js';
import { readCookie } from '../../../_lib/session.js';
import { getStore } from '../../../_lib/store.js';
import { nowSeconds } from '../../../_lib/token.js';

export async function POST(req: Request): Promise<Response> {
  const { config, error } = configOrError(['kv'], 'json');
  if (error) return error;
  try {
    if (!(await currentUser(req, config, getStore(config.kv)))) return authError('unauthenticated');
  } catch (err) {
    console.error('[access] drive token store error:', err);
    return authError('store_failed');
  }
  const raw = readCookie(req.headers.get('cookie'), DRIVE_TOKEN_COOKIE) ?? '';
  const m = /^(\d+)\.(.+)$/.exec(raw);
  const expiresIn = m ? Number(m[1]) - nowSeconds() : 0;
  if (!m || expiresIn <= 0) return jsonError('no_drive_token', 'יש לבחור שוב את הקובץ מ-Google Drive.', 404);
  return jsonWithCookies({ ok: true, token: m[2], expiresIn }, [clearDriveTokenCookie(req)]);
}
