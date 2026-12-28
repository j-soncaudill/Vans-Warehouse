import { dataUrlToBlob, photoUrl, uploadPhoto, type CapturedPhoto } from "@/lib/photo";
import { PHOTOS_BUCKET, sb } from "@/lib/supabase";

/**
 * Dock receipts: a delivery logged while no admin was around to receive it.
 * Office staff pick their name, photograph the box and the packing slip, and can
 * leave a note. An admin later receives it properly
 * (it becomes a box on the floor) or closes it.
 *
 * The exception log (/log, from the poster by the scanner) writes to the same
 * table: anything that couldn't go through the scanner, with a reason. Its
 * packing slip photo is optional.
 */
export type DockStatus = "waiting" | "received" | "closed";

/** What happened, as the exception log asks it. Older rows have none. */
export type ExceptionReason = "delivery" | "wont_scan" | "no_label" | "scanner_down" | "other";
const REASON_LABELS: ReadonlyArray<[ExceptionReason, string]> = [
  ["delivery", "New delivery"], // no longer offered (a delivery is "No label"); kept so any old entry still reads right
  ["wont_scan", "Label won't scan"],
  ["no_label", "No label"],
  ["scanner_down", "Scanner not working"],
  ["other", "Other"],
];
/** The choices the exception log offers. */
export const EXCEPTION_REASONS = REASON_LABELS.filter(([k]) => k !== "delivery");
export const reasonLabel = (r: ExceptionReason | null): string | null => REASON_LABELS.find(([k]) => k === r)?.[1] ?? null;

export type DockReceipt = {
  id: number;
  loggedBy: string;
  note: string | null;
  reason: ExceptionReason | null;
  photoPath: string;
  thumbPath: string;
  slipPhotoPath: string | null;
  slipThumbPath: string | null;
  status: DockStatus;
  packageCode: string | null;
  closedAt: string | null;
  createdAt: string;
};

type Row = {
  id: number;
  logged_by: string;
  note: string | null;
  reason?: string | null;
  photo_path: string;
  thumb_path: string;
  slip_photo_path: string | null;
  slip_thumb_path: string | null;
  status: string;
  package_code: string | null;
  closed_at: string | null;
  created_at: string;
};

const COLS = "id, logged_by, note, reason, photo_path, thumb_path, slip_photo_path, slip_thumb_path, status, package_code, closed_at, created_at";

const mapRow = (r: Row): DockReceipt => ({
  id: r.id,
  loggedBy: r.logged_by,
  note: r.note,
  reason: REASON_LABELS.some(([k]) => k === r.reason) ? (r.reason as ExceptionReason) : null,
  photoPath: r.photo_path,
  thumbPath: r.thumb_path,
  slipPhotoPath: r.slip_photo_path,
  slipThumbPath: r.slip_thumb_path,
  status: r.status === "received" || r.status === "closed" ? r.status : "waiting",
  packageCode: r.package_code,
  closedAt: r.closed_at,
  createdAt: r.created_at,
});

export const DOCK_NOTE_MAX = 500;

/**
 * Uploads the photos, then saves the receipt. Needs a signal: nothing is queued offline.
 * `reason` is only sent when given, so the in-app form keeps working on a
 * database that hasn't had update 009.
 */
export async function logDockReceipt(input: {
  loggedBy: string;
  note: string;
  box: CapturedPhoto;
  slip: CapturedPhoto | null;
  reason?: ExceptionReason;
}): Promise<DockReceipt> {
  const name = input.loggedBy.trim().slice(0, 80);
  if (!name) throw new Error("Enter your name.");
  const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const box = await uploadPhoto(`dock/${key}`, input.box);
  let slip: { photoPath: string; thumbPath: string } | null = null;
  if (input.slip) {
    try {
      slip = await uploadPhoto(`dock/${key}/slip`, input.slip);
    } catch (err) {
      await removeFiles([box.photoPath, box.thumbPath]);
      throw err;
    }
  }
  const note = input.note.trim().slice(0, DOCK_NOTE_MAX) || null;
  const { data, error } = await sb()
    .from("dock_receipts")
    .insert({
      logged_by: name,
      note,
      ...(input.reason ? { reason: input.reason } : {}),
      photo_path: box.photoPath,
      thumb_path: box.thumbPath,
      slip_photo_path: slip?.photoPath ?? null,
      slip_thumb_path: slip?.thumbPath ?? null,
    })
    .select(COLS)
    .single();
  if (error) {
    await removeFiles([box.photoPath, box.thumbPath, ...(slip ? [slip.photoPath, slip.thumbPath] : [])]);
    throw error;
  }
  return mapRow(data as Row);
}

async function removeFiles(paths: string[]) {
  try {
    await sb().storage.from(PHOTOS_BUCKET).remove(paths);
  } catch {
    /* leftover files are harmless */
  }
}

/** Waiting receipts, oldest first: the one that has sat longest gets handled first. */
export async function listWaitingDock(): Promise<DockReceipt[]> {
  const { data, error } = await sb().from("dock_receipts").select(COLS).eq("status", "waiting").order("created_at", { ascending: true });
  if (error) throw error;
  return (data as Row[]).map(mapRow);
}

export async function getDockReceipt(id: number): Promise<DockReceipt | null> {
  const { data, error } = await sb().from("dock_receipts").select(COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? mapRow(data as Row) : null;
}

/** Received: it became the box with this code. */
export async function markDockReceived(id: number, packageCode: string): Promise<void> {
  const { error } = await sb()
    .from("dock_receipts")
    .update({ status: "received", package_code: packageCode, closed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/** Closed without receiving (a duplicate, or it wasn't ours). The photos stay. */
export async function closeDockReceipt(id: number): Promise<void> {
  const { error } = await sb().from("dock_receipts").update({ status: "closed", closed_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

/** The receipt's two photos as captured photos, so the receive form can reuse them. */
export async function dockPhotos(r: DockReceipt): Promise<{ box: CapturedPhoto | null; slip: CapturedPhoto | null }> {
  const get = async (path: string | null): Promise<Blob | null> => {
    if (!path) return null;
    const url = photoUrl(path);
    if (!url) return null;
    try {
      if (url.startsWith("data:")) return dataUrlToBlob(url);
      const res = await fetch(url);
      return res.ok ? await res.blob() : null;
    } catch {
      return null;
    }
  };
  const [bf, bt, sf, st] = await Promise.all([get(r.photoPath), get(r.thumbPath), get(r.slipPhotoPath), get(r.slipThumbPath)]);
  return { box: bf && bt ? { full: bf, thumb: bt } : null, slip: sf && st ? { full: sf, thumb: st } : null };
}

/** What goes in the box's notes when it is received from a dock receipt. */
export function dockNoteForBox(r: DockReceipt): string {
  const when = new Date(r.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const head = r.reason ? `Exception log (${reasonLabel(r.reason)?.toLowerCase()}) ${when}.` : `Exception log ${when}.`;
  return [head, r.note?.trim()].filter(Boolean).join(" ");
}
