import { describe, expect, it } from "vitest";
import { recordToRow, toCsv } from "@/lib/backup";
import { isMintedCode, isPlausibleCode, mintCode, normalizeCode, pickCode, isReturnCode, mintReturnCode } from "@/lib/codes";
import { emptyForm, formToRow, fromYesNo, toYesNo } from "@/lib/form";
import { monthToIso, receivedText } from "@/lib/time";

describe("codes", () => {
  it("mints VW- codes only", () => {
    for (let i = 0; i < 200; i += 1) {
      const c = mintCode();
      expect(c).toMatch(/^VW-[2-9A-HJ-NP-Z]{6}$/);
      expect(isMintedCode(c)).toBe(true);
    }
    expect(isMintedCode("SM-ABC123")).toBe(false);
  });
  it("normalizes typed and scanned codes", () => {
    expect(normalizeCode("  vw-ab 12 ")).toBe("VW-AB12");
    expect(isPlausibleCode("ab")).toBe(false);
    expect(isPlausibleCode("012345678905")).toBe(true);
    expect(isPlausibleCode("a/b")).toBe(false);
    expect(pickCode("https://example.com/p/vw-xyz789")).toBe("VW-XYZ789");
    expect(pickCode("")).toBeNull();
  });
});

describe("form", () => {
  it("requires a job and maps blanks to null", () => {
    expect(() => formToRow(emptyForm())).toThrow(/Job/);
    const row = formToRow({ ...emptyForm(), jobName: "  Oak ", packingSlip: "yes", damaged: "", colorTag: "Pink" });
    expect(row.job_name).toBe("Oak");
    expect(row.po_number).toBeNull();
    expect(row.packing_slip_received).toBe(true);
    expect(row.damaged).toBeNull();
    expect(row.color_tag).toBe("Pink");
    expect(formToRow({ ...emptyForm(), jobName: "x", colorTag: "Purple" }).color_tag).toBeNull();
  });
  it("round-trips yes / no / blank", () => {
    for (const v of ["yes", "no", ""] as const) expect(toYesNo(fromYesNo(v))).toBe(v);
  });
});

describe("backup", () => {
  it("restores only valid records", () => {
    expect(recordToRow({ code: "", jobName: "x" })).toBeNull();
    expect(recordToRow({ code: "VW-AAAAAA" })).toBeNull();
    const r = recordToRow({ code: "vw-aaaaaa", jobName: "Job", status: "checked_out", checkedOutTo: "Al", damaged: false, colorTag: "Teal" });
    expect(r).toMatchObject({ code: "VW-AAAAAA", status: "checked_out", checked_out_to: "Al", damaged: false, color_tag: null });
  });
  it("escapes CSV cells", () => {
    const csv = toCsv([
      {
        code: "VW-1", jobName: 'A, "B"', poNumber: null, vendor: null, deliveredBy: null, receivedBy: null, pm: null,
        packingSlip: null, quantities: "1\n2", damaged: null, colorTag: null, notes: null, status: "on_floor",
        receivedAt: "2026-01-01T00:00:00Z", checkedOutTo: null, checkedOutAt: null,
      lastLocation: null,
      locationAt: null, legacy: false, arrivalUnknown: false, pieceCount: null, pieces: [], piecesOut: null, pieceNames: null, itemNames: "", stickerFile: null, photoFile: null, slipPhotoFile: null,
      },
    ]);
    expect(csv).toContain('"A, ""B"""');
    expect(csv).toContain('"1\n2"');
  });
});

describe("return codes", () => {
  it("mints PREFIX-dddd for each type", () => {
    expect(mintReturnCode("vendor", () => 0)).toBe("VVR-0000");
    expect(mintReturnCode("stock", () => 0.8342)).toBe("VRS-8342");
    expect(mintReturnCode("warranty", () => 0.99999)).toBe("VWR-9999");
    expect(mintReturnCode("general", () => 0.05)).toBe("VRR-0500");
  });
  it("recognizes only the four return formats", () => {
    expect(isReturnCode("vrs-8342")).toBe(true);
    expect(isReturnCode("VVR-1234")).toBe(true);
    expect(isReturnCode("VRX-1234")).toBe(false);
    expect(isReturnCode("VRS-834")).toBe(false);
    expect(isReturnCode("VW-ABC123")).toBe(false);
  });
});

describe("legacy boxes", () => {
  it("turns an arrival month into a mid-month date, never in the future", () => {
    const now = Date.UTC(2026, 9, 8, 12);
    expect(monthToIso("2025-03", now)).toBe("2025-03-15T12:00:00.000Z");
    expect(monthToIso("2026-10", now)).toBe(new Date(now).toISOString());
    expect(monthToIso("", now)).toBeNull();
    expect(monthToIso("March", now)).toBeNull();
  });
  it("saves the flag, and the month only for legacy boxes", () => {
    const base = { ...emptyForm(), jobName: "Old stock" };
    expect(formToRow({ ...base, legacy: true, legacyMonth: "2025-03" })).toMatchObject({ legacy: true, arrival_unknown: false, received_at: "2025-03-15T12:00:00.000Z" });
    // No month: "date unknown", and received_at stays when it was logged.
    const unknown = formToRow({ ...base, legacy: true, legacyMonth: "" });
    expect(unknown).toMatchObject({ legacy: true, arrival_unknown: true });
    expect(unknown).not.toHaveProperty("received_at");
    const plain = formToRow({ ...base, legacy: false, legacyMonth: "2025-03" });
    expect(plain.legacy).toBe(false);
    expect(plain.arrival_unknown).toBe(false);
    expect(plain).not.toHaveProperty("received_at");
  });
  it("shows a legacy date as an approximate month", () => {
    expect(receivedText({ receivedAt: "2025-03-15T12:00:00Z", legacy: true })).toMatch(/^~Mar 2025$/);
    expect(receivedText({ receivedAt: "2026-10-08T12:00:00Z", legacy: true, arrivalUnknown: true })).toBe("date unknown");
  });
  it("restores the flag, and treats older backups as not legacy", () => {
    expect(recordToRow({ code: "VW-AAAAAA", jobName: "J", legacy: true })).toMatchObject({ legacy: true });
    expect(recordToRow({ code: "VW-AAAAAA", jobName: "J" })).toMatchObject({ legacy: false });
  });
});

describe("reports", () => {
  it("counts whole days and groups checked-out boxes by job", async () => {
    const { daysSince, groupByJob } = await import("@/routes/Reports");
    const now = Date.parse("2026-10-08T12:00:00Z");
    expect(daysSince("2026-09-08T13:00:00Z", now)).toBe(29);
    expect(daysSince("2026-09-08T11:00:00Z", now)).toBe(30);
    const box = (code: string, jobName: string, at: string) => ({ code, jobName, checkedOutAt: at }) as never;
    const g = groupByJob([box("A", "Elm", "2026-10-02"), box("B", "Oak", "2026-10-01"), box("C", "Elm", "2026-10-01")]);
    expect(g.map((x) => [x.job, x.boxes.map((b) => b.code)])).toEqual([["Elm", ["C", "A"]], ["Oak", ["B"]]]);
  });
});

describe("badges", async () => {
  const { badgePayload, badgeToken, isBadgeScan, mintBadge } = await import("@/lib/badges");
  it("mints tokens that round-trip through the badge QR", () => {
    for (let i = 0; i < 50; i += 1) {
      const t = mintBadge();
      expect(t).toMatch(/^[2-9A-HJ-NP-Z]{12}$/);
      expect(badgeToken(badgePayload(t))).toBe(t);
    }
  });
  it("reads scanner output loosely but rejects junk", () => {
    expect(badgeToken(" vw-badge:abcd2345efgh\n")).toBe("ABCD2345EFGH");
    expect(badgeToken("VW-BADGE:short")).toBeNull();
    expect(badgeToken("VW-ABC123")).toBeNull();
    expect(isBadgeScan("VW-BADGE:whatever")).toBe(true);
  });
  it("is never mistaken for a box code", () => {
    expect(pickCode("VW-BADGE:ABCD2345EFGH")).toBeNull();
    expect(pickCode("VW-ABC123")).toBe("VW-ABC123");
  });
});

describe("pieces", async () => {
  const P = await import("@/lib/pieces");
  const { mapRow } = await import("@/lib/packages");
  const { labelsFor } = await import("@/lib/sticker");
  const { piecesToRows } = await import("@/lib/backup");
  const at = "2026-12-30T12:00:00Z";
  const base = { id: 1, code: "VW-ABC234", job_name: "J", status: "on_floor", received_at: at, last_location: "Warehouse", location_at: at, piece_count: 3 };
  const piece = (n: number, extra = {}) => ({ n, status: "on_floor", checked_out_to: null, checked_out_at: null, last_location: "Warehouse", location_at: at, ...extra });
  const pkg = mapRow({ ...base, pieces: [piece(3), piece(1), piece(2)] } as never);

  it("reads a piece label, and never mistakes a delivery's own code for one", () => {
    expect(P.parsePiece("VW-ABC234-3")).toEqual({ parent: "VW-ABC234", n: 3 });
    expect(P.parsePiece("VW-ABC234-99")?.n).toBe(99);
    for (const c of ["VW-ABC234", "VW-234567", "VW-ABC234-0", "VW-ABC234-100", "012345678905"]) expect(P.parsePiece(c)).toBeNull();
    expect(pickCode("VW-ABC234-3")).toBe("VW-ABC234-3");
  });
  it("prefers an exact code over a piece", () => {
    const own = { ...pkg, code: "VW-ABC234-2", pieces: [] };
    expect(P.findIn(new Map([[pkg.code, pkg], [own.code, own]]), "VW-ABC234-2")).toEqual({ pkg: own, n: null });
    expect(P.findIn(new Map([[pkg.code, pkg]]), "VW-ABC234-2")).toEqual({ pkg, n: 2 });
    expect(P.findIn(new Map([[pkg.code, pkg]]), "VW-ABC234-4")).toBeNull();
  });
  it("keeps the delivery on the floor until the last piece goes", () => {
    const one = P.withCheckout(pkg, 2, "Dana", "2026-12-30T13:00:00Z");
    expect([one.status, P.boxesOut(one), P.boxesHere(one)]).toEqual(["on_floor", 1, 2]);
    expect(P.stateOf(one, "VW-ABC234-2")).toMatchObject({ status: "checked_out", checkedOutTo: "Dana" });
    expect(P.stateOf(one, "VW-ABC234-1").status).toBe("on_floor");
    const rest = P.withCheckout(one, null, "Luis", "2026-12-30T14:00:00Z");
    expect([rest.status, P.takers(rest), rest.checkedOutAt]).toEqual(["checked_out", "Luis, Dana", "2026-12-30T14:00:00Z"]);
  });
  it("moves one piece without the others", () => {
    const m = P.withMove(pkg, 3, "Conex 1", "2026-12-30T13:00:00Z");
    expect(P.places(m)).toEqual(["Warehouse", "Conex 1"]);
    expect(m.lastLocation).toBe("Warehouse");
    expect(P.withMove(m, null, "Metal shop", "2026-12-30T14:00:00Z").lastLocation).toBe("Metal shop");
  });
  it("numbers the labels, and leaves the count off boxes from before", () => {
    expect(labelsFor(pkg).map((l) => [l.code, l.piece?.n, l.piece?.of])).toEqual([["VW-ABC234-1", 1, 3], ["VW-ABC234-2", 2, 3], ["VW-ABC234-3", 3, 3]]);
    expect(labelsFor({ ...pkg, pieceCount: 1, pieces: [] })).toMatchObject([{ code: "VW-ABC234", piece: { n: 1, of: 1 } }]);
    expect(labelsFor({ ...pkg, pieceCount: null, pieces: [] })[0].piece).toBeNull();
  });
  it("names only the items somebody named", () => {
    expect(P.cleanNames([" Condenser ", "", '2"  copper elbow 90', "past the count"], 3)).toEqual(["Condenser", null, '2" copper elbow 90']);
    expect(P.cleanNames(["", " "], 2)).toBeNull();
    expect(P.cleanNames(undefined, 2)).toBeNull();
    const named = { ...pkg, pieceNames: ["Elbow", null, "Elbow"] };
    expect(labelsFor(named).map((l) => l.item)).toEqual(["Elbow", null, "Elbow"]);
    expect(P.namesOf(named)).toEqual(["Elbow ×2"]);
    expect(P.pieceTitle(named, 1)).toBe("1 of 3 · Elbow");
    expect(P.pieceTitle(named, 2)).toBe("2 of 3");
    expect(P.itemName(named, null)).toBeNull();
    expect(labelsFor({ ...pkg, pieces: [], pieceCount: 1, pieceNames: ["Pump"] })[0].item).toBe("Pump");
    expect(recordToRow(named)).toMatchObject({ piece_names: ["Elbow", null, "Elbow"] });
  });
  it("round-trips through a backup", () => {
    const out = P.withCheckout(pkg, 2, "Dana", at);
    expect(recordToRow(out)).toMatchObject({ piece_count: 3 });
    expect(piecesToRows(out.code, out).map((r) => [r.n, r.status, r.checked_out_to])).toEqual([[1, "on_floor", null], [2, "checked_out", "Dana"], [3, "on_floor", null]]);
    expect(recordToRow({ code: "VW-AAAAAA", jobName: "J" })).toMatchObject({ piece_count: null });
  });
  it("prints each label its own number of times", async () => {
    const { labelPdf, toBits } = await import("@/lib/labelPdf");
    const px = new Uint8ClampedArray(10 * 2 * 4).fill(255);
    px.fill(0, 0, 3);
    const bits = toBits(px, 10, 2);
    expect([...bits]).toEqual([0x7f, 0xc0, 0xff, 0xc0]);
    const l = { width: 10, height: 2, bits };
    const text = await (await labelPdf([l, l, l], [1, 3, 0])).text();
    expect(text).toContain("/Count 4");
    expect(text.match(/\/Type \/Page /g)).toHaveLength(4);
  });
});
