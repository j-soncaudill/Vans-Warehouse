import type { Pkg, PkgStatus } from "@/lib/packages";

/**
 * A delivery of several boxes is one entry (the parent) with a numbered piece
 * per box. Piece 3 of VW-ABC123 wears the label VW-ABC123-3. A delivery of one
 * has no pieces: its label is just the code. The database keeps the parent in
 * step with its pieces (migrations/010); the functions here do the same for
 * what a phone shows while it has no signal.
 */
export type Piece = {
  n: number;
  status: PkgStatus;
  checkedOutTo: string | null;
  checkedOutAt: string | null;
  lastLocation: string | null;
  locationAt: string | null;
};

export const MAX_PIECES = 99;
export const MAX_NAME = 70;

/** Typed item names → what's saved: one per piece, null where nobody said. Null when none are named. */
export function cleanNames(names: unknown, count: number): Array<string | null> | null {
  if (!Array.isArray(names)) return null;
  const out = Array.from({ length: count }, (_, i) => (typeof names[i] === "string" ? names[i].trim().replace(/\s+/g, " ").slice(0, MAX_NAME) || null : null));
  return out.some(Boolean) ? out : null;
}

/** What piece `n` is, if it was named. For a single box n is null. */
export function itemName(p: Pick<Pkg, "pieces" | "pieceNames">, n: number | null): string | null {
  if (n === null && (p.pieces?.length ?? 0) > 1) return null;
  return p.pieceNames?.[(n ?? 1) - 1] ?? null;
}

/** "3 of 7 · Condenser" */
export const pieceTitle = (p: Pkg, n: number) => [`${n} of ${p.pieces.length}`, itemName(p, n)].filter(Boolean).join(" · ");

/** Names of the items out (or here), without repeats: ["Condenser", "Elbow ×4"]. */
export function namesOf(p: Pkg, status?: PkgStatus): string[] {
  const all = isMulti(p) ? p.pieces.filter((x) => !status || x.status === status).map((x) => itemName(p, x.n)) : [itemName(p, null)];
  const count = new Map<string, number>();
  for (const x of all) if (x) count.set(x, (count.get(x) ?? 0) + 1);
  return [...count].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
}

export function clampPieces(n: unknown): number {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) ? Math.min(MAX_PIECES, Math.max(1, v)) : 1;
}

export const pieceCode = (code: string, n: number) => `${code}-${n}`;

/**
 * "VW-ABC123-3" → piece 3 of VW-ABC123. Only a guess from the shape: a
 * supplier's own barcode can end in -3 too, so an entry with that exact code
 * always comes first.
 */
export function parsePiece(code: string): { parent: string; n: number } | null {
  const m = /^(.{3,})-([1-9]\d?)$/.exec(code);
  return m ? { parent: m[1], n: Number(m[2]) } : null;
}

type HasPieces = Pick<Pkg, "pieces">;
export const isMulti = (p: HasPieces) => (p.pieces?.length ?? 0) > 1;
export const piecesHere = (p: HasPieces) => (p.pieces ?? []).filter((x) => x.status === "on_floor");
export const piecesOut = (p: HasPieces) => (p.pieces ?? []).filter((x) => x.status === "checked_out");

/** How many boxes are out: pieces for a delivery of several, else 1 or 0. */
export const boxesOut = (p: Pkg) => (isMulti(p) ? piecesOut(p).length : p.status === "checked_out" ? 1 : 0);
export const boxesHere = (p: Pkg) => (isMulti(p) ? piecesHere(p).length : p.status === "on_floor" ? 1 : 0);

const unique = (list: Array<string | null>) => [...new Set(list.filter((x): x is string => !!x))];
/** Who has the pieces that are out: "Dana, Luis". */
export const takers = (p: Pkg): string | null => (isMulti(p) ? unique(piecesOut(p).map((x) => x.checkedOutTo)).join(", ") || null : p.checkedOutTo);
/** Everywhere this delivery is: the pieces still here, or where they were last if all are out. */
export function places(p: Pkg): string[] {
  if (!isMulti(p)) return p.lastLocation ? [p.lastLocation] : [];
  const here = piecesHere(p);
  return unique((here.length ? here : p.pieces).map((x) => x.lastLocation));
}
export const lastOutAt = (p: Pkg): string | null =>
  isMulti(p) ? piecesOut(p).reduce<string | null>((max, x) => (x.checkedOutAt && (!max || x.checkedOutAt > max) ? x.checkedOutAt : max), null) : p.checkedOutAt;

/** One box's state, whether `code` is the delivery itself or one of its pieces. */
export function stateOf(pkg: Pkg, code: string): Pick<Piece, "status" | "checkedOutTo" | "checkedOutAt" | "lastLocation"> & { n: number | null } {
  const ref = pkg.code === code ? null : parsePiece(code);
  const piece = ref && ref.parent === pkg.code ? pkg.pieces?.find((x) => x.n === ref.n) : undefined;
  return piece ?? { n: null, status: pkg.status, checkedOutTo: takers(pkg), checkedOutAt: pkg.checkedOutAt, lastLocation: pkg.lastLocation };
}

/** Which entry a code belongs to, in a list this phone has. */
export function findIn(all: Map<string, Pkg>, code: string): { pkg: Pkg; n: number | null } | null {
  const exact = all.get(code);
  if (exact) return { pkg: exact, n: null };
  const ref = parsePiece(code);
  const parent = ref && all.get(ref.parent);
  return parent && ref && parent.pieces?.some((x) => x.n === ref.n) ? { pkg: parent, n: ref.n } : null;
}

/** The parent's own status, person and place, worked out from its pieces. */
export function rollup(pkg: Pkg): Pkg {
  if (!isMulti(pkg)) return pkg;
  const here = piecesHere(pkg);
  const count = new Map<string, number>();
  for (const x of here.length ? here : pkg.pieces) if (x.lastLocation) count.set(x.lastLocation, (count.get(x.lastLocation) ?? 0) + 1);
  const place = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? pkg.lastLocation;
  return {
    ...pkg,
    status: here.length ? "on_floor" : "checked_out",
    checkedOutTo: here.length ? pkg.checkedOutTo : takers(pkg),
    checkedOutAt: here.length ? pkg.checkedOutAt : lastOutAt(pkg),
    lastLocation: place,
  };
}

/** Checks out one piece, or (n = null) everything still here. */
export function withCheckout(pkg: Pkg, n: number | null, who: string, at: string): Pkg {
  if (!isMulti(pkg)) return pkg.status === "on_floor" ? { ...pkg, status: "checked_out", checkedOutTo: who, checkedOutAt: at } : pkg;
  return rollup({
    ...pkg,
    pieces: pkg.pieces.map((x) => (x.status === "on_floor" && (n === null || x.n === n) ? { ...x, status: "checked_out", checkedOutTo: who, checkedOutAt: at } : x)),
  });
}

/** Moves one piece, or (n = null) everything still here. A newer move keeps its place. */
export function withMove(pkg: Pkg, n: number | null, to: string, at: string): Pkg {
  if (!isMulti(pkg)) return !pkg.locationAt || pkg.locationAt < at ? { ...pkg, lastLocation: to, locationAt: at } : pkg;
  const allOut = pkg.status === "checked_out";
  return rollup({
    ...pkg,
    pieces: pkg.pieces.map((x) =>
      (n === null ? allOut || x.status === "on_floor" : x.n === n) && (!x.locationAt || x.locationAt < at) ? { ...x, lastLocation: to, locationAt: at } : x,
    ),
  });
}

/** The pieces a new delivery starts with. */
export function newPieces(count: number, place: string | null, at: string): Piece[] {
  if (count < 2) return [];
  return Array.from({ length: count }, (_, i) => ({ n: i + 1, status: "on_floor", checkedOutTo: null, checkedOutAt: null, lastLocation: place, locationAt: at }));
}
