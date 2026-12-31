import type { Pkg } from "@/lib/packages";
import { isMulti, pieceCode, places, takers } from "@/lib/pieces";

/** Every word has to be somewhere on the box, in any order: "ridge rexel" finds a Rexel box for Ridge school. */
export function matches(p: Pkg, typed: string): boolean {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [p.jobName, p.code, p.poNumber, p.vendor, p.pm, p.deliveredBy, p.receivedBy, p.quantities, p.notes, takers(p), p.colorTag, ...places(p), ...(p.pieceNames ?? []), ...(isMulti(p) ? p.pieces.map((x) => pieceCode(p.code, x.n)) : []), p.legacy ? "legacy" : null]
    .filter(Boolean)
    .join(" \n")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}
