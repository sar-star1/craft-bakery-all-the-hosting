// Which delivery zone an address is in — right bank of Kyiv, left bank, or outside Kyiv (Irpin, Bucha, …) —
// worked out from the address itself, so the customer is never asked. The address is looked up on
// OpenStreetMap's public geocoder (Nominatim); the district it returns decides the bank.
// Light use only (a few orders a day), which is what that service allows.
import type { DeliveryZone } from "./orderRules";

export interface ZoneResult {
  /** null = could not be worked out (not found, unclear, service down). */
  zone: DeliveryZone | null;
  /** Human wording for the result, e.g. «Лівий берег Києва». */
  note: string | null;
}

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  state?: string;
  suburb?: string;
  neighbourhood?: string;
  quarter?: string;
  borough?: string;
  city_district?: string;
  country_code?: string;
}

// The Kyiv districts on the left bank of the Dnipro. Every other district of Kyiv is on the right bank.
const LEFT_BANK = /(дніпровськ|деснянськ|дарницьк)/i;
// Troieshchyna is in Kyiv but is delivered like the suburbs (the terms list it with Irpin and Bucha).
const TROIESHCHYNA = /троєщин/i;
// Places near Kyiv people write instead of «Київ».
const OTHER_PLACES = /(ірпін|ірпен|буч[аі]|білогородк|ворзел|гостомел|вишнев|боярк|бровар|петрівськ|чайк|софіївськ|щасливе|бориспіл|обухів|вишгород|коцюбинськ)/i;

export function classifyAddress(addr: NominatimAddress | undefined | null): DeliveryZone | null {
  if (!addr || (addr.country_code && addr.country_code !== "ua")) return null;
  const inKyiv = addr.city === "Київ" || addr.state === "Київ";
  if (!inKyiv) return addr.city || addr.town || addr.village ? "other" : null;
  if (TROIESHCHYNA.test([addr.suburb, addr.neighbourhood, addr.quarter].filter(Boolean).join(" "))) return "other";
  const district = addr.borough ?? addr.city_district ?? "";
  if (LEFT_BANK.test(district)) return "left";
  return /район/i.test(district) ? "right" : null;
}

/** The searches to try, best first: the address as written (+ «Київ» unless it names another place), then without flat/office details. */
export function searchQueries(raw: string): string[] {
  const text = raw
    .replace(/\s+/g, " ")
    .replace(/\(.*?\)/g, " ")
    .trim();
  if (text.length < 4) return [];
  const withCity = (t: string) => (OTHER_PLACES.test(t) || /київ|kyiv|kiev/i.test(t) ? t : `${t}, Київ`);
  // "…, кв. 12" / "оф. 3" / "під'їзд 2" / "поверх 4" are not part of the street address.
  const bare = text.replace(/[,;]?\s*(кв|оф|офіс|під'?їзд|поверх|вхід|прим)\.?\s*\S*/gi, "").replace(/\s+/g, " ").trim();
  const out = [withCity(text)];
  if (bare && bare !== text) out.push(withCity(bare));
  return out;
}

export const ZONE_NOTE: Record<DeliveryZone, string> = {
  right: "Правий берег Києва",
  left: "Лівий берег Києва",
  other: "Поза Києвом / Троєщина",
};

type Fetcher = typeof fetch;

const cache = new Map<string, { at: number; result: ZoneResult }>();
const CACHE_MS = 24 * 60 * 60 * 1000;

// Be gentle with the free service: at most this many look-ups per minute per server instance.
const recent: number[] = [];
const MAX_PER_MINUTE = 30;
const budgetLeft = () => {
  const now = Date.now();
  while (recent.length && now - recent[0] > 60_000) recent.shift();
  if (recent.length >= MAX_PER_MINUTE) return false;
  recent.push(now);
  return true;
};

export async function resolveDeliveryZone(address: string, fetcher: Fetcher = fetch): Promise<ZoneResult> {
  const key = address.trim().toLowerCase().replace(/\s+/g, " ");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;

  let zone: DeliveryZone | null = null;
  let definitive = true; // false when the service itself failed — then don't remember the miss
  for (const q of searchQueries(address)) {
    if (!budgetLeft()) {
      definitive = false;
      break;
    }
    try {
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.search = new URLSearchParams({ q, format: "jsonv2", addressdetails: "1", limit: "1", countrycodes: "ua", "accept-language": "uk" }).toString();
      const res = await fetcher(url, {
        headers: { "User-Agent": "PeremogaBakery-OrderSite/1.0" },
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        definitive = false;
        continue;
      }
      const rows = (await res.json()) as { address?: NominatimAddress }[];
      zone = classifyAddress(rows[0]?.address);
      if (zone) break;
    } catch {
      definitive = false;
    }
  }
  const result: ZoneResult = { zone, note: zone ? ZONE_NOTE[zone] : null };
  if (zone || definitive) {
    if (cache.size > 500) cache.clear();
    cache.set(key, { at: Date.now(), result });
  }
  return result;
}

/** For tests. */
export function clearZoneCache() {
  cache.clear();
  recent.length = 0;
}
