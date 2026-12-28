import { useState, type ReactNode } from "react";
import { PhotoField } from "@/components/PhotoField";
import { Brand } from "@/components/Shell";
import { DrawCheck } from "@/components/motion";
import { Button, Field, cx, errorText, toast, useOnline } from "@/components/ui";
import { DOCK_NOTE_MAX, EXCEPTION_REASONS, logDockReceipt, type ExceptionReason } from "@/lib/dock";
import { notifyChanged } from "@/lib/live";
import { type CapturedPhoto } from "@/lib/photo";
import { isConfigured } from "@/lib/supabase";

/** The name typed last time on this phone, so regulars don't retype it. */
const NAME_KEY = "floorcast.exceptionName";
const savedName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
};

/**
 * The exception log form: anything that couldn't go through the scanner.
 * Name, what happened, an item photo, a note, and a packing slip photo if
 * there is one. It lands in the admins' list at the top of the floor screen.
 * Used by the standalone page (/log) and the Receive tab in the app.
 * `heading` shows above the fields, but not on the "Logged" screen.
 */
export function ExceptionLogForm({ heading }: { heading?: ReactNode }) {
  const online = useOnline();
  const [name, setName] = useState(savedName);
  const [reason, setReason] = useState<ExceptionReason | null>(null);
  const [box, setBox] = useState<CapturedPhoto | null>(null);
  const [slip, setSlip] = useState<CapturedPhoto | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const ready = name.trim() && reason && box && note.trim();

  async function submit() {
    if (!ready) return;
    setBusy(true);
    try {
      await logDockReceipt({ loggedBy: name, note, box, slip, reason });
      try {
        localStorage.setItem(NAME_KEY, name.trim());
      } catch {
        /* private browsing: they'll type it again next time */
      }
      notifyChanged();
      setDone(true);
      window.scrollTo(0, 0);
    } catch (err) {
      toast(errorText(err, "Could not save it. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }

  function another() {
    setDone(false);
    setReason(null);
    setBox(null);
    setSlip(null);
    setNote("");
  }

  if (done) {
    return (
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <DrawCheck className="size-8 shrink-0 text-cyan drop-shadow-[0_0_10px_rgb(45_174_196/0.6)]" />
          <h1 className="m-0 text-[26px] leading-tight font-semibold tracking-[-0.03em]">
            <span className="grad-title">Logged. Thanks.</span>
          </h1>
        </div>
        <p className="m-0 text-[15px] text-dim">Leave the item where it is. An admin will take it from here.</p>
        <Button big variant="primary" onClick={another}>
          Log another
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {heading}

      <Field label="Your name" htmlFor="ex-name" hint="required">
        <input
          id="ex-name"
          className="field text-[16px]"
          autoComplete="name"
          autoCapitalize="words"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>

      <Field label="What happened" hint="required">
        <div role="radiogroup" aria-label="What happened" className="grid grid-cols-2 gap-2">
          {EXCEPTION_REASONS.map(([key, text]) => {
            const on = reason === key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setReason(key)}
                className={cx(
                  "vw-press min-h-12 rounded-[12px] border px-3 text-[15px] font-semibold",
                  on ? "grad-cyan border-transparent text-white shadow-[0_0_18px_rgb(45_174_196/0.35)]" : "border-line bg-panel text-ink",
                )}
              >
                {text}
              </button>
            );
          })}
        </div>
      </Field>

      <PhotoField kind="box" label="photo of the item *" photo={box} onChange={setBox} />

      <Field label="Note" htmlFor="ex-note" hint="required">
        <textarea
          id="ex-note"
          className="field min-h-24 text-[16px] leading-snug"
          maxLength={DOCK_NOTE_MAX}
          placeholder="Job name, PO, who it's for, where you put it…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>

      <PhotoField kind="slip" label="packing slip photo (if there is one)" photo={slip} onChange={setSlip} />

      {!online ? <p className="m-0 text-[13px] text-danger">No signal. Move closer to the Wi‑Fi and try again.</p> : null}
      <Button big variant="primary" disabled={!ready || busy || !online} onClick={() => void submit()}>
        {busy ? "Saving…" : "Log it"}
      </Button>
    </div>
  );
}

/**
 * The exception log on its own: what the QR poster by the scanner opens.
 * No PIN, no role, no app around it.
 */
export function ExceptionLogPage() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-[max(env(safe-area-inset-top),24px)] pb-10">
      <Brand large />
      <div className="mt-8 flex flex-1 flex-col">
        {!isConfigured() ? (
          <p className="text-[16px] text-danger">This page isn't connected. Tell Jason.</p>
        ) : (
          <ExceptionLogForm
            heading={
              <div>
                <h1 className="m-0 text-[28px] leading-tight font-semibold tracking-[-0.03em]">
                  <span className="grad-title">Exception log</span>
                </h1>
                <p className="mt-1.5 mb-0 text-[15px] text-dim">Can't scan it? Log it here.</p>
              </div>
            }
          />
        )}
      </div>
    </div>
  );
}
