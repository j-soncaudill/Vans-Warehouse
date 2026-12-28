import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ClipboardList, PackageCheck, X } from "lucide-react";
import { PhotoViewer } from "@/components/PhotoCamera";
import { Button, Confirm, btn, errorText, toast } from "@/components/ui";
import { closeDockReceipt, listWaitingDock, reasonLabel, type DockReceipt } from "@/lib/dock";
import { notifyChanged, useLiveQuery } from "@/lib/live";
import { photoUrl } from "@/lib/photo";
import { useIsAdmin } from "@/lib/role";
import { ago } from "@/lib/time";

// ------------------------------------------------------------------ admin side

/**
 * Waiting exception log entries (the database calls them dock receipts), at
 * the top of the floor list for admins. Nothing at all when there are none
 * (or before the database update is run). The form itself is in ExceptionLog.tsx.
 */
export function DockWaiting() {
  const admin = useIsAdmin();
  // An error (no signal, or the database update not run yet) just hides it.
  const { data } = useLiveQuery("dock:waiting", () => (admin ? listWaitingDock() : Promise.resolve([])));
  const [open, setOpen] = useState(true);
  if (!admin || !data?.length) return null;
  return (
    <section aria-label="Exception log" className="mb-5 rounded-[14px] border border-cyan/35 bg-cyan/[0.06] p-3">
      <button type="button" onClick={() => setOpen((o) => !o)} className="vw-press flex w-full items-center justify-between gap-3 text-left">
        <span className="flex items-center gap-2.5">
          <ClipboardList className="size-5 text-cyan" />
          <span className="text-[16px] font-semibold text-ink">
            Exception log · {data.length} waiting
          </span>
        </span>
        <span className="font-mono text-[12px] text-cyan lowercase">{open ? "hide" : "show"}</span>
      </button>
      {open ? (
        <div className="mt-3 flex flex-col gap-3">
          {data.map((r) => (
            <DockCard key={r.id} r={r} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function DockCard({ r }: { r: DockReceipt }) {
  const [view, setView] = useState<{ src: string; alt: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const thumbs: Array<[string, string, string]> = [[r.thumbPath, r.photoPath, "Package"]];
  if (r.slipThumbPath && r.slipPhotoPath) thumbs.push([r.slipThumbPath, r.slipPhotoPath, "Packing slip"]);
  const reason = reasonLabel(r.reason);
  async function close() {
    setBusy(true);
    try {
      await closeDockReceipt(r.id);
      notifyChanged();
      toast("Exception closed.");
    } catch (err) {
      toast(errorText(err, "Could not close it."), "error");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }
  return (
    <article className="rounded-[12px] border border-line bg-panel p-3">
      <div className="flex gap-3">
        {thumbs.map(([thumb, full, alt]) => {
          const src = photoUrl(thumb);
          return (
            <button
              key={alt}
              type="button"
              aria-label={`View ${alt.toLowerCase()} photo`}
              onClick={() => {
                const big = photoUrl(full);
                if (big) setView({ src: big, alt });
              }}
              className="vw-press flex flex-col items-center gap-1"
            >
              {src ? <img src={src} alt={alt} className="size-20 rounded-[8px] border border-line object-cover" /> : <span className="size-20 rounded-[8px] border border-line" />}
              <span className="text-[11px] text-faint">{alt.toLowerCase()}</span>
            </button>
          );
        })}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[15px] font-semibold text-ink">{r.loggedBy}</span>
          <span className="text-[13px] text-dim">
            {reason ? <span className="text-cyan">{reason.toLowerCase()} · </span> : null}
            {ago(r.createdAt)}
          </span>
          {r.note ? <p className="m-0 line-clamp-3 text-[13px] leading-snug text-ink">“{r.note}”</p> : null}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
        <Link to="/receive" search={{ dock: r.id }} className={btn("primary")}>
          <PackageCheck className="size-[18px]" /> Receive
        </Link>
        <Button variant="ghost" aria-label="Close without receiving" disabled={busy} onClick={() => setConfirm(true)} className="w-auto px-4">
          <X className="size-[18px]" />
        </Button>
      </div>
      {view ? <PhotoViewer src={view.src} alt={view.alt} onClose={() => setView(null)} /> : null}
      {confirm ? (
        <Confirm
          title="Close this exception?"
          body="Use this once it's sorted out, or for a duplicate or something that wasn't ours. It won't become a box on the floor."
          confirmLabel="Close it"
          busy={busy}
          onConfirm={() => void close()}
          onCancel={() => setConfirm(false)}
        />
      ) : null}
    </article>
  );
}
