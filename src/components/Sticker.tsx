import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Printer } from "lucide-react";
import { Button, Stepper, cx, errorText, toast } from "@/components/ui";
import type { LabelPage } from "@/lib/labelPdf";
import type { Pkg } from "@/lib/packages";
import { pieceCode } from "@/lib/pieces";
import { DEMO_UI } from "@/lib/supabase";
import { labelSetPdf, labelsFor, printSticker, renderSticker, saveSticker, shareLabelSet, type StickerInfo } from "@/lib/sticker";

/**
 * On-screen preview is the exact PNG that gets saved or printed.
 * `print`: the sticker feeds out top to bottom, like a label printer.
 */
export function StickerPreview({ info, print }: { info: StickerInfo; print?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    renderSticker(info)
      .then((blob) => {
        if (!alive) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => setUrl(null));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [info.code, info.jobName, info.poNumber, info.pm, info.receivedAt, info.legacy, info.arrivalUnknown, info.piece?.n, info.piece?.of, info.item]);
  return (
    <div className={cx("relative overflow-hidden rounded-[12px] border border-line", print ? "bg-panel" : "bg-white")}>
      {url ? (
        <>
          <img src={url} alt={`Sticker ${info.code}`} className={cx("block aspect-[4/3] w-full bg-white", print && "vw-print")} />
          {print ? <span aria-hidden className="vw-print-head" /> : null}
        </>
      ) : (
        <div className="aspect-[4/3] w-full" />
      )}
    </div>
  );
}

const MAX_COPIES = 9;

/**
 * An entry's labels, ready to print together. Each box has its own number of
 * copies: a big one can wear three while the rest get one, and 0 skips a box
 * when only some need reprinting. `only` starts with just that piece.
 */
export function LabelSet({ pkg, print, only }: { pkg: Pkg; print?: boolean; only?: number | null }) {
  const labels = useMemo(() => labelsFor(pkg), [pkg]);
  const multi = labels.length > 1;
  const [copies, setCopies] = useState<Record<string, number>>({});
  const start = (l: StickerInfo) => (only && l.piece && l.piece.n !== only ? 0 : 1);
  const of = (l: StickerInfo) => copies[l.code] ?? start(l);
  const [shown, setShown] = useState(only && multi ? pieceCode(pkg.code, only) : labels[0].code);
  const current = labels.find((l) => l.code === shown) ?? labels[0];
  const set = (l: StickerInfo, n: number) => {
    setShown(l.code);
    setCopies((c) => ({ ...c, [l.code]: Math.max(multi ? 0 : 1, Math.min(MAX_COPIES, n)) }));
  };
  const setAll = (n: number) => setCopies(Object.fromEntries(labels.map((l) => [l.code, n])));

  const picked = labels.filter((l) => of(l) > 0);
  const total = picked.reduce((n, l) => n + of(l), 0);

  // The print file is made ahead of the tap: phones only open the share sheet right after one.
  const look = labels.map((l) => [l.code, l.jobName, l.poNumber, l.pm, l.receivedAt, l.legacy, l.arrivalUnknown, l.piece?.of, l.item].join("|")).join("\n");
  const cache = useRef({ look: "", pages: new Map<string, LabelPage>() });
  const want = `${look}#${picked.map((l) => `${l.code}x${of(l)}`).join(",")}`;
  const [file, setFile] = useState<{ want: string; pdf: Blob } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (total < 2 || DEMO_UI) return;
    let alive = true;
    setFailed(false);
    if (cache.current.look !== look) cache.current = { look, pages: new Map() };
    const t = window.setTimeout(() => {
      labelSetPdf(picked, picked.map(of), cache.current.pages).then(
        (pdf) => alive && setFile({ want, pdf }),
        () => alive && setFailed(true),
      );
    }, 200);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);

  const [busy, setBusy] = useState(false);
  const ready = total === 1 || (total > 1 && file?.want === want);
  async function run(kind: "save" | "print") {
    setBusy(true);
    try {
      if (total === 1) {
        if (kind === "print") await printSticker(picked[0]);
        else if ((await saveSticker(picked[0])) === "downloaded") toast("Label saved to downloads.");
      } else if (file && (await shareLabelSet(file.pdf, pkg.code, kind)) === "downloaded") toast("Labels saved to downloads.");
    } catch (err) {
      toast(errorText(err, "Could not make the labels."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <StickerPreview info={current} print={print} />
      {multi ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] text-dim">copies of each label</span>
            <span className="flex gap-2">
              {([["1 each", 1], ["clear", 0]] as const).map(([text, n]) => (
                <button key={text} type="button" onClick={() => setAll(n)} className="vw-press min-h-10 rounded-[8px] border border-line bg-panel px-3 text-[13px] text-dim">
                  {text}
                </button>
              ))}
            </span>
          </div>
          <ul className="m-0 flex max-h-[46vh] list-none flex-col overflow-y-auto rounded-[12px] border border-line bg-panel p-0">
            {labels.map((l) => (
              <li key={l.code} className={cx("flex items-center gap-2 border-b border-hair py-1.5 pr-1.5 pl-3.5 last:border-b-0", l.code === current.code && "bg-cyan/[0.07]")}>
                <button type="button" onClick={() => setShown(l.code)} aria-label={`Show label ${l.piece?.n} of ${l.piece?.of}`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left">
                  <span className={cx("text-[15px] font-semibold", of(l) ? "text-white" : "text-faint")}>
                    {l.piece?.n} of {l.piece?.of}
                  </span>
                  {l.item ? <span className="w-full truncate text-[13px] text-dim">{l.item}</span> : null}
                </button>
                <Stepper label={`copies of label ${l.piece?.n}`} value={of(l)} min={0} max={MAX_COPIES} onChange={(n) => set(l, n)} />
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] text-dim">copies</span>
          <Stepper label="copies" value={of(labels[0])} min={1} max={MAX_COPIES} onChange={(n) => set(labels[0], n)} />
        </div>
      )}
      {DEMO_UI ? (
        <p className="rounded-[var(--radius-box)] border border-dashed border-line px-4 py-3 text-[13px] text-dim">Save and Print work on the live site. This preview blocks downloads and printing.</p>
      ) : (
        <>
          {failed ? <p className="m-0 text-[13px] text-danger">Could not make the labels. Change a count to try again.</p> : null}
          <div className="grid grid-cols-[1fr_2fr] gap-2">
            <Button big disabled={!ready || busy} onClick={() => void run("save")}>
              <Download className="size-[18px]" /> Save
            </Button>
            <Button big variant="primary" disabled={!ready || busy} onClick={() => void run("print")}>
              <Printer className="size-[18px]" /> {total > 1 && !ready && !failed ? "Getting ready…" : total === 1 ? "Print label" : `Print ${total} labels`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
