// GET /api/auth/google/drive-start → 302 to Google's full-page Drive picker (OAuth code flow + trigger_onepick).
// For Safari / iPhone, where the embedded Picker (an iframe) has no access to Google's cookies.
// https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker
// Google returns to the sign-in callback (the already registered redirect URI); the signed state says 'drive'.
// Signed-in users only.
import { currentUser, randomId } from '../../../_lib/auth.js';
import { googleFromEnv } from '../../../_lib/config.js';
import {
  GSTATE_COOKIE,
  GSTATE_COOKIE_PATH,
  GSTATE_TTL_SECONDS,
  driveErrorRedirect,
  drivePickerUrl,
  redirect,
  signState,
} from '../../../_lib/google.js';
import { appBaseUrl, clientIp, configOrError, cookieSecure, createRateLimiter, serializeCookie } from '../../../_lib/http.js';
import { getStore } from '../../../_lib/store.js';
import { nowSeconds } from '../../../_lib/token.js';

export const driveStartLimiter = createRateLimiter(30, 10 * 60 * 1000);

export async function GET(req: Request): Promise<Response> {
  if (!driveStartLimiter.hit(clientIp(req)) || !googleFromEnv()) return driveErrorRedirect(req);
  const { config, error } = configOrError(['kv'], 'html');
  if (error) return error;
  let email: string;
  try {
    const user = await currentUser(req, config, getStore(config.kv));
    if (!user) return redirect('/login');
    email = user.email;
  } catch (err) {
    console.error('[access] drive start store error:', err);
    return driveErrorRedirect(req);
  }
  const nonce = randomId(24);
  const state = signState(nonce, '/', config.signingSecret, nowSeconds(), true);
  const cookie = serializeCookie(GSTATE_COOKIE, nonce, { maxAge: GSTATE_TTL_SECONDS, path: GSTATE_COOKIE_PATH, secure: cookieSecure(req) });
  return redirect(drivePickerUrl(config.google!, appBaseUrl(req, config), state, email), [cookie]);
}
