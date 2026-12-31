import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEMO_URL, demoFetch, seedDemo } from "@/lib/demo";

export const IS_DEMO: boolean = typeof __DEMO__ === "boolean" && __DEMO__;
/** Preview-only notes and limits. Off in the user-guide build, which looks like the live site. */
export const DEMO_UI: boolean = IS_DEMO && !(typeof __MANUAL__ === "boolean" && __MANUAL__);

export const BARCODES_BUCKET = "barcodes";
export const PHOTOS_BUCKET = "package-photos";

export function supabaseUrl(): string {
  if (IS_DEMO) return DEMO_URL;
  const raw = (import.meta.env.VITE_SUPABASE_URL ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, "");
  // A bare project ref also works.
  return `https://${raw}.supabase.co`;
}

function anonKey(): string {
  if (IS_DEMO) return "demo";
  return (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
}

export function isConfigured(): boolean {
  return Boolean(supabaseUrl() && anonKey());
}

/** Set by offline.ts: a request got an answer, or gave up waiting for one. */
let onSignal: (ok: boolean) => void = () => undefined;
export const watchSignal = (fn: (ok: boolean) => void) => void (onSignal = fn);

/**
 * Bars showing but nothing getting through: give up instead of waiting forever,
 * so the app carries on as if there's no signal. The name AbortError stops the
 * database library from trying (and waiting) again.
 */
export async function timedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  const file = url.includes("/storage/v1/");
  const wholeList = !/[?&](code|badge|id)=eq\.|[?&]limit=1\b/.test(url) && (init.method ?? "GET") === "GET";
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  if (init.signal?.aborted) stop();
  init.signal?.addEventListener("abort", stop);
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    stop();
  }, file ? 45_000 : wholeList ? 20_000 : 8_000);
  try {
    const res = await fetch(input, { ...init, signal: ctl.signal });
    // The answer itself can stall too, so it has to arrive in full within the time.
    const body = file || res.status === 204 || res.status === 304 ? null : await res.arrayBuffer();
    onSignal(true);
    return body ? new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
  } catch (err) {
    if (!late) throw err;
    onSignal(false);
    throw new DOMException("Request timed out. The signal is weak.", "AbortError");
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", stop);
  }
}

let client: SupabaseClient | null = null;

export function sb(): SupabaseClient {
  if (client) return client;
  if (!isConfigured()) throw new Error("Supabase is not configured.");
  client = createClient(supabaseUrl(), anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: IS_DEMO ? demoFetch : timedFetch },
  });
  return client;
}

const PAGE = 1000;
type Page = PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null; count: number | null }>;

/**
 * Every row of a list. Supabase answers with 1,000 at most and doesn't say it
 * stopped, so ask page by page until the count it gives is reached.
 * `page` needs a fixed order (end it with the id) and `count: "exact"`.
 */
export async function allRows<T extends { id: number }>(page: (from: number, to: number) => Page): Promise<T[]> {
  const seen = new Map<number, T>();
  for (let from = 0; ; ) {
    const { data, error, count } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    const before = seen.size;
    for (const r of rows) seen.set(r.id, r);
    from += rows.length;
    if (seen.size === before || (count === null ? rows.length < PAGE : from >= count)) return [...seen.values()];
  }
}

type PgError = { message?: string; code?: string } | null | undefined;

export function isTableMissing(error: PgError): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    /could not find the table/i.test(error.message ?? "") ||
    /relation .* does not exist/i.test(error.message ?? "")
  );
}

export function isColumnMissing(error: PgError): boolean {
  if (!error) return false;
  return error.code === "PGRST204" || error.code === "42703" || /column .* does not exist/i.test(error.message ?? "");
}

export type SchemaState = "unconfigured" | "missing" | "outdated" | "upgrade" | "ready" | "offline";

/** Database updates (supabase/migrations) the last probe found missing, e.g. ["002", "003"]. */
let missing: string[] = [];
export const pendingUpgrades = () => missing;

/** One cheap REST call to see whether schema.sql has been run. */
export async function probeSchema(): Promise<SchemaState> {
  if (!isConfigured()) return "unconfigured";
  if (IS_DEMO) await seedDemo();
  try {
    const { error } = await sb().from("packages").select("id, photo_path, thumb_path").limit(1);
    if (error) {
      if (isTableMissing(error)) return "missing";
      if (isColumnMissing(error)) return "outdated";
      return "offline";
    }
    // Locations and returns came later (migrations/002). Older databases
    // keep working once that migration runs; nothing is dropped.
    // Legacy boxes came after that (migrations/003), then slip photos and
    // admin alerts (migrations/004), "date unknown" (005), station badges (006)
    // dock receipts (008) the exception log's reason (009)
    // piece labels (010), item names (011) and who had each box (012).
    const [loc, ret, legacy, slip, unknown, badges, dock, pieces, names, events] = await Promise.all([
      sb().from("packages").select("last_location").limit(1),
      sb().from("returns").select("id").limit(1),
      sb().from("packages").select("legacy").limit(1),
      sb().from("packages").select("slip_photo_path").limit(1),
      sb().from("packages").select("arrival_unknown").limit(1),
      sb().from("employees").select("id, role").limit(1),
      sb().from("dock_receipts").select("id, reason").limit(1),
      sb().from("packages").select("piece_count").limit(1),
      sb().from("packages").select("piece_names").limit(1),
      sb().from("package_events").select("id").limit(1),
    ]);
    missing = [];
    if (isColumnMissing(loc.error) || isTableMissing(ret.error)) missing.push("002");
    if (isColumnMissing(legacy.error)) missing.push("003");
    if (isColumnMissing(slip.error)) missing.push("004");
    if (isColumnMissing(unknown.error)) missing.push("005");
    if (isTableMissing(badges.error)) missing.push("006", "007");
    else if (isColumnMissing(badges.error)) missing.push("007");
    if (isTableMissing(dock.error)) missing.push("008", "009");
    else if (isColumnMissing(dock.error)) missing.push("009");
    if (isColumnMissing(pieces.error)) missing.push("010");
    if (isColumnMissing(names.error)) missing.push("011");
    if (isTableMissing(events.error)) missing.push("012");
    if (missing.length) return "upgrade";
    if (loc.error || ret.error || legacy.error || slip.error || unknown.error || badges.error || dock.error || pieces.error || names.error || events.error) return "offline";
    return "ready";
  } catch {
    return "offline";
  }
}
