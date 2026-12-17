import type { MetadataRoute } from "next";
import { headers } from "next/headers";

// Search engines may list the ordering page on the store domain, never the dashboard.
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = ((await headers()).get("host") ?? "").toLowerCase();
  let store = "";
  try {
    store = process.env.STORE_URL ? new URL(process.env.STORE_URL).host.toLowerCase() : "";
  } catch {}
  return host && host === store
    ? { rules: { userAgent: "*", allow: "/" } }
    : { rules: { userAgent: "*", disallow: "/" } };
}
