import * as offline from "@/lib/offline";
import { idbGet, idbSet } from "@/lib/idb";
import { listMoves, type Move } from "@/lib/locations";
import { allRows, sb } from "@/lib/supabase";

/** A box (or one piece of a delivery) went out or came back. The database writes these itself (migrations/012). */
export type Custody = { piece: number | null; kind: "out" | "back"; who: string | null; at: string };
type Row = { package_code: string; piece: number | null; kind: string; who: string | null; at: string };

const COLS = "id, package_code, piece, kind, who, at";
const map = (r: Row): Custody => ({ piece: r.piece, kind: r.kind === "back" ? "back" : "out", who: r.who, at: r.at });

/** `pieces`: which ones went out or came back together. Empty for a single box. */
export type HistoryItem = ({ type: "move" } & Move) | { type: "custody"; pieces: number[]; kind: "out" | "back"; who: string | null; at: string };

/** Everything that happened to a box, newest first: received, moved, taken, brought back. */
export async function listHistory(code: string): Promise<HistoryItem[]> {
  const [moves, custody] = await Promise.all([listMoves(code), listCustody(code)]);
  return [...moves.map((m) => ({ type: "move" as const, ...m })), ...together(custody)].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** One line for pieces that went at the same moment, not one each. */
export function together(list: Custody[]): Array<Extract<HistoryItem, { type: "custody" }>> {
  const groups = new Map<string, Extract<HistoryItem, { type: "custody" }>>();
  for (const { piece, kind, who, at } of list) {
    const key = `${kind}|${who}|${at}`;
    const g = groups.get(key) ?? { type: "custody" as const, pieces: [], kind, who, at };
    if (piece !== null) g.pieces.push(piece);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, pieces: g.pieces.sort((a, b) => a - b) }));
}

/** [1, 2, 3, 5] → "1–3, 5" */
export function ranges(list: number[]): string {
  const out: Array<[number, number]> = [];
  for (const n of list) {
    const last = out[out.length - 1];
    if (last && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a}–${b}`)).join(", ");
}

async function listCustody(code: string): Promise<Custody[]> {
  const key = `custody:${code}`;
  const saved = async () => {
    // No signal: as last seen, plus check-outs waiting on this phone.
    const pending = offline.pendingFor(code).flatMap((o) => (o.kind === "checkout" ? [{ piece: o.code === code ? null : Number(o.code.split("-").pop()), kind: "out" as const, who: o.who, at: o.at }] : []));
    return [...pending, ...((await idbGet<Custody[]>(key)) ?? [])];
  };
  if (offline.isOffline()) return saved();
  const { data, error } = await sb().from("package_events").select(COLS).eq("package_code", code).order("at", { ascending: false });
  if (error) {
    if (offline.isNetworkError(error)) return saved();
    throw new Error(error.message || "Could not load the history.");
  }
  const list = (data as Row[]).map(map);
  void idbSet(key, list);
  return list;
}

export async function listAllCustody(): Promise<Array<Custody & { code: string }>> {
  const rows = await allRows<Row & { id: number }>((from, to) => sb().from("package_events").select(COLS, { count: "exact" }).order("at").order("id").range(from, to));
  return rows.map((r) => ({ code: r.package_code, ...map(r) }));
}
