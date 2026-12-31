import { expect, test } from "vitest";
import { ranges, together } from "@/lib/history";
import { allRows } from "@/lib/supabase";

/** A database that answers with 1,000 rows at most, like Supabase. */
const table = (n: number, withCount = true) => {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
  return async (from: number, to: number) => ({ data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null, count: withCount ? n : null });
};

test("lists past 1,000 rows come back whole", async () => {
  for (const n of [0, 1, 999, 1000, 1001, 2000, 3456]) {
    expect(await allRows(table(n))).toHaveLength(n);
    expect(await allRows(table(n, false))).toHaveLength(n);
  }
});

test("an error part-way is an error, never a short list", async () => {
  const good = table(2500);
  await expect(allRows(async (a, b) => (a >= 1000 ? { data: null, error: { message: "Failed to fetch" }, count: null } : good(a, b)))).rejects.toMatchObject({ message: "Failed to fetch" });
});

test("pieces that went together are one line", () => {
  const at = "2026-12-31T10:00:00Z";
  const out = (piece: number | null, who: string) => ({ piece, kind: "out" as const, who, at });
  expect(together([out(2, "Dana"), out(1, "Dana"), out(5, "Luis"), out(3, "Dana")])).toMatchObject([{ who: "Dana", pieces: [1, 2, 3] }, { who: "Luis", pieces: [5] }]);
  expect(together([out(null, "Dana")])).toMatchObject([{ pieces: [] }]);
  expect(ranges([1, 2, 3, 5, 7, 8])).toBe("1–3, 5, 7, 8");
});
