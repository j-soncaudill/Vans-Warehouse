/**
 * A print file of labels: one page per label, each exactly the size of the
 * shop's stock (76 × 101 mm), pure black and white like the badge file that
 * prints well on the Brother. Written by hand because it needs so little of
 * PDF: one 1-bit image per different label, and pages that show it.
 */
export type LabelPage = { width: number; height: number; bits: Uint8Array };

const PT = 72 / 25.4;
export const PAGE_W = Number((76 * PT).toFixed(2));
export const PAGE_H = Number((101 * PT).toFixed(2));

/** RGBA pixels → 1 bit each, rows padded to whole bytes. 1 = white. */
export function toBits(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const stride = Math.ceil(width / 8);
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if ((rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3 > 140) out[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== "function") return null; // older phones: bigger file, same print
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** `copies[i]` pages of `labels[i]`, in order. */
export async function labelPdf(labels: LabelPage[], copies: number[]): Promise<Blob> {
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const enc = new TextEncoder();
  const put = (d: string | Uint8Array) => {
    const b = typeof d === "string" ? enc.encode(d) : d;
    parts.push(b);
    size += b.length;
  };
  const obj = (id: number, head: string, stream?: Uint8Array) => {
    offsets[id] = size;
    put(`${id} 0 obj\n${head}\n`);
    if (stream) {
      put("stream\n");
      put(stream);
      put("\nendstream\n");
    }
    put("endobj\n");
  };

  // 1 catalog, 2 page list, then an image and its drawing per label, then the pages.
  const imageId = (i: number) => 3 + i * 2;
  const firstPage = 3 + labels.length * 2;
  const pages = labels.flatMap((_, i) => Array.from({ length: copies[i] ?? 0 }, () => i));
  put("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, p) => `${firstPage + p} 0 R`).join(" ")}] >>`);
  for (const [i, l] of labels.entries()) {
    const packed = await deflate(l.bits);
    const data = packed ?? l.bits;
    obj(
      imageId(i),
      `<< /Type /XObject /Subtype /Image /Width ${l.width} /Height ${l.height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Interpolate false${packed ? " /Filter /FlateDecode" : ""} /Length ${data.length} >>`,
      data,
    );
    const draw = enc.encode(`q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /L Do Q`);
    obj(imageId(i) + 1, `<< /Length ${draw.length} >>`, draw);
  }
  for (const [p, i] of pages.entries())
    obj(firstPage + p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /L ${imageId(i)} 0 R >> >> /Contents ${imageId(i) + 1} 0 R >>`);

  const start = size;
  const count = firstPage + pages.length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) put(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}
