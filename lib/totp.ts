import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Two-step login (RFC 6238 TOTP, the 6-digit codes of Google Authenticator,
// 1Password, Authy…). On when DASHBOARD_TOTP_SECRET (base32) is set;
// `node scripts/new-2fa-secret.mjs` makes one.

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) throw new Error("DASHBOARD_TOTP_SECRET is not valid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(msg).digest();
  const offset = h[h.length - 1] & 0x0f;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

export const totpEnabled = () => Boolean(process.env.DASHBOARD_TOTP_SECRET?.trim());

/** True when `code` is the current code (or the one just before/after, for clock drift). */
export function verifyTotp(code: string): boolean {
  const raw = process.env.DASHBOARD_TOTP_SECRET?.trim();
  if (!raw) return true;
  const given = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(given)) return false;
  const secret = base32Decode(raw);
  const step = Math.floor(Date.now() / 30_000);
  return [-1, 0, 1].some((d) => timingSafeEqual(Buffer.from(hotp(secret, step + d)), Buffer.from(given)));
}
