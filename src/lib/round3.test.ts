import { describe, expect, it } from "vitest";
import { suggestNames } from "@/lib/names";
import type { Pkg } from "@/lib/packages";
import { matches } from "@/lib/search";
import { noSlip, tally } from "@/routes/Reports";

const box = (p: Partial<Pkg>) => ({ code: "VW-AAA111", jobName: "Ridge school", vendor: "Rexel", status: "on_floor", pieces: [], pieceNames: null, packingSlip: null, slipPhotoPath: null, checkedOutTo: null, lastLocation: "Conex 2", pm: null, ...p }) as Pkg;

describe("search", () => {
  it("finds words in any order, all of them", () => {
    expect(matches(box({}), "rexel ridge")).toBe(true);
    expect(matches(box({}), "  RIDGE  conex ")).toBe(true);
    expect(matches(box({}), "conex 2")).toBe(true);
    expect(matches(box({}), "ridge etna")).toBe(false);
    expect(matches(box({}), "")).toBe(true);
  });
});

describe("name suggestions", () => {
  const people = ["Dana R.", "David C.", "Luis Dorado"];
  it("shows names used here before anything is typed", () => expect(suggestNames("", people, ["Truck 3"])).toEqual(["Truck 3"]));
  it("matches the start of any word, recent first, without repeats", () => expect(suggestNames("d", people, ["david c."])).toEqual(["david c.", "Dana R.", "Luis Dorado"]));
  it("doesn't offer what's already typed", () => expect(suggestNames("dana r.", people, [])).toEqual([]));
});

describe("reports", () => {
  it("adds up here and out, ignoring case", () => {
    const list = [box({ pm: "David" }), box({ pm: "david ", status: "checked_out" }), box({})];
    expect(tally(list, "pm").map((t) => [t.name, t.here, t.out])).toEqual([["David", 1, 1], ["No PM", 1, 0]]);
  });
  it("a slip photo means there is a slip", () => {
    expect(noSlip(box({ packingSlip: false }))).toBe(true);
    expect(noSlip(box({ packingSlip: false, slipPhotoPath: "x" }))).toBe(false);
    expect(noSlip(box({}))).toBe(false);
  });
});
