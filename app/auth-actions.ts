"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, SESSION_DAYS, createSessionToken, safeEqual } from "@/lib/authToken";
import { createSupabaseServerClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { totpEnabled, verifyTotp } from "@/lib/totp";

// Guessing limits: 5 wrong tries from one address, or 40 from everywhere
// together, within 15 minutes lock the login for the rest of that window.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_IP = 5;
const MAX_TOTAL = 40;

function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === "string" ? value : "/";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] || h.get("x-real-ip") || "unknown").trim().slice(0, 64);
}

async function isLocked(ip: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const db = createSupabaseServerClient();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const [mine, all] = await Promise.all([
    db.from("login_attempts").select("id", { count: "exact", head: true }).eq("ok", false).eq("ip", ip).gte("at", since),
    db.from("login_attempts").select("id", { count: "exact", head: true }).eq("ok", false).gte("at", since),
  ]);
  // If the check itself fails, refuse rather than allow unlimited guessing.
  if (mine.error || all.error) return true;
  return (mine.count ?? 0) >= MAX_PER_IP || (all.count ?? 0) >= MAX_TOTAL;
}

async function record(ip: string, ok: boolean) {
  if (!isSupabaseConfigured()) return;
  const db = createSupabaseServerClient();
  await db.from("login_attempts").insert({ ip, ok });
  if (ok) {
    await db.from("login_attempts").delete().lt("at", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());
  }
}

export async function login(formData: FormData) {
  const expected = process.env.DASHBOARD_PASSWORD;
  const next = safeNext(formData.get("next"));
  if (!expected) redirect(`/login?error=config&next=${encodeURIComponent(next)}`);

  const ip = await clientIp();
  if (await isLocked(ip)) redirect(`/login?error=locked&next=${encodeURIComponent(next)}`);

  const given = String(formData.get("password") ?? "");
  const code = String(formData.get("code") ?? "");
  // Compare fixed-length digests so the comparison takes the same time for any length.
  const digest = async (s: string) =>
    Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))).toString("hex");
  const passwordOk = safeEqual(await digest(given), await digest(expected));
  const codeOk = !totpEnabled() || verifyTotp(code);

  if (!passwordOk || !codeOk) {
    await record(ip, false);
    await new Promise((r) => setTimeout(r, 700)); // slows down guessing
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }

  await record(ip, true);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(expected), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
  redirect(next);
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
