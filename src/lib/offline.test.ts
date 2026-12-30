import { beforeEach, expect, test, vi } from "vitest";
import { demoFetch } from "@/lib/demo";

/**
 * The real save-and-sync code against the demo's in-memory tables, with a
 * connection these tests can cut: before a request arrives, after it saved but
 * before the answer came back, or with the server failing or never answering.
 */
type Cut = "before" | "after" | "503" | "hang" | null;
let cut: (method: string, url: string) => Cut = () => null;

vi.mock("@/lib/idb", () => {
  const db = new Map<string, unknown>();
  return { idbGet: async (k: string) => db.get(k), idbSet: async (k: string, v: unknown) => void db.set(k, v), wipe: () => db.clear() };
});
vi.stubGlobal("navigator", { onLine: true });
vi.stubGlobal("window", Object.assign(globalThis, { addEventListener: () => undefined }));
vi.stubEnv("VITE_SUPABASE_URL", "https://test.invalid");
vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test");
vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const how = cut((init.method ?? "GET").toUpperCase(), String(input instanceof Request ? input.url : input));
  if (how === "before") throw new TypeError("Failed to fetch");
  if (how === "503") return new Response("upstream connect error", { status: 503 });
  if (how === "hang") return new Promise<Response>((_, no) => init.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
  const res = await demoFetch(input, init);
  if (how === "after") throw new TypeError("Failed to fetch");
  return res;
});

const signal = (on: boolean) => void ((navigator as unknown as { onLine: boolean }).onLine = on);
const photo = { full: new Blob(["x"]), thumb: new Blob(["y"]) };
async function load() {
  vi.resetModules();
  ((await import("@/lib/idb")) as unknown as { wipe: () => void }).wipe();
  const k = await import("@/lib/packages");
  const o = await import("@/lib/offline");
  const { emptyForm } = await import("@/lib/form");
  const { sb } = await import("@/lib/supabase");
  await o.loaded;
  let failed: string[] = [];
  return {
    k, o, sb,
    receive: (jobName: string, code: string | null, pieces = 1, pic: typeof photo | null = null) => k.receivePackage({ ...emptyForm(), jobName, pieces }, code, pic),
    rows: async (job: string) => ((await sb().from("packages").select("code, photo_path").eq("job_name", job)).data ?? []) as Array<{ code: string; photo_path: string | null }>,
    failed: async () => {
      const { idbGet } = await import("@/lib/idb");
      failed = ((await idbGet<Array<{ message: string }>>("failed")) ?? []).map((f) => f.message);
      return failed;
    },
  };
}
beforeEach(() => {
  cut = () => null;
  signal(true);
});

test("a receive that saved but got no answer is finished, not received twice", async () => {
  const t = await load();
  let n = 0;
  cut = (m, u) => (m === "POST" && u.includes("/packages") && !n++ ? "after" : null);
  expect((await t.receive("Lost answer", null, 1, photo)).queued).toBe(true);
  cut = () => null;
  await t.k.syncOutbox();
  const rows = await t.rows("Lost answer");
  expect(rows).toHaveLength(1);
  expect(rows[0].photo_path).toBeTruthy();
  const { data } = await t.sb().from("package_moves").select("id").eq("package_code", rows[0].code);
  expect(data).toHaveLength(1);
  expect(await t.failed()).toEqual([]);
});

test("signal lost during the photo upload keeps the photo", async () => {
  const t = await load();
  cut = (_, u) => (u.includes("/storage/") && u.includes("package-photos") ? "before" : null);
  expect((await t.receive("Photo drop", null, 1, photo)).queued).toBe(true);
  cut = () => null;
  await t.k.syncOutbox();
  const rows = await t.rows("Photo drop");
  expect(rows).toHaveLength(1);
  expect(rows[0].photo_path).toBeTruthy();
  expect(await t.failed()).toEqual([]);
});

test("a server error while syncing keeps the receive and tries again", async () => {
  const t = await load();
  signal(false);
  await t.receive("Hiccup", null, 1, photo);
  signal(true);
  cut = (_, u) => (u.includes("/rest/") ? "503" : null);
  await t.k.syncOutbox();
  expect(t.o.pendingOps()).toHaveLength(1);
  cut = () => null;
  await t.k.syncOutbox();
  expect((await t.rows("Hiccup"))[0].photo_path).toBeTruthy();
  expect(await t.failed()).toEqual([]);
}, 30_000);

test("an old label scanned with no signal never takes a whole delivery", async () => {
  const t = await load();
  await t.receive("Split", "SPLITAA");
  await t.k.getPackage("SPLITAA");
  await t.sb().from("packages").update({ piece_count: 5 }).eq("code", "SPLITAA");
  signal(false);
  await t.k.checkOut("SPLITAA", "Dana", true);
  signal(true);
  await t.k.syncOutbox();
  const p = await t.k.getPackage("SPLITAA");
  expect(p!.pieces.map((x) => x.status)).toEqual(Array(5).fill("on_floor"));
  expect((await t.failed())[0]).toMatch(/^Old label/);
});

test("an unknown label with no signal is marked unconfirmed, then refused", async () => {
  const t = await load();
  signal(false);
  expect((await t.k.checkOut("GARBAGE99", "Dana", true)).queued?.known).toBe(false);
  await expect(t.k.checkOut("GARBAGE99", "Dana", true)).rejects.toThrow();
  signal(true);
  await t.k.syncOutbox();
  expect((await t.failed())[0]).toMatch(/isn't in Floorcast/);
});

test("a check-out whose answer was lost counts once, with no false conflict", async () => {
  const t = await load();
  await t.receive("CO", "COLOST");
  let n = 0;
  cut = (m, u) => (m === "PATCH" && u.includes("/packages") && !n++ ? "after" : null);
  await t.k.checkOut("COLOST", "Dana", true);
  cut = () => null;
  await t.k.syncOutbox();
  expect((await t.k.getPackage("COLOST"))!.checkedOutTo).toBe("Dana");
  expect(await t.failed()).toEqual([]);
});

test("someone else's check-out still wins", async () => {
  const t = await load();
  await t.receive("Race", "RACEAA");
  signal(false);
  await t.k.checkOut("RACEAA", "Dana", true);
  signal(true);
  await t.sb().from("packages").update({ status: "checked_out", checked_out_to: "Luis", checked_out_at: new Date().toISOString() }).eq("code", "RACEAA");
  await t.k.syncOutbox();
  expect((await t.k.getPackage("RACEAA"))!.checkedOutTo).toBe("Luis");
  expect((await t.failed())[0]).toMatch(/already checked out to Luis/);
  // Dana's undo must not put Luis's box back.
  await expect(t.k.undoCheckOut("RACEAA", "Dana")).rejects.toThrow();
  expect((await t.k.getPackage("RACEAA"))!.status).toBe("checked_out");
});

test("undo with no signal takes the scan back for good", async () => {
  const t = await load();
  await t.receive("Undo", "UNDOAA");
  signal(false);
  await t.k.checkOut("UNDOAA", "Dana", true);
  await t.k.undoCheckOut("UNDOAA", "Dana");
  signal(true);
  await t.k.syncOutbox();
  expect((await t.k.getPackage("UNDOAA"))!.status).toBe("on_floor");
});

test("undo of a scan that saved but got no answer puts the box back", async () => {
  const t = await load();
  await t.receive("Undo2", "UNDOBB");
  let n = 0;
  cut = (m, u) => (m === "PATCH" && u.includes("/packages") && !n++ ? "after" : null);
  await t.k.checkOut("UNDOBB", "Dana", true);
  cut = () => null;
  await t.k.undoCheckOut("UNDOBB", "Dana");
  expect(t.o.pendingOps()).toHaveLength(0);
  expect((await t.k.getPackage("UNDOBB"))!.status).toBe("on_floor");
});

test("a supplier barcode ending in -3 checks out that box, not a piece of another delivery", async () => {
  const t = await load();
  await t.receive("Supplier", "445566-3");
  await t.receive("Five", "445566", 5);
  expect((await t.k.checkOut("445566-3", "Dana", true)).jobName).toBe("Supplier");
  expect((await t.k.getPackage("445566"))!.pieces.every((x) => x.status === "on_floor")).toBe(true);
});

test("weak signal: a check-out gives up waiting, is kept, and the next one doesn't wait", async () => {
  const t = await load();
  await t.receive("Weak", "WEAKAA");
  await t.receive("Weak", "WEAKBB");
  vi.useFakeTimers();
  try {
    cut = () => "hang";
    const first = t.k.checkOut("WEAKAA", "Dana", true);
    await vi.advanceTimersByTimeAsync(8_100);
    expect((await first).queued).toBeTruthy();
    expect((await t.k.checkOut("WEAKBB", "Dana", true)).queued).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
  cut = () => null;
  await t.k.syncOutbox();
  expect((await t.k.getPackage("WEAKAA"))!.checkedOutTo).toBe("Dana");
  expect((await t.k.getPackage("WEAKBB"))!.checkedOutTo).toBe("Dana");
});
