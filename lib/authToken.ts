// Shared by the middleware (edge runtime) and server code, so it only uses
// Web Crypto — no Node APIs.
//
// A session cookie is "<expiry ms>.<signature>": an HMAC-SHA256 of the expiry,
// keyed by the dashboard password plus DASHBOARD_SESSION_SECRET. It stops
// working when it expires, when the password changes, or when
// DASHBOARD_SESSION_SECRET changes (that signs every device out at once).
export const SESSION_COOKIE = "bakery_session";
export const SESSION_DAYS = 7;

const enc = new TextEncoder();

async function sign(password: string, message: string): Promise<string> {
  const keyMaterial = `bakery-crm-session:v2:${password}:${process.env.DASHBOARD_SESSION_SECRET ?? ""}`;
  const key = await crypto.subtle.importKey("raw", enc.encode(keyMaterial), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createSessionToken(password: string, now = Date.now()): Promise<string> {
  const expires = String(now + SESSION_DAYS * 24 * 60 * 60 * 1000);
  return `${expires}.${await sign(password, expires)}`;
}

export async function verifySessionToken(token: string | undefined, password: string): Promise<boolean> {
  if (!token) return false;
  const [expires, sig, extra] = token.split(".");
  if (!expires || !sig || extra !== undefined || !/^\d+$/.test(expires)) return false;
  if (Number(expires) < Date.now()) return false;
  return safeEqual(sig, await sign(password, expires));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
