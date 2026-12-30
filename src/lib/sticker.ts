import QRCode from "qrcode";
import { BARCODES_BUCKET, sb } from "@/lib/supabase";
import vansText from "@/assets/vans-text-white.png";
import { flames } from "@/lib/badgeArt";
import { labelPdf, toBits, type LabelPage } from "@/lib/labelPdf";
import type { Pkg } from "@/lib/packages";
import { isMulti, itemName, pieceCode } from "@/lib/pieces";
import { monthYear } from "@/lib/time";

const PAPER = "#ffffff";
const INK = "#000000";

export function stickerPath(code: string) {
  return `${code}.png`;
}

/**
 * 4×3 label (1200×900, 300 dpi like the shop's label printer), black and white for the label printer, all in the
 * app's Geist Mono. A black rail down the left carries the VANS lettering and
 * the received date. On the right: the job name across the top, the item's name under it if it has one, a large QR
 * code (about 1¾ in, so a phone reads it from arm's length) with the box code
 * under it, then "3 of 7", PO and PM when the box has them, and the Vans flame filling
 * the space below. No 1D barcode.
 */
export type StickerInfo = {
  code: string;
  jobName: string;
  poNumber?: string | null;
  pm?: string | null;
  receivedAt?: string | null;
  legacy?: boolean;
  arrivalUnknown?: boolean;
  /** "3 of 7". Left off boxes received before piece labels: nobody said how many there are. */
  piece?: { n: number; of: number } | null;
  /** What's in this box: "Condenser". Blank when it wasn't named. */
  item?: string | null;
};

/** The label for each box of an entry: one, or one per piece, each with its own code. */
export function labelsFor(p: Pkg): StickerInfo[] {
  if (isMulti(p)) return p.pieces.map((x) => ({ ...p, code: pieceCode(p.code, x.n), piece: { n: x.n, of: p.pieces.length }, item: itemName(p, x.n) }));
  return [{ ...p, piece: p.pieceCount === 1 ? { n: 1, of: 1 } : null, item: itemName(p, null) }];
}

const MONO = "'Geist Mono', ui-monospace, Menlo, Consolas, monospace";

let lettering: Promise<HTMLImageElement> | null = null;
function loadLettering() {
  lettering ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load the VANS lettering."));
    img.src = vansText;
  });
  return lettering;
}

/** The received date as the rail shows it: "rcvd 12/9/26", or the legacy guess. */
function railDate({ receivedAt, legacy, arrivalUnknown }: StickerInfo): string {
  const day = receivedAt ? new Date(receivedAt) : new Date();
  if (legacy) return arrivalUnknown ? "legacy · date unknown" : `legacy · ~${monthYear(day.toISOString()).toLowerCase()}`;
  return `rcvd ${day.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" })}`;
}

/** Text that fits the width: shrinks to `min`, then ends in an ellipsis. */
function fitText(g: CanvasRenderingContext2D, text: string, weight: number, max: number, min: number, width: number): string {
  let size = max;
  for (; size > min; size -= 1) {
    g.font = `${weight} ${size}px ${MONO}`;
    if (g.measureText(text).width <= width) return text;
  }
  g.font = `${weight} ${min}px ${MONO}`;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return t === text ? t : `${t.trimEnd()}…`;
}

export async function renderSticker(info: StickerInfo): Promise<Blob> {
  const { code, jobName } = info;
  // Laid out on a 600×450 grid (150 px per inch), drawn at 1200×900 (300 dpi).
  const W = 600;
  const H = 450;
  const K = 1200 / W;
  const fonts = document.fonts;
  await Promise.all([fonts?.load(`700 32px ${MONO}`), fonts?.load(`500 14px ${MONO}`)].map((p) => p?.catch(() => undefined)));
  const img = await loadLettering().catch(() => null);

  const c = document.createElement("canvas");
  c.width = W * K;
  c.height = H * K;
  const g = c.getContext("2d");
  if (!g) throw new Error("Could not draw the sticker.");
  g.scale(K, K);
  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);

  // ---------------------------------------------------------------- the rail
  const RAIL = 86;
  g.fillStyle = INK;
  g.fillRect(0, 0, RAIL, H);
  g.save();
  g.translate(RAIL / 2, 22 + 80);
  g.rotate(-Math.PI / 2);
  if (img) g.drawImage(img, -80, -21, 160, 42);
  else {
    g.fillStyle = PAPER;
    g.font = `700 40px ${MONO}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("VANS", 0, 0);
  }
  g.restore();
  g.save();
  g.translate(RAIL / 2, H - 22);
  g.rotate(-Math.PI / 2);
  g.fillStyle = PAPER;
  g.textAlign = "left";
  g.textBaseline = "middle";
  // Bold and large: thin white strokes on black fill in on a thermal printer.
  g.fillText(fitText(g, railDate(info), 700, 22, 15, H - 22 - 22 - 160 - 20), 0, 1);
  g.restore();

  // ---------------------------------------------------------------- job name
  const LEFT = RAIL + 24;
  const RIGHT = W - 24;
  g.fillStyle = INK;
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  const job = fitText(g, jobName.trim() || "-", 700, 32, 22, RIGHT - LEFT);
  g.fillText(job, LEFT, 51);

  // ---------------------------------------------------------------- item name
  // One line, or two for a long one ("2in copper elbow 90, long radius…").
  let shift = 0;
  const item = info.item?.trim();
  if (item) {
    const width = RIGHT - LEFT;
    g.font = `700 24px ${MONO}`;
    if (g.measureText(item).width <= width) {
      g.fillText(fitText(g, item, 700, 32, 24, width), LEFT, 51 + 38);
      shift = 38;
    } else {
      let cut = item.length;
      while (cut > 1 && g.measureText(item.slice(0, cut)).width > width) cut -= 1;
      const space = item.lastIndexOf(" ", cut);
      if (space > cut / 2) cut = space;
      g.fillText(item.slice(0, cut).trimEnd(), LEFT, 51 + 31);
      g.fillText(fitText(g, item.slice(cut).trimStart(), 700, 24, 20, width), LEFT, 51 + 31 + 28);
      shift = 60;
    }
  }

  // ---------------------------------------------------------------- QR + code
  // High error correction so a scuffed or creased label still scans.
  const QR = shift > 40 ? 254 : 262;
  const qx = LEFT - 10;
  const qy = 71 + shift;
  const qr = document.createElement("canvas");
  await QRCode.toCanvas(qr, code, { width: Math.round(QR * K), margin: 2, color: { dark: INK, light: PAPER }, errorCorrectionLevel: "Q" });
  g.imageSmoothingEnabled = false;
  g.drawImage(qr, qx, qy, QR, QR);
  g.imageSmoothingEnabled = true;
  g.textAlign = "center";
  g.fillText(fitText(g, code, 700, 22, 16, QR), qx + QR / 2, qy + QR + 22);

  // ---------------------------------------------------------------- PO, PM, flame
  const colX = qx + QR + 18;
  const colW = RIGHT - colX;
  let y = qy + 10;
  if (info.piece) {
    // The one thing to read from across the aisle: white on black, like the rail.
    const h = 58;
    g.fillStyle = INK;
    g.fillRect(colX, y, colW, h);
    g.fillStyle = PAPER;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(fitText(g, `${info.piece.n} of ${info.piece.of}`, 700, 42, 26, colW - 16), colX + colW / 2, y + h / 2 + 2);
    g.textBaseline = "alphabetic";
    g.fillStyle = INK;
    y += h + 16;
  }
  g.textAlign = "left";
  for (const [label, value] of [
    ["po", info.poNumber],
    ["pm", info.pm],
  ] as const) {
    const v = value?.trim();
    if (!v) continue;
    g.font = `500 14px ${MONO}`;
    g.fillText(label, colX, y + 13);
    g.fillText(fitText(g, v, 700, 28, 16, colW), colX, y + 13 + 2 + 28);
    y += 53 + 18;
  }
  // The flame sits centred in whatever room is left below.
  const bottom = H - 20;
  const room = bottom - y;
  const fh = Math.min(168, room - 8);
  if (fh > 40) {
    // flames() draws the 176×290 mark with its top left at (x, y).
    const fw = (176 / 290) * fh;
    flames(g, colX + (colW - fw) / 2, y + (room - fh) / 2, fh, (path) => {
      g.fillStyle = INK;
      g.fill(path);
    });
  }

  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save the sticker."))), "image/png"),
  );
}

export async function uploadSticker(info: StickerInfo): Promise<string | null> {
  const code = info.code;
  try {
    const blob = await renderSticker(info);
    const path = stickerPath(code);
    const { error } = await sb()
      .storage.from(BARCODES_BUCKET)
      .upload(path, blob, { upsert: true, contentType: "image/png", cacheControl: "60" });
    return error ? null : path;
  } catch {
    return null;
  }
}

/**
 * The shop's Brother TD-4550 feeds 76 × 101 mm labels upright. Anything that
 * goes to the printer is the label turned a quarter turn (rail along the top),
 * so it has the label's own shape: sent sideways, iOS shrank it to the label's
 * width and left wide white bands above and below.
 */
export const LABEL_PAGE = { w: "76mm", h: "101mm" };

/** Share sheet on phones (Print / Save Image), download elsewhere. The image is upright, ready to print. */
export async function saveSticker(info: StickerInfo): Promise<"shared" | "downloaded" | "cancelled"> {
  const { code, jobName } = info;
  const blob = await uprightLabel(await renderSticker(info));
  const file = new File([blob], `${code}.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `${jobName} ${code}` });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "cancelled";
    }
  }
  downloadBlob(blob, `${code}.png`);
  return "downloaded";
}

/**
 * Phones: the same share sheet as Save (its Print prints just the label).
 * Printing the web page itself on iPhone gave several blank pages.
 * Computers: the browser's print, one 76 × 101 mm page.
 */
export async function printSticker(info: StickerInfo): Promise<void> {
  const blob = await uprightLabel(await renderSticker(info));
  const file = new File([blob], `${info.code}.png`, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `${info.jobName} ${info.code}` });
      return;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
    }
  }
  await printLabel(blob, info.code, LABEL_PAGE);
}

/** One print file: `copies[i]` of `infos[i]`, each on its own label. */
export async function labelSetPdf(infos: StickerInfo[], copies: number[], cache?: Map<string, LabelPage>): Promise<Blob> {
  const pages: LabelPage[] = [];
  for (const info of infos) {
    const hit = cache?.get(info.code);
    if (hit) {
      pages.push(hit);
      continue;
    }
    const c = await uprightCanvas(await renderSticker(info));
    const page = { width: c.width, height: c.height, bits: toBits(c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data, c.width, c.height) };
    cache?.set(info.code, page);
    pages.push(page);
  }
  return labelPdf(pages, copies);
}

/** Phones: the share sheet (its Print prints every page). Computers: opens to print, or saves. */
export async function shareLabelSet(pdf: Blob, name: string, kind: "save" | "print"): Promise<"shared" | "downloaded" | "opened" | "cancelled"> {
  const file = new File([pdf], `${name}-labels.pdf`, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `${name} labels` });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "cancelled";
    }
  }
  if (kind === "print") {
    const url = URL.createObjectURL(pdf);
    window.setTimeout(() => URL.revokeObjectURL(url), 300_000);
    if (window.open(url, "_blank")) return "opened";
  }
  downloadBlob(pdf, file.name);
  return "downloaded";
}

/** The landscape label turned 90° clockwise (the rail ends up along the top). */
async function uprightCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement("canvas");
  c.width = bmp.height;
  c.height = bmp.width;
  const g = c.getContext("2d");
  if (!g) throw new Error("Could not turn the sticker.");
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

async function uprightLabel(blob: Blob): Promise<Blob> {
  const c = await uprightCanvas(blob);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save the sticker."))), "image/png"));
}

/** Prints one label image and nothing else on the page: 4×3 in unless a size is given. */
export async function printLabel(blob: Blob, alt: string, size?: { w: string; h: string }): Promise<void> {
  const url = URL.createObjectURL(blob);
  // Another size than the 4×3 default in styles.css (e.g. 2½×3¾ in badges).
  const sizing = size ? document.createElement("style") : null;
  if (sizing && size) {
    sizing.textContent = `@media print { @page { size: ${size.w} ${size.h}; margin: 0; } #print-sticker img { width: ${size.w}; height: ${size.h}; object-fit: fill; } }`;
    document.head.appendChild(sizing);
  }
  const host = document.createElement("div");
  host.id = "print-sticker";
  const img = new Image();
  img.alt = alt;
  img.src = url;
  host.appendChild(img);
  document.body.appendChild(host);
  await img.decode().catch(() => undefined);
  const cleanup = () => {
    host.remove();
    sizing?.remove();
    URL.revokeObjectURL(url);
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  window.print();
  // Some mobile browsers never fire afterprint.
  window.setTimeout(cleanup, 60_000);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
