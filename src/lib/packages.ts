import { isPlausibleCode, mintCode, normalizeCode } from "@/lib/codes";
import { formToRow, type FormValues } from "@/lib/form";
import { cleanLocation, moveRow } from "@/lib/locations";
import { uploadPhoto, type CapturedPhoto } from "@/lib/photo";
import { labelsFor, stickerPath, uploadSticker } from "@/lib/sticker";
import { notifyChanged } from "@/lib/live";
import { clampPieces, cleanNames, isMulti, parsePiece, places, rollup, stateOf, withCheckout, withMove, type Piece } from "@/lib/pieces";
import * as offline from "@/lib/offline";
import type { CheckoutOp, MoveOp, Op, ReceiveOp } from "@/lib/offline";
import { BARCODES_BUCKET, allRows, isTableMissing, sb } from "@/lib/supabase";

export type PkgStatus = "on_floor" | "checked_out";

export type Pkg = {
  id: number;
  code: string;
  jobName: string;
  poNumber: string | null;
  vendor: string | null;
  deliveredBy: string | null;
  receivedBy: string | null;
  pm: string | null;
  packingSlip: boolean | null;
  quantities: string | null;
  damaged: boolean | null;
  colorTag: string | null;
  notes: string | null;
  status: PkgStatus;
  receivedAt: string;
  checkedOutTo: string | null;
  checkedOutAt: string | null;
  barcodePath: string | null;
  photoPath: string | null;
  thumbPath: string | null;
  lastLocation: string | null;
  locationAt: string | null;
  updatedAt: string | null;
  /** Here before Floorcast; receivedAt is approximate. */
  legacy: boolean;
  slipPhotoPath: string | null;
  slipThumbPath: string | null;
  /** Legacy box whose arrival nobody knows; receivedAt is just when it was logged. */
  arrivalUnknown: boolean;
  /** How many boxes came. Null = received before piece labels, so nobody said. */
  pieceCount: number | null;
  /** What each piece is, in order; null where nobody said. */
  pieceNames: Array<string | null> | null;
  /** One per box, for deliveries of two or more; otherwise empty. */
  pieces: Piece[];
};

export type PkgRow = {
  id: number;
  code: string;
  job_name: string;
  po_number: string | null;
  vendor: string | null;
  delivered_by: string | null;
  received_by: string | null;
  pm: string | null;
  packing_slip_received: boolean | null;
  quantities: string | null;
  damaged: boolean | null;
  color_tag: string | null;
  notes: string | null;
  status: string;
  received_at: string;
  checked_out_to: string | null;
  checked_out_at: string | null;
  barcode_path: string | null;
  photo_path: string | null;
  thumb_path: string | null;
  last_location: string | null;
  location_at: string | null;
  updated_at: string | null;
  legacy?: boolean | null;
  slip_photo_path?: string | null;
  slip_thumb_path?: string | null;
  arrival_unknown?: boolean | null;
  piece_count?: number | null;
  piece_names?: Array<string | null> | null;
  pieces?: Array<{ n: number; status: string; checked_out_to: string | null; checked_out_at: string | null; last_location: string | null; location_at: string | null }> | null;
};

const COLUMNS =
  "id, code, job_name, po_number, vendor, delivered_by, received_by, pm, packing_slip_received, quantities, damaged, color_tag, notes, status, received_at, checked_out_to, checked_out_at, barcode_path, photo_path, thumb_path, last_location, location_at, updated_at, legacy, slip_photo_path, slip_thumb_path, arrival_unknown, piece_count, piece_names, pieces:package_pieces(n, status, checked_out_to, checked_out_at, last_location, location_at)";

export function mapRow(r: PkgRow): Pkg {
  return rollup({
    id: Number(r.id),
    code: r.code,
    jobName: r.job_name,
    poNumber: r.po_number,
    vendor: r.vendor,
    deliveredBy: r.delivered_by,
    receivedBy: r.received_by,
    pm: r.pm,
    packingSlip: r.packing_slip_received,
    quantities: r.quantities,
    damaged: r.damaged,
    colorTag: r.color_tag,
    notes: r.notes,
    status: r.status === "checked_out" ? "checked_out" : "on_floor",
    receivedAt: r.received_at,
    checkedOutTo: r.checked_out_to,
    checkedOutAt: r.checked_out_at,
    barcodePath: r.barcode_path,
    photoPath: r.photo_path,
    thumbPath: r.thumb_path,
    lastLocation: r.last_location ?? null,
    locationAt: r.location_at ?? null,
    updatedAt: r.updated_at,
    legacy: r.legacy === true,
    slipPhotoPath: r.slip_photo_path ?? null,
    slipThumbPath: r.slip_thumb_path ?? null,
    arrivalUnknown: r.arrival_unknown === true,
    pieceCount: r.piece_count ?? null,
    pieceNames: r.piece_names ?? null,
    pieces: (r.pieces ?? [])
      .map((x) => ({
        n: Number(x.n),
        status: x.status === "checked_out" ? ("checked_out" as const) : ("on_floor" as const),
        checkedOutTo: x.checked_out_to,
        checkedOutAt: x.checked_out_at,
        lastLocation: x.last_location,
        locationAt: x.location_at,
      }))
      .sort((a, b) => a.n - b.n),
  });
}

/** The database is up but can't answer right now. Nothing is wrong with what was sent, so it's worth sending again. */
class ServerBusy extends Error {}

function fail(error: { message?: string; code?: string } | null, fallback: string): never {
  if (isTableMissing(error)) throw new Error("The database didn't answer the way it should. Nothing was saved. Ask an admin to check Supabase.");
  // Real refusals carry a code. No code (an error page), or one about connections and overload, passes.
  if (!offline.isNetworkError(error) && (!error?.code || /^(PGRST00|08|40|53|55|57|58|XX)/.test(error.code))) throw new ServerBusy(error?.message || fallback);
  throw new Error(error?.message || fallback);
}

/** Straight from the database, all of them, or an error. A backup must never quietly use a saved list. */
export async function fetchPackages(status: PkgStatus | "all"): Promise<Pkg[]> {
  const rows = await allRows<PkgRow>((from, to) => {
    let q = sb().from("packages").select(COLUMNS, { count: "exact" });
    if (status !== "all") q = q.eq("status", status);
    return q.order(status === "checked_out" ? "checked_out_at" : "received_at", { ascending: false }).order("id").range(from, to);
  });
  return rows.map(mapRow);
}

export async function listPackages(status: PkgStatus | "all"): Promise<Pkg[]> {
  await offline.loaded;
  // No signal: the list as this phone last saw it, plus anything done offline.
  const fallback = () => {
    const cached = offline.cachedList(status);
    if (cached) return cached;
    throw new Error("No signal, and this phone hasn't loaded the list yet.");
  };
  if (offline.isOffline()) return fallback();
  let list: Pkg[];
  try {
    list = await fetchPackages(status);
  } catch (error) {
    if (offline.isNetworkError(error)) return fallback();
    fail(error as { message?: string; code?: string }, "Could not load the list.");
  }
  offline.rememberList(status, list);
  return offline.withPending(list, status);
}

/** Every job name in the app, most recent first, once each (case-insensitive). For the Job field's suggestions. */
export async function listJobNames(): Promise<string[]> {
  await offline.loaded;
  const unique = (names: string[]) => {
    const seen = new Set<string>();
    return names.filter((n) => {
      const k = n.trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  const cached = () => {
    const list = offline.cachedList("all") ?? [...(offline.cachedList("on_floor") ?? []), ...(offline.cachedList("checked_out") ?? [])];
    return unique([...list].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).map((p) => p.jobName));
  };
  if (offline.isOffline()) return cached();
  const { data, error } = await sb().from("packages").select("job_name").order("received_at", { ascending: false }).limit(5000);
  if (error) return cached();
  return unique(((data ?? []) as Array<{ job_name: string }>).map((r) => r.job_name));
}

/** Straight from the server, no offline copy. Sync uses this to see what other phones did. */
async function fetchPackage(code: string): Promise<Pkg | null> {
  const { data, error } = await sb().from("packages").select(COLUMNS).eq("code", code).maybeSingle();
  if (error) fail(error, "Could not look up that code.");
  return data ? mapRow(data as PkgRow) : null;
}

/** The entry a label belongs to: its own code, or a piece of a delivery (VW-ABC123-3). */
async function fetchByLabel(code: string): Promise<Pkg | null> {
  const exact = await fetchPackage(code);
  if (exact) return exact;
  const ref = parsePiece(code);
  const parent = ref ? await fetchPackage(ref.parent) : null;
  return parent && ref && parent.pieces.some((x) => x.n === ref.n) ? parent : null;
}

/** A piece's label gives the whole delivery; stateOf(pkg, code) picks out that piece. */
export async function getPackage(raw: string): Promise<Pkg | null> {
  await offline.loaded;
  const code = normalizeCode(raw);
  const fallback = () => {
    const cached = offline.cachedGet(code);
    if (cached !== undefined) return cached;
    throw new Error("No signal, and this phone hasn't loaded the list yet.");
  };
  if (offline.isOffline()) return fallback();
  try {
    const pkg = await fetchByLabel(code);
    offline.rememberOne(pkg?.code ?? code, pkg);
    // A box received offline exists only on this phone until it syncs.
    return pkg ? (offline.withPending([pkg], "all")[0] ?? pkg) : (offline.cachedGet(code) ?? null);
  } catch (err) {
    if (offline.isNetworkError(err)) return fallback();
    throw err;
  }
}

async function update(code: string, patch: Record<string, unknown>, guard?: PkgStatus, singleOnly = false, heldBy?: string): Promise<Pkg | null> {
  let q = sb().from("packages").update(patch).eq("code", code);
  if (guard) q = q.eq("status", guard);
  if (singleOnly) q = q.or("piece_count.is.null,piece_count.eq.1");
  if (heldBy) q = q.eq("checked_out_to", heldBy);
  const { data, error } = await q.select(COLUMNS).maybeSingle();
  if (error) fail(error, "Could not save.");
  return data ? settled(mapRow(data as PkgRow)) : null;
}

/** A save answers with the pieces as they were before it. With several pieces, look again. */
async function settled(pkg: Pkg): Promise<Pkg> {
  return (pkg.pieceCount ?? 1) > 1 || pkg.pieces.length ? ((await fetchPackage(pkg.code)) ?? pkg) : pkg;
}

/** Changes one piece, if it's still in the state expected. False when it isn't (or there's no such piece). */
async function updatePiece(ref: { parent: string; n: number }, patch: Record<string, unknown>, guard?: PkgStatus, heldBy?: string): Promise<boolean> {
  let q = sb().from("package_pieces").update(patch).eq("package_code", ref.parent).eq("n", ref.n);
  if (guard) q = q.eq("status", guard);
  if (heldBy) q = q.eq("checked_out_to", heldBy);
  const { data, error } = await q.select("n");
  if (error) fail(error, "Could not save.");
  return (data ?? []).length > 0;
}

/** After a piece saved. The save already counts, so losing signal here must not queue it again. */
async function afterPiece(ref: { parent: string; n: number }, local: () => Pkg | null | undefined): Promise<Pkg> {
  const pkg = (await fetchPackage(ref.parent).catch(() => null)) ?? local();
  if (!pkg) throw new Error("Saved, but the entry could not be loaded.");
  offline.rememberOne(pkg.code, pkg);
  return pkg;
}

/** A label like VW-ABC123-3 only ever belongs to a delivery that has that piece. */
const isPieceLabel = (code: string) => /^VW-[A-Z0-9]{6}-\d{1,2}$/.test(code);

/** The piece a label means, unless a supplier's own barcode just happens to end in -3. */
async function pieceRef(code: string) {
  const ref = parsePiece(code);
  return ref && (isPieceLabel(code) || !(await fetchPackage(code))) ? ref : null;
}

export type ReceiveResult = { pkg: Pkg; warnings: string[]; queued?: boolean };

class DuplicateCode extends Error {
  constructor(code: string) {
    super(`${code} is already in the warehouse.`);
  }
}

/**
 * existingCode: the code already on the box (scanned or typed).
 * Leave it empty to mint a new VW- code.
 */
export async function receivePackage(
  values: FormValues,
  existingCode: string | null,
  photo: CapturedPhoto | null,
  slip: CapturedPhoto | null = null,
): Promise<ReceiveResult> {
  const row = formToRow(values);
  const location = cleanLocation(values.location);
  if (!location) throw new Error("Pick where it is, or type the location under Other.");
  let code: string;
  if (existingCode) {
    code = normalizeCode(existingCode);
    if (!isPlausibleCode(code)) throw new Error("That barcode does not look valid. Use letters, numbers, dot, dash.");
    if (isPieceLabel(code)) throw new Error("That label is one piece of another delivery. Use a new code for this box.");
    if (await getPackage(code).catch(() => null)) throw new Error(`${code} is already in the warehouse. Scan it to open it.`);
  } else {
    code = mintCode();
    for (let i = 0; i < 8 && (await getPackage(code).catch(() => null)); i += 1) code = mintCode();
  }
  const queue = async (unsure = false): Promise<ReceiveResult> => {
    const op: ReceiveOp = { unsure, kind: "receive", id: offline.newOpId(), at: new Date().toISOString(), code, jobName: row.job_name, values: { ...values, location }, existing: !!existingCode, photo, slip };
    await offline.enqueue(op);
    return { pkg: offline.pendingPkg(op), warnings: [], queued: true };
  };
  if (offline.isOffline()) return queue();
  try {
    return await receiveNow(values, code, photo, slip);
  } catch (err) {
    // It may have saved before the signal went. Syncing checks, and finishes what's left.
    if (offline.isNetworkError(err)) return queue(true);
    throw err;
  }
}

/** The actual receive. `at` is when it happened (an offline receive syncs with its own time). */
async function receiveNow(values: FormValues, code: string, photo: CapturedPhoto | null, slip: CapturedPhoto | null, at?: string): Promise<ReceiveResult> {
  const row = formToRow(values);
  const location = cleanLocation(values.location)!;
  const when = at ?? new Date().toISOString();
  const { data, error } = await sb()
    .from("packages")
    .insert({ ...(at && !("received_at" in row) ? { received_at: at } : {}), ...row, code, status: "on_floor", piece_count: clampPieces(values.pieces), piece_names: cleanNames(values.pieceNames, clampPieces(values.pieces)), last_location: location, location_at: when })
    .select(COLUMNS)
    .single();
  if (error) {
    if (error.code === "23505") throw new DuplicateCode(code);
    fail(error, "Receive failed.");
  }
  return finishReceive(await settled(mapRow(data as PkgRow)), values, photo, slip, at);
}

/** History, label and photos for an entry that's in. With `resume`, only what isn't there yet. */
async function finishReceive(pkg: Pkg, values: FormValues, photo: CapturedPhoto | null, slip: CapturedPhoto | null, at?: string, resume = false): Promise<ReceiveResult> {
  const code = pkg.code;
  const row = formToRow(values);
  const location = cleanLocation(values.location)!;
  const warnings: string[] = [];
  const logged = resume ? await sb().from("package_moves").select("id").eq("package_code", code).limit(1) : null;
  if (logged?.error) fail(logged.error, "Could not check the history.");
  if (!logged?.data?.length) {
    const moved = await sb().from("package_moves").insert({ ...moveRow(code, null, location, row.received_by), ...(at ? { moved_at: at } : {}) });
    if (moved.error) warnings.push("The location was saved, but its history entry was not.");
  }
  const patch: Record<string, unknown> = {};

  // Piece labels are drawn when they're needed; only a single box keeps a file.
  if (!isMulti(pkg) && !pkg.barcodePath) {
    const barcodePath = await uploadSticker(labelsFor(pkg)[0]);
    if (barcodePath) patch.barcode_path = barcodePath;
    else warnings.push("Sticker file did not upload. You can still save or print it.");
  }

  // A photo cut off by the signal isn't lost: the whole receive is kept and finished later.
  if (photo && !pkg.photoPath) {
    try {
      const paths = await uploadPhoto(code, photo);
      patch.photo_path = paths.photoPath;
      patch.thumb_path = paths.thumbPath;
    } catch (err) {
      if (offline.isNetworkError(err)) throw err;
      warnings.push(err instanceof Error ? err.message : "Photo did not upload.");
    }
  }
  if (slip && !pkg.slipPhotoPath) {
    try {
      const paths = await uploadPhoto(code, slip, "slip");
      patch.slip_photo_path = paths.photoPath;
      patch.slip_thumb_path = paths.thumbPath;
    } catch (err) {
      if (offline.isNetworkError(err)) throw err;
      warnings.push(err instanceof Error ? `Packing slip: ${err.message}` : "Packing slip photo did not upload.");
    }
  }
  if (Object.keys(patch).length) pkg = (await update(code, patch)) ?? pkg;
  return { pkg, warnings };
}

export async function editPackage(code: string, values: FormValues): Promise<Pkg> {
  const before = await getPackage(code);
  const pkg = await update(code, formToRow(values), "on_floor");
  if (!pkg) throw new Error("It was checked out or removed. Reload and try again.");
  // The sticker shows the job, PO, PM and received date, so redraw it when any of them changes.
  const shown = (p: Pkg) => [p.jobName, p.poNumber, p.pm, p.legacy, p.receivedAt, p.arrivalUnknown].join("|");
  if (before && !isMulti(pkg) && shown(before) !== shown(pkg)) {
    await uploadSticker(labelsFor(pkg)[0]);
  }
  return pkg;
}

/**
 * Splits an entry into pieces, corrects the count, or names the items. New
 * pieces start where the entry is. The database refuses to drop a piece that's checked out.
 */
export async function setPieces(code: string, count: number | null, names: string[]): Promise<Pkg> {
  // A null count is left alone: nobody has said how many an older entry is.
  const n = clampPieces(count ?? 1);
  const pkg = await update(code, { ...(count === null ? {} : { piece_count: n }), piece_names: cleanNames(names, n), ...(n > 1 ? { barcode_path: null } : {}) }, "on_floor");
  if (!pkg) throw new Error("It was checked out or removed. Reload and try again.");
  if (n > 1) {
    await sb().storage.from(BARCODES_BUCKET).remove([stickerPath(code)]).catch(() => undefined);
    return pkg;
  }
  const path = await uploadSticker(labelsFor(pkg)[0]);
  return path ? ((await update(code, { barcode_path: path })) ?? pkg) : pkg;
}

/** New photo replaces the old one. Allowed only while the box is on the floor. */
export async function replacePhoto(code: string, photo: CapturedPhoto): Promise<Pkg> {
  const current = await getPackage(code);
  if (!current) throw new Error("That package is gone.");
  if (current.status !== "on_floor") throw new Error("Photos are locked after checkout.");
  const paths = await uploadPhoto(code, photo);
  const pkg = await update(code, { photo_path: paths.photoPath, thumb_path: paths.thumbPath }, "on_floor");
  if (!pkg) throw new Error("Photos are locked after checkout.");
  return pkg;
}

/** Adds or replaces the packing slip photo (Administrators). Works on the floor or checked out. */
export async function replaceSlipPhoto(code: string, photo: CapturedPhoto): Promise<Pkg> {
  const paths = await uploadPhoto(code, photo, "slip");
  const pkg = await update(code, { slip_photo_path: paths.photoPath, slip_thumb_path: paths.thumbPath });
  if (!pkg) throw new Error("That package is gone.");
  return pkg;
}

/** A delivery's own code was scanned, but each box has its own label now. */
export class ScanThePiece extends Error {
  constructor(public pkg: Pkg) {
    super(`${pkg.pieces.length} separate pieces. Scan the label on each box.`);
  }
}

/** `queued`: saved on this phone, not sent yet. `known` is false when its list doesn't have that code. */
export type CheckedOut = Pkg & { queued?: { id: string; known: boolean } };

/**
 * `code` is a single box, one piece (VW-ABC123-3), or a whole delivery, which
 * takes every piece still here. With `scanned`, a whole delivery is refused:
 * an old label left on a box must not check out all of them.
 */
export async function checkOut(code: string, takenBy: string, scanned = false): Promise<CheckedOut> {
  const who = takenBy.trim().slice(0, 80);
  if (!who) throw new Error("Enter who it was checked out by.");
  const at = new Date().toISOString();
  const queue = async (unsure = false): Promise<CheckedOut> => {
    await offline.loaded;
    const cur = offline.cachedGet(code);
    if (cur && scanned && cur.code === code && isMulti(cur)) throw new ScanThePiece(cur);
    if (cur && stateOf(cur, code).status === "checked_out") throw new Error("Already checked out, or removed.");
    if (offline.pendingCheckout(code)) throw new Error("Already checked out, or removed.");
    const op: CheckoutOp = { kind: "checkout", id: offline.newOpId(), at, code, jobName: cur?.jobName ?? code, who, scanned, unsure };
    await offline.enqueue(op);
    const now = offline.cachedGet(code) ?? ({ code, jobName: code, pieces: [], pieceNames: null, status: "checked_out", checkedOutTo: who, checkedOutAt: at } as unknown as Pkg);
    return { ...now, queued: { id: op.id, known: !!cur } };
  };
  if (offline.isOffline() || offline.isWeak()) return queue();
  try {
    const patch = { status: "checked_out", checked_out_to: who, checked_out_at: at };
    const ref = await pieceRef(code);
    if (ref && (await updatePiece(ref, patch, "on_floor"))) {
      return await afterPiece(ref, () => {
        const cur = offline.cachedGet(code);
        return cur ? withCheckout(cur, ref.n, who, patch.checked_out_at) : cur;
      });
    }
    const pkg = await update(code, patch, "on_floor", scanned);
    if (pkg) return pkg;
    const now = scanned ? await fetchPackage(code) : null;
    if (now && isMulti(now)) throw new ScanThePiece(now);
    throw new Error("Already checked out, or removed.");
  } catch (err) {
    if (offline.isNetworkError(err)) return queue(true);
    throw err;
  }
}

export type BatchResult = { done: Pkg[]; skipped: Array<{ code: string; jobName: string; reason: string }> };

/** Checks several boxes out to one person. Boxes someone else already took are skipped, not overwritten. */
export async function checkOutMany(pkgs: Array<Pick<Pkg, "code" | "jobName">>, takenBy: string, onEach?: (done: number) => void): Promise<BatchResult> {
  const who = takenBy.trim().slice(0, 80);
  if (!who) throw new Error("Enter who it was checked out by.");
  const result: BatchResult = { done: [], skipped: [] };
  let n = 0;
  for (const p of pkgs) {
    try {
      result.done.push(await checkOut(p.code, who));
    } catch {
      const now = await getPackage(p.code).catch(() => null);
      const st = now ? stateOf(now, p.code) : null;
      const reason = !st ? "removed" : st.status === "checked_out" ? `already out to ${st.checkedOutTo ?? "someone"}` : "did not save";
      result.skipped.push({ code: p.code, jobName: p.jobName, reason });
    }
    onEach?.((n += 1));
  }
  return result;
}

/** Moves several boxes to one place, a few at a time. Ones already there count as done. */
export async function moveMany(pkgs: Array<Pick<Pkg, "code" | "jobName">>, to: string, movedBy: string, onEach?: (done: number) => void): Promise<BatchResult> {
  const place = cleanLocation(to);
  if (!place) throw new Error("Pick where they went, or type it under Other.");
  if (!movedBy.trim()) throw new Error("Enter who moved them.");
  const result: BatchResult = { done: [], skipped: [] };
  let n = 0;
  const left = [...pkgs];
  const run = async () => {
    for (let p = left.shift(); p; p = left.shift()) {
      const skip = (reason: string) => result.skipped.push({ code: p!.code, jobName: p!.jobName, reason });
      try {
        const now = await getPackage(p.code);
        const at = now && (now.code === p.code ? places(now) : [stateOf(now, p.code).lastLocation]);
        if (!now) skip("removed");
        // Taken by someone since it was picked: moving it would say it's here.
        else if (stateOf(now, p.code).status === "checked_out") skip(`out to ${stateOf(now, p.code).checkedOutTo ?? "someone"}`);
        else result.done.push(at?.length === 1 && at[0] === place ? now : await movePackage(p.code, place, movedBy));
      } catch {
        skip("did not save");
      }
      onEach?.((n += 1));
    }
  };
  await Promise.all([run(), run(), run(), run()]);
  return result;
}

/** Records where a box, one piece, or everything still here is now, plus a history entry. Works on the floor or checked out. */
export async function movePackage(code: string, to: string, movedBy: string): Promise<Pkg> {
  const place = cleanLocation(to);
  const who = movedBy.trim().slice(0, 80);
  if (!place) throw new Error("Pick where it went, or type it under Other.");
  if (!who) throw new Error("Enter who moved it.");
  const current = await getPackage(code);
  if (!current) throw new Error("That package is gone.");
  const from = stateOf(current, code).lastLocation;
  const already = current.code === code && isMulti(current) ? places(current).length === 1 && from === place : from === place;
  if (already) throw new Error(`It's already marked at ${place}.`);
  const queue = async () => {
    const op: MoveOp = { kind: "move", id: offline.newOpId(), at: new Date().toISOString(), code, jobName: current.jobName, from, to: place, by: who };
    await offline.enqueue(op);
    return offline.cachedGet(code) ?? withMove(current, stateOf(current, code).n, place, op.at);
  };
  if (offline.isOffline()) return queue();
  try {
    return await moveNow(code, from, place, who);
  } catch (err) {
    if (offline.isNetworkError(err)) return queue();
    throw err;
  }
}

/**
 * Records a move. With `at` (an offline move syncing later), the history keeps
 * the real time, and the box's place only changes if no newer move got there first.
 */
async function moveNow(code: string, from: string | null, place: string, who: string, at?: string): Promise<Pkg> {
  const when = at ?? new Date().toISOString();
  const target = await fetchByLabel(code);
  if (!target) throw new Error("That package is gone.");
  const n = stateOf(target, code).n;
  const { error } = await sb()
    .from("package_moves")
    .insert({ ...moveRow(target.code, from, place, who, n), ...(at ? { moved_at: at } : {}) });
  if (error) {
    if (offline.isNetworkError(error)) throw error;
    if (!(await fetchPackage(target.code))) throw new Error("That package is gone.");
    fail(error, "The move did not save.");
  }
  if (n !== null) {
    let pq = sb().from("package_pieces").update({ last_location: place, location_at: when }).eq("package_code", target.code).eq("n", n);
    if (at) pq = pq.or(`location_at.is.null,location_at.lt."${at}"`);
    const { error: pieceErr } = await pq;
    if (pieceErr) fail(pieceErr, "Could not save.");
    return afterPiece({ parent: target.code, n }, () => withMove(target, n, place, when));
  }
  let q = sb().from("packages").update({ last_location: place, location_at: when }).eq("code", code);
  if (at) q = q.or(`location_at.is.null,location_at.lt."${at}"`);
  const { data, error: upErr } = await q.select(COLUMNS).maybeSingle();
  if (upErr) fail(upErr, "Could not save.");
  const pkg = data ? await settled(mapRow(data as PkgRow)) : await fetchPackage(code);
  if (!pkg) throw new Error("That package is gone.");
  return pkg;
}

/**
 * Puts a box, one piece, or a whole delivery back. `by`: who brought it, for
 * the history. With `heldBy`, only if that person still has it.
 */
export async function returnToFloor(code: string, by: string | null, heldBy?: string): Promise<Pkg> {
  const patch = { status: "on_floor", returned_by: by?.trim().slice(0, 80) || null };
  const ref = await pieceRef(code);
  if (ref && (await updatePiece(ref, patch, "checked_out", heldBy))) return afterPiece(ref, () => offline.cachedGet(code));
  const pkg = await update(code, patch, "checked_out", false, heldBy);
  if (!pkg) throw new Error(heldBy ? "That one isn't checked out to you any more." : "Already on the floor, or removed.");
  return pkg;
}

/** Brought back, and where it was put. */
export async function bringBack(code: string, by: string, place: string): Promise<Pkg> {
  const pkg = await returnToFloor(code, by);
  const to = cleanLocation(place);
  if (!to || stateOf(pkg, code).lastLocation === to) return pkg;
  try {
    return await movePackage(code, to, by);
  } catch {
    throw new Error(`It's back on the floor, but the place didn't save. Tap Move and pick ${to}.`);
  }
}

/** Undo at the station. A scan that hasn't been sent is just taken back, so it works with no signal. */
export async function undoCheckOut(code: string, who: string): Promise<void> {
  if (syncing && offline.pendingCheckout(code)?.id === syncing) await syncRun;
  const op = offline.pendingCheckout(code);
  if (!op) return void (await returnToFloor(code, who, who));
  offline.drop(op.id);
  if (!op.unsure) return;
  try {
    // It was sent once without an answer. If it did save, put the box back for real.
    const now = await fetchByLabel(code);
    if (now && isOurs(now, op)) await returnToFloor(code, who, who);
  } catch (err) {
    await offline.enqueue(op);
    throw err;
  }
}

// ------------------------------------------------------------------ offline sync

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
let syncRun: Promise<number> | null = null;
/** The action being sent this moment. */
let syncing: string | null = null;

/** This check-out is already in the database: same person, same instant. Its answer just never arrived. */
function isOurs(now: Pkg, op: CheckoutOp): boolean {
  const same = (x: { status: PkgStatus; checkedOutTo: string | null; checkedOutAt: string | null }) =>
    x.status === "checked_out" && x.checkedOutTo === op.who && !!x.checkedOutAt && Date.parse(x.checkedOutAt) === Date.parse(op.at);
  const st = stateOf(now, op.code);
  return st.n === null && isMulti(now) ? now.pieces.some(same) : same(st);
}

/**
 * Sends everything done offline, oldest first. Another phone's change always wins:
 * a box already checked out stays with that person, a newer move keeps its place,
 * a code already received stays as received. Those land in "Couldn't sync".
 * Returns how many actions went through.
 */
export function syncOutbox(): Promise<number> {
  if (syncRun) return syncRun;
  syncRun = (async () => {
    await offline.loaded;
    if (offline.isOffline() || !offline.pendingOps().length) {
      syncRun = null;
      return 0;
    }
    offline.setSyncing(true);
    let done = 0;
    let retry = false;
    const held: string[] = [];
    try {
      for (const op of offline.pendingOps()) {
        if (!offline.pendingOps().some((o) => o.id === op.id)) continue; // dropped with a failed receive, or undone
        if (held.some((c) => op.code === c || parsePiece(op.code)?.parent === c)) continue; // waits for the one before it
        syncing = op.id;
        try {
          const failure = await syncOne(op);
          offline.finish(op, failure ?? undefined);
          if (failure && op.kind === "receive") offline.dropFollowers(op.code, `${op.code} was never received, so this didn't apply.`);
          if (!failure) done += 1;
        } catch (err) {
          if (offline.isNetworkError(err)) {
            // Signal is flaky (or only just came back): try again shortly. It may have got through.
            offline.markUnsure(op.id);
            retry = true;
            break;
          }
          // The database is having a moment. Keep it, and try again on the next round.
          if (err instanceof ServerBusy) {
            offline.markUnsure(op.id);
            held.push(op.code);
            continue;
          }
          offline.finish(op, err instanceof Error ? err.message : "Did not sync.", op.kind === "receive");
        }
      }
    } finally {
      syncing = null;
      offline.setSyncing(false);
      syncRun = null;
      notifyChanged();
      if (retry && !offline.isOffline()) window.setTimeout(() => void syncOutbox(), 3000);
    }
    return done;
  })();
  return syncRun;
}

/** One action. Returns a "Couldn't sync" message, or null when it went through. */
async function syncOne(op: Op): Promise<string | null> {
  if (op.kind === "receive") {
    try {
      const r = await receiveNow(op.values, op.code, op.photo, op.slip, op.at);
      offline.rememberOne(op.code, r.pkg);
      return null;
    } catch (err) {
      if (err instanceof DuplicateCode) {
        const other = await fetchPackage(op.code);
        // Not another box: ours, from the try that got no answer. Finish what's missing.
        if (other && op.unsure && (!op.existing || other.jobName === op.values.jobName.trim())) {
          const r = await finishReceive(other, op.values, op.photo, op.slip, op.at, true);
          offline.rememberOne(op.code, r.pkg);
          return null;
        }
        return op.existing
          ? `${op.code} was already received on another phone${other ? ` (${other.jobName})` : ""}.`
          : `${op.code} clashed with a box another phone received. Receive ${op.jobName} again and put the new sticker on it.`;
      }
      throw err;
    }
  }
  const now = await fetchByLabel(op.code);
  if (!now) return `${op.code} isn't in Floorcast: never received, or removed. Nothing changed.`;
  if (op.kind === "move") {
    const pkg = await moveNow(op.code, op.from, op.to, op.by, op.at);
    offline.rememberOne(pkg.code, pkg);
    return null;
  }
  // Check-out: first to sync wins.
  const st = stateOf(now, op.code);
  // Theirs already: this one's answer got lost, or they scanned it again once the signal was back.
  if (isOurs(now, op) || (st.status === "checked_out" && st.checkedOutTo === op.who)) {
    offline.rememberOne(now.code, now);
    return null;
  }
  if (op.scanned && st.n === null && isMulti(now)) return `Old label: ${now.jobName} is ${now.pieces.length} pieces now, so nothing was checked out to ${op.who}. Scan the numbered label on the box.`;
  if (st.status === "checked_out") return `${op.code} was already checked out to ${st.checkedOutTo ?? "someone"} at ${clock(st.checkedOutAt ?? op.at)}. Yours to ${op.who} wasn't applied.`;
  const patch = { status: "checked_out", checked_out_to: op.who, checked_out_at: op.at };
  const pkg =
    st.n === null
      ? await update(op.code, patch, "on_floor", op.scanned)
      : (await updatePiece({ parent: now.code, n: st.n }, patch, "on_floor"))
        ? await afterPiece({ parent: now.code, n: st.n }, () => withCheckout(now, st.n, op.who, op.at))
        : null;
  if (!pkg) {
    const again = await fetchByLabel(op.code);
    return `${op.code} was already checked out to ${(again && stateOf(again, op.code).checkedOutTo) ?? "someone"}. Yours to ${op.who} wasn't applied.`;
  }
  offline.rememberOne(pkg.code, pkg);
  return null;
}

/** Takes a box off every list. The database keeps a copy, and the photos stay, so it can be put back. */
export async function removePackage(code: string): Promise<void> {
  const { error } = await sb().from("packages").delete().eq("code", code);
  if (error) fail(error, "Could not remove it.");
}

export type Removed = { id: number; code: string; jobName: string; pieces: number; removedAt: string };

/** Removed boxes that can be put back, newest first. */
export async function listRemoved(): Promise<Removed[]> {
  const { data, error } = await sb().rpc("removed_packages");
  if (error) fail(error, "Could not load the removed boxes.");
  return ((data ?? []) as Array<{ id: number; code: string; job_name: string; pieces: number; removed_at: string }>).map((r) => ({ id: r.id, code: r.code, jobName: r.job_name, pieces: r.pieces, removedAt: r.removed_at }));
}

export async function putBack(id: number): Promise<void> {
  const { error } = await sb().rpc("put_back_package", { p_id: id });
  if (error) fail(error, "Could not put it back.");
}
