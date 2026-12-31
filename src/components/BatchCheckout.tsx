import { useState } from "react";
import { LocationPicker } from "@/components/LocationPicker";
import { NameField } from "@/components/NameField";
import { rememberName } from "@/lib/names";
import { Check, X } from "lucide-react";
import { Button, Overlay, errorText, toast } from "@/components/ui";
import { notifyChanged } from "@/lib/live";
import { checkOutMany, moveMany, type BatchResult, type Pkg } from "@/lib/packages";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A box, a piece, or a delivery with `boxes` pieces still here. */
export type BatchItem = Pick<Pkg, "code" | "jobName"> & { boxes?: number };

/** One name, several boxes: checks them out, or with `move` marks them all in one place. Shows what was skipped (already out, removed) instead of overwriting it. */
export function BatchCheckoutSheet({
  pkgs: chosen,
  move = false,
  onCancel,
  onDone,
}: {
  pkgs: BatchItem[];
  move?: boolean;
  onCancel: () => void;
  onDone: (result: BatchResult) => void;
}) {
  // As picked when this opened. The list behind it refreshes, and a box just checked out counts 0 boxes here.
  const [pkgs] = useState(chosen);
  const [who, setWho] = useState("");
  const [to, setTo] = useState("");
  const title = move ? "Move" : "Check out";
  const ready = who.trim() && pkgs.length && (!move || to.trim());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<BatchResult | null>(null);

  const total = pkgs.reduce((n, p) => n + (p.boxes ?? 1), 0);
  const skipped = new Set(result?.skipped.map((s) => s.code));
  const taken = pkgs.reduce((n, p) => n + (skipped.has(p.code) ? 0 : (p.boxes ?? 1)), 0);

  async function run() {
    setBusy(true);
    try {
      rememberName(who);
      const r = move ? await moveMany(pkgs, to, who, setProgress) : await checkOutMany(pkgs, who, setProgress);
      notifyChanged();
      setResult(r);
      if (!r.skipped.length) {
        toast(move ? `${plural(total, "box", "boxes")} marked at ${to.trim()}.` : `Checked out ${plural(total, "box", "boxes")} to ${who.trim()}.`);
        onDone(r);
      }
    } catch (err) {
      toast(errorText(err, move ? "Move failed." : "Check out failed."), "error");
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <Overlay title={title} onClose={() => onDone(result)} closeLabel="Done">
        <div className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]">
          <h2 className="font-sans text-[26px] leading-tight font-bold tracking-[-0.02em]">
            {plural(taken, "box", "boxes")} {move ? "moved" : "checked out"}
            {result.skipped.length ? `, ${result.skipped.length} skipped` : ""}
          </h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {result.done.map((p) => (
              <li key={p.code} className="flex items-center gap-2 border-b border-hair py-2 text-[14px]">
                <Check aria-hidden className="size-4 text-cyan" strokeWidth={2.6} />
                <span className="min-w-0 flex-1 truncate">{p.jobName}</span>
                <span className="code text-[13px] text-cyan">{p.code}</span>
              </li>
            ))}
            {result.skipped.map((p) => (
              <li key={p.code} className="flex items-center gap-2 border-b border-hair py-2 text-[14px]">
                <X aria-hidden className="size-4 text-danger" strokeWidth={2.6} />
                <span className="min-w-0 flex-1">
                  {p.jobName} <span className="text-danger">· {p.reason}</span>
                </span>
                <span className="code text-[13px] text-dim">{p.code}</span>
              </li>
            ))}
          </ul>
          <Button big variant="primary" onClick={() => onDone(result)}>
            Done
          </Button>
        </div>
      </Overlay>
    );
  }

  return (
    <Overlay title={title} onClose={onCancel} closeLabel="Cancel">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void run();
        }}
        className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <p className="text-[15px] text-dim">{plural(total, "box", "boxes")}</p>
        <ul className="m-0 flex max-h-[30vh] shrink-0 list-none flex-col overflow-y-auto p-0">
          {pkgs.map((p) => (
            <li key={p.code} className="flex items-center gap-2 border-b border-hair py-1.5 text-[14px]">
              <span className="min-w-0 flex-1 truncate">{p.jobName}</span>
              {(p.boxes ?? 1) > 1 ? <span className="shrink-0 text-[13px] text-amber">all {p.boxes} pieces</span> : null}
              <span className="code text-[13px] text-cyan">{p.code}</span>
            </li>
          ))}
        </ul>
        {move ? (
          <>
            <h2 className="m-0 font-sans text-[28px] leading-tight font-bold tracking-[-0.02em]">Moved to:</h2>
            <LocationPicker id="batch-to" value={to} onChange={setTo} />
          </>
        ) : null}
        <label htmlFor="batch-by" className="font-sans text-[28px] leading-tight font-bold tracking-[-0.02em]">
          {move ? "Moved by:" : "Checked out by:"}
        </label>
        <NameField id="batch-by" autoFocus={!move} value={who} onChange={setWho} />
        <Button big variant="primary" type="submit" disabled={busy || !ready}>
          {busy ? `${move ? "Moving" : "Checking out"} ${progress} of ${pkgs.length}…` : `${title} ${plural(total, "box", "boxes")}`}
        </Button>
      </form>
    </Overlay>
  );
}
