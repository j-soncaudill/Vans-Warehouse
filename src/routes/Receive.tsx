import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ClipboardList } from "lucide-react";
import { PackageForm } from "@/components/PackageForm";
import { PhotoField } from "@/components/PhotoField";
import { Decode, DrawCheck } from "@/components/motion";
import { LabelSet } from "@/components/Sticker";
import { Button, btn, cx, errorText, toast } from "@/components/ui";
import { normalizeCode } from "@/lib/codes";
import { ExceptionLogForm } from "@/routes/ExceptionLog";
import { dockNoteForBox, dockPhotos, getDockReceipt, markDockReceived, type DockReceipt } from "@/lib/dock";
import { rememberName } from "@/lib/names";
import { emptyForm, type FormValues } from "@/lib/form";
import { notifyChanged } from "@/lib/live";
import { receivePackage, type Pkg } from "@/lib/packages";
import { loadPhotoDraft, savePhotoDraft, type CapturedPhoto } from "@/lib/photo";

const FORM_KEY = "vw.receive.form";

/** Each exception has its own half-done form, apart from the normal one, so they never mix. */
const scopeOf = (dock?: number) => (dock ? `.dock-${dock}` : "");

function loadForm(scope: string): FormValues {
  try {
    const raw = sessionStorage.getItem(FORM_KEY + scope);
    return raw ? { ...emptyForm(), ...(JSON.parse(raw) as Partial<FormValues>) } : emptyForm();
  } catch {
    return emptyForm();
  }
}

function saveForm(v: FormValues | null, scope: string) {
  try {
    if (v) sessionStorage.setItem(FORM_KEY + scope, JSON.stringify(v));
    else sessionStorage.removeItem(FORM_KEY + scope);
  } catch {
    /* ignore */
  }
}

/**
 * `dock`: receiving an exception log entry. Its photos and note fill in the form, and saving marks it received.
 * `log`: open on the exception log tab (from "Can't scan it?" on the Scan screen).
 */
export function ReceivePage({ code: incoming, dock, log }: { code?: string; dock?: number; log?: boolean }) {
  const navigate = useNavigate();
  const scope = scopeOf(dock);
  const [values, setValues] = useState<FormValues>(() => loadForm(scope));
  const [mode, setMode] = useState<"new" | "existing">(incoming ? "existing" : "new");
  const [existing, setExisting] = useState(incoming ? normalizeCode(incoming) : "");
  const [photo, setPhoto] = useState<CapturedPhoto | null>(() => loadPhotoDraft("box", scope));
  const [slip, setSlip] = useState<CapturedPhoto | null>(() => loadPhotoDraft("slip", scope));
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"new" | "log">(log && !dock ? "log" : "new");
  const [done, setDone] = useState<{ pkg: Pkg; warnings: string[] } | null>(null);
  const jobRef = useRef<HTMLDivElement>(null);
  const [fromDock, setFromDock] = useState<DockReceipt | null>(null);
  // Until the exception is in, saving would leave it on the waiting list.
  const [dockLoading, setDockLoading] = useState(Boolean(dock));

  useEffect(() => {
    if (!dock) return;
    let alive = true;
    void (async () => {
      try {
        const r = await getDockReceipt(dock);
        if (!alive) return;
        if (!r || r.status !== "waiting") {
          toast(r ? "That exception was already handled." : "That exception is gone.", "error");
          saveForm(null, scope);
          void navigate({ to: "/receive", search: {}, replace: true });
          return;
        }
        setFromDock(r);
        setDockLoading(false);
        const extra = dockNoteForBox(r);
        setValues((v) =>
          v.notes.includes(extra)
            ? v
            : {
                ...v,
                receivedBy: v.receivedBy || r.loggedBy,
                ...(r.slipPhotoPath ? { packingSlip: "yes" as const } : {}),
                notes: [v.notes.trim(), extra].filter(Boolean).join("\n"),
              },
        );
        const { box, slip } = await dockPhotos(r);
        if (!alive) return;
        // A photo retaken here before the page reloaded wins over the original.
        if (box && !loadPhotoDraft("box", scope)) {
          setPhoto(box);
          void savePhotoDraft(box, "box", scope);
        }
        if (slip && !loadPhotoDraft("slip", scope)) {
          setSlip(slip);
          void savePhotoDraft(slip, "slip", scope);
        }
        if (!box || (r.slipPhotoPath && !slip)) toast("Couldn't load the exception photos. Take them again if you need them.", "error");
      } catch (err) {
        if (alive) {
          setDockLoading(false);
          toast(errorText(err, "Could not load the exception."), "error");
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [dock]);

  useEffect(() => {
    if (incoming) {
      setMode("existing");
      setExisting(normalizeCode(incoming));
    }
  }, [incoming]);

  useEffect(() => saveForm(values, scope), [values, scope]);

  const patch = (p: Partial<FormValues>) => setValues((v) => ({ ...v, ...p }));

  function focusJob() {
    jobRef.current?.querySelector<HTMLInputElement>("#f-job")?.focus();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!values.jobName.trim()) {
      toast("Job is required.", "error");
      focusJob();
      return;
    }
    if (mode === "existing" && !existing.trim()) {
      toast("No code on this box. Use a new code.", "error");
      return;
    }
    setBusy(true);
    try {
      const result = await receivePackage(values, mode === "existing" ? existing : null, photo, slip);
      if (dock) {
        await markDockReceived(dock, result.pkg.code).catch(() =>
          toast("Saved, but the exception is still listed. Close it from the floor list.", "error"),
        );
        setFromDock(null);
      }
      notifyChanged();
      rememberName(values.receivedBy);
      saveForm(null, scope);
      await savePhotoDraft(null, "box", scope);
      await savePhotoDraft(null, "slip", scope);
      setDone(result);
      window.scrollTo(0, 0);
      for (const w of result.warnings) toast(w, "error");
      if (result.queued) toast("No signal: saved on this phone. It syncs by itself when you're back online.");
    } catch (err) {
      toast(errorText(err, "Receive failed."), "error");
    } finally {
      setBusy(false);
    }
  }

  /** `sameTruck`: the next job off the same delivery keeps who brought it, who signed, and where it went. */
  function reset(sameTruck = false) {
    setDone(null);
    // During a legacy sweep the next box is usually legacy too, from the same spot.
    setValues((v) => (v.legacy ? { ...emptyForm(), legacy: true, legacyMonth: v.legacyMonth, location: v.location } : { ...emptyForm(), ...(sameTruck ? { vendor: v.vendor, deliveredBy: v.deliveredBy, receivedBy: v.receivedBy, location: v.location } : {}) }));
    window.scrollTo(0, 0);
    setPhoto(null);
    setSlip(null);
    setMode("new");
    setExisting("");
    void navigate({ to: "/receive", search: {} });
  }

  if (done) {
    const { pkg } = done;
    return (
      <>
        <div className="mb-4 flex items-center gap-3">
          <DrawCheck className="size-8 shrink-0 text-cyan drop-shadow-[0_0_10px_rgb(45_174_196/0.6)]" />
          <div>
            <h1 className="m-0 text-[26px] leading-tight font-semibold tracking-[-0.03em]"><span className="grad-title"><Decode text="On the floor" ms={420} /></span></h1>
            <p className="mt-1 text-[15px] text-dim">
              {pkg.jobName} · <Decode text={pkg.code} className="code text-cyan" />
              {pkg.lastLocation ? <span className="block text-[13px] text-faint">at {pkg.lastLocation.toLowerCase()}</span> : null}
            </p>
          </div>
        </div>
        <p className="mb-3 text-[13px] text-faint">{pkg.pieces.length > 1 ? `${pkg.pieces.length} pieces, each with its own label` : "put this label on the box"}</p>
        <LabelSet pkg={pkg} print />
        <div className="mt-4 flex flex-col gap-3">
          {!pkg.legacy && (values.vendor.trim() || values.deliveredBy.trim() || values.receivedBy.trim()) ? (
            <Button big variant="primary" onClick={() => reset(true)}>
              Same truck, next job
            </Button>
          ) : null}
          <Button big onClick={() => reset()}>
            Receive another
          </Button>
          <Link to="/p/$code" params={{ code: pkg.code }} className={btn("ghost")}>
            Open this entry
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <div role="tablist" aria-label="What are you logging?" className="mb-5 grid grid-cols-2 gap-1 rounded-[14px] border border-line bg-panel p-1">
        {(
          [
            ["new", "New delivery"],
            ["log", "Exception log"],
          ] as const
        ).map(([t, text]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cx(
              "vw-press min-h-12 rounded-[10px] text-[16px] font-semibold",
              tab === t ? "grad-cyan text-cyan-ink" : "text-dim active:bg-raised",
            )}
          >
            {text}
          </button>
        ))}
      </div>
      {tab === "log" ? (
        <ExceptionLogForm />
      ) : (
        <>
          {fromDock ? (
            <p className="-mt-1 mb-4 flex items-center gap-2 text-[14px] text-dim">
              <ClipboardList className="size-4 shrink-0 text-cyan" /> From exception log · {fromDock.loggedBy}
            </p>
          ) : null}
          <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-6">
            {mode === "existing" && existing ? (
              <div className="-mb-2 flex items-center justify-between gap-3 rounded-[var(--radius-box)] border border-line bg-panel px-3.5 py-2.5">
                <span className="code text-[16px] text-cyan">{existing}</span>
                <button
                  type="button"
                  onClick={() => {
                    setMode("new");
                    setExisting("");
                  }}
                  className="vw-press font-mono text-[13px] text-dim lowercase"
                >
                  use new code
                </button>
              </div>
            ) : null}

            <div ref={jobRef}>
              <PackageForm values={values} onChange={patch} withLocation />
            </div>

            <PhotoField draft={scope} kind="box" photo={photo} onChange={setPhoto} />
            <PhotoField draft={scope} kind="slip" photo={slip} onChange={setSlip} />

            <Button big variant="primary" type="submit" disabled={busy || dockLoading || !values.location.trim()}>
              {busy ? "Saving…" : dockLoading ? "Loading the exception…" : values.pieces > 1 ? `Receive ${values.pieces} pieces to floor` : "Receive to floor"}
            </Button>
          </form>
        </>
      )}
    </>
  );
}
