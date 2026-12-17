// Makes a secret for two-step login. Run:  node scripts/new-2fa-secret.mjs
// 1. In Google Authenticator / 1Password / Authy choose "Enter a setup key" and type the key it prints.
// 2. Add it in Vercel as DASHBOARD_TOTP_SECRET and redeploy. The login then asks for the 6-digit code.
import { randomBytes } from "node:crypto";

const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const bytes = randomBytes(20);
let bits = 0, value = 0, key = "";
for (const b of bytes) {
  value = (value << 8) | b;
  bits += 8;
  while (bits >= 5) {
    key += A[(value >>> (bits - 5)) & 31];
    bits -= 5;
  }
}
if (bits > 0) key += A[(value << (5 - bits)) & 31];
console.log("Setup key (type it into the authenticator app, then set it as DASHBOARD_TOTP_SECRET):\n");
console.log("  " + key.match(/.{1,4}/g).join(" "));
console.log(`\nOr open as a link on the phone: otpauth://totp/Peremoga%20Dashboard?secret=${key}&issuer=Peremoga`);
