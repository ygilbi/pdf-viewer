// Passkey (WebAuthn) + session helpers shared by the api/auth/* functions.
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type PublicKeyCredentialCreationOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { Config } from './config.js';
import { cookieSecure, isLocalHost, requestHost, serializeCookie } from './http.js';
import { CHALLENGE_COOKIE, SESSION_COOKIE, readCookie, sessionUserValid, signSession, verifySession } from './session.js';
import { normEmail, type CredentialRecord, type Store, type UserRecord } from './store.js';

export const RP_NAME = 'Advanced PDF';

export interface RpInfo {
  rpId: string;
  /** Origins accepted in clientDataJSON. */
  origins: string[];
}

/**
 * RP ID = RP_ID, else hostname of APP_URL, else the request host. Expected origin = https://<rpId>;
 * for rpId "localhost" any http(s)://localhost:<port> origin of the request is accepted (local dev).
 */
export function rpInfo(req: Request, config: Config): RpInfo {
  const rpId = config.rpId ?? (config.appUrl ? new URL(config.appUrl).hostname.toLowerCase() : requestHost(req));
  if (isLocalHost(rpId)) {
    const origin = req.headers.get('origin') ?? '';
    const origins = ['http://localhost', 'https://localhost'];
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)) origins.push(origin);
    return { rpId, origins };
  }
  return { rpId, origins: [`https://${rpId}`] };
}

export function publicUser(u: UserRecord): { name: string; email: string } {
  return { name: u.name, email: u.email };
}

export async function sessionCookie(req: Request, config: Config, user: UserRecord): Promise<string> {
  const token = await signSession(normEmail(user.email), config.sessionDays, config.signingSecret, user.sessionEpoch ?? 0);
  return serializeCookie(SESSION_COOKIE, token, { maxAge: config.sessionDays * 86400, secure: cookieSecure(req) });
}

export function clearSessionCookie(req: Request): string {
  return serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure: cookieSecure(req) });
}

export const CHALLENGE_COOKIE_PATH = '/api/auth';

export function challengeCookie(req: Request, id: string, maxAge: number): string {
  return serializeCookie(CHALLENGE_COOKIE, id, { maxAge, path: CHALLENGE_COOKIE_PATH, secure: cookieSecure(req) });
}

export function readChallengeCookie(req: Request): string | null {
  const v = readCookie(req.headers.get('cookie'), CHALLENGE_COOKIE);
  return v && /^[\w-]{16,64}$/.test(v) ? v : null;
}

/** The active user behind the request's pv_session cookie, or null (missing/invalid/expired/revoked). */
export async function currentUser(req: Request, config: Config, store: Store): Promise<UserRecord | null> {
  const session = await verifySession(readCookie(req.headers.get('cookie'), SESSION_COOKIE), config.signingSecret);
  if (!session) return null;
  const user = await store.getUser(session.sub);
  return user && sessionUserValid(user, session) ? user : null;
}

export function randomId(bytes = 18): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Buffer.from(b).toString('base64url');
}

/** Minimal structural check before handing a client payload to @simplewebauthn/server. */
export function looksLikeCredentialJson(v: unknown): v is { id: string; rawId: string; type: string; response: Record<string, unknown> } {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    /^[\w-]{1,1024}$/.test(o.id) &&
    typeof o.rawId === 'string' &&
    o.type === 'public-key' &&
    !!o.response &&
    typeof o.response === 'object'
  );
}

/** Error codes of the api/auth/* endpoints → HTTP status + Hebrew message for display. */
export const AUTH_ERRORS = {
  bad_request: [400, 'הבקשה אינה תקינה.'],
  invite_invalid: [410, 'קישור ההרשמה אינו תקין (ייתכן שהועתק חלקית).'],
  invite_expired: [410, 'תוקף קישור ההרשמה פג. אפשר לבקש גישה מחדש.'],
  invite_used: [410, 'קישור ההרשמה כבר נוצל. אם כבר נרשמתם — התחברו עם מפתח הגישה או עם קוד במייל; אחרת בקשו גישה מחדש.'],
  not_approved: [403, 'הבקשה אינה מאושרת כרגע. אפשר לבקש גישה מחדש.'],
  challenge_expired: [400, 'פג הזמן לאימות. נסו שוב.'],
  verification_failed: [400, 'האימות נכשל. נסו שוב.'],
  credential_exists: [409, 'מפתח הגישה הזה כבר רשום.'],
  unknown_credential: [401, 'לא נמצא Face ID / טביעת אצבע רשום עבור המכשיר הזה. היכנס/י עם קוד למייל והפעל/י את הכניסה המהירה במכשיר הזה.'],
  not_platform: [400, 'יש להשתמש בזיהוי הפנים / טביעת האצבע / Windows Hello של המכשיר הזה'],
  not_active: [403, 'הגישה שלך אינה פעילה. אפשר לבקש גישה מחדש.'],
  unauthenticated: [401, 'יש להתחבר (עם מפתח גישה או עם קוד במייל).'],
  rate_limited: [429, 'יותר מדי ניסיונות. נסו שוב בעוד דקה.'],
  not_registered: [404, 'כתובת המייל לא רשומה או שעדיין לא אושרה. בקש/י גישה.'],
  too_soon: [429, 'קוד נשלח זה עתה. אפשר לבקש קוד חדש בעוד כמה שניות.'],
  code_expired: [410, 'תוקף הקוד פג. בקש/י קוד חדש.'],
  code_invalid: [400, 'הקוד שגוי. נסו שוב.'],
  too_many_attempts: [429, 'יותר מדי ניסיונות שגויים. בקש/י קוד חדש.'],
  mail_failed: [502, 'שליחת המייל נכשלה. נסו שוב מאוחר יותר. מנהל/ת האתר: פתחו את הכתובת ‎/api/health‏ לאבחון.'],
  store_failed: [502, 'שגיאה בחיבור למסד הנתונים. מנהל/ת האתר: פתחו את הכתובת ‎/api/health‏ לאבחון.'],
} as const satisfies Record<string, readonly [number, string]>;

export type AuthErrorCode = keyof typeof AUTH_ERRORS;

export function authError(
  code: AuthErrorCode,
  headers: Record<string, string> = {},
  extra: Record<string, unknown> & { error?: string } = {},
): Response {
  const [status, defaultError] = AUTH_ERRORS[code];
  const { error = defaultError, ...rest } = extra;
  return new Response(JSON.stringify({ ok: false, code, error, ...rest }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

/** True when the user has at least one registered passkey. */
export async function hasPasskey(store: Store, email: string): Promise<boolean> {
  return (await store.listCredIds(email)).length > 0;
}

/** Base64url credential id as WebAuthn reports it (same bound as looksLikeCredentialJson). */
export const CREDENTIAL_ID_RE = /^[\w-]{1,1024}$/;
export const MAX_CREDENTIAL_IDS = 10;

/**
 * Parse an optional `credentialIds` list from a request body: undefined when absent/empty,
 * the de-duplicated ids when valid (array of ≤ 10 base64url strings), or 'invalid'.
 */
export function parseCredentialIds(v: unknown): string[] | undefined | 'invalid' {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.length > MAX_CREDENTIAL_IDS) return 'invalid';
  if (!v.every((id) => typeof id === 'string' && CREDENTIAL_ID_RE.test(id))) return 'invalid';
  const ids = [...new Set(v as string[])];
  return ids.length ? ids : undefined;
}

/**
 * Creation options for a new passkey, bound to THIS device's platform authenticator (Face ID / Touch ID /
 * fingerprint / Windows Hello): authenticatorAttachment 'platform', discoverable, user verification required,
 * hint 'client-device' only. No cross-device (hybrid / QR "phone or tablet") registrations: the frontend
 * remembers the created credential id on this device and later asks for exactly that credential, so the
 * browser goes straight to the biometric prompt. verifyPasskeyRegistration rejects 'cross-platform' responses.
 */
export async function passkeyCreationOptions(rpId: string, user: UserRecord, existingIds: string[]): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpId,
    userName: user.email,
    userDisplayName: user.name,
    userID: new Uint8Array(Buffer.from(user.id, 'base64url')),
    attestationType: 'none',
    timeout: 120_000,
    excludeCredentials: existingIds.map((id) => ({ id })),
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    },
  });
  options.hints = ['client-device'];
  return options;
}

/**
 * Verify a RegistrationResponseJSON against the stored challenge. Returns the credential id + record to store,
 * or an error code. Does not write anything.
 */
export async function verifyPasskeyRegistration(
  req: Request,
  config: Config,
  user: UserRecord,
  response: unknown,
  expectedChallenge: string,
  now: number,
): Promise<{ ok: true; id: string; cred: CredentialRecord } | { ok: false; code: AuthErrorCode }> {
  if (!looksLikeCredentialJson(response)) return { ok: false, code: 'bad_request' };
  // Browsers report the attachment of the authenticator actually used; a security key or a phone via QR is
  // 'cross-platform'. (Absent on some older browsers — then the 'platform' requirement in the options applies.)
  if ((response as { authenticatorAttachment?: unknown }).authenticatorAttachment === 'cross-platform') {
    return { ok: false, code: 'not_platform' };
  }
  const rp = rpInfo(req, config);
  try {
    const result = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: rp.origins,
      expectedRPID: rp.rpId,
      requireUserVerification: true,
    });
    if (!result.verified) return { ok: false, code: 'verification_failed' };
    const info = result.registrationInfo;
    const transports = info.credential.transports ?? ((response.response as { transports?: unknown }).transports as string[] | undefined) ?? [];
    return {
      ok: true,
      id: info.credential.id,
      cred: {
        userEmail: normEmail(user.email),
        publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
        counter: info.credential.counter,
        transports: Array.isArray(transports) ? transports.filter((t) => typeof t === 'string').slice(0, 8) : [],
        createdAt: now,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      },
    };
  } catch (err) {
    console.warn(`[access] registration verification failed for ${user.email}:`, (err as Error)?.message);
    return { ok: false, code: 'verification_failed' };
  }
}
