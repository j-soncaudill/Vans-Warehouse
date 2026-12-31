import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { NameField } from "@/components/NameField";
import { rememberName } from "@/lib/names";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowRight, Boxes, Camera, Check, FileText, MapPin, Pencil, Trash2, Undo2 } from "lucide-react";
import { LocationPicker } from "@/components/LocationPicker";
import { ColorChip, DamageChip, LegacyChip } from "@/components/Package";
import { PackageForm } from "@/components/PackageForm";
import { PhotoCamera, PhotoViewer } from "@/components/PhotoCamera";
import { ItemNames } from "@/components/ItemNames";
import { LabelSet } from "@/components/Sticker";
import { BackButton, Button, Confirm, Overlay, Stepper, btn, cx, errorText, toast } from "@/components/ui";
import { normalizeCode } from "@/lib/codes";
import { formFromPkg, type FormValues } from "@/lib/form";
import { notifyChanged, useLiveQuery } from "@/lib/live";
import { listHistory, ranges } from "@/lib/history";
import { checkOut, checkOutMany, editPackage, getPackage, movePackage, removePackage, replacePhoto, replaceSlipPhoto, bringBack, setPieces, type Pkg } from "@/lib/packages";
import { MAX_PIECES, cleanNames, isMulti, itemName, pieceCode, pieceTitle, piecesHere, piecesOut, places, stateOf, takers } from "@/lib/pieces";
import { photoUrl, type CapturedPhoto } from "@/lib/photo";
import { ago, receivedText, stamp } from "@/lib/time";
import { useIsAdmin } from "@/lib/role";
import { Decode } from "@/components/motion";

function Row({ label, value }: { label: string; value: ReactNode }) {
  if (value == null || value === "") return null;
  return (
    <div className="grid grid-cols-[124px_minmax(0,1fr)] gap-3 border-b border-hair py-2.5">
      <dt className="text-[13px] text-dim lowercase">{label}</dt>
      <dd className="text-[14px] break-words whitespace-pre-wrap">{value}</dd>
    </div>
  );
}

const yn = (v: boolean | null) => (v == null ? "—" : v ? "yes" : <span className="text-danger">no</span>);

export function DetailPage({ code: rawCode }: { code: string }) {
  const code = normalizeCode(rawCode);
  const { data: pkg, error, loading, reload } = useLiveQuery(`pkg:${code}`, () => getPackage(code));

  if (loading && pkg === undefined) return <p className="py-10 text-center text-[15px] text-dim">Loading…</p>;
  if (error && !pkg)
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[15px]">{error}</p>
        <Button onClick={reload}>Try again</Button>
      </div>
    );
  if (!pkg)
    return (
      <div className="flex flex-col gap-4">
        <h1 className="font-sans text-[28px] font-bold tracking-[-0.02em]">Not in the warehouse</h1>
        <p className="text-[15px] text-dim">
          <span className="code text-ink">{code}</span> not found.
        </p>
        <Link to="/receive" search={{ code }} className={btn("primary", true)}>
          Receive {code}
        </Link>
        <Link to="/" className={btn("ghost")}>
          Back to floor
        </Link>
      </div>
    );
  // A piece's label (VW-ABC123-3) opens the whole delivery with that piece ticked.
  return <Entry pkg={pkg} focus={stateOf(pkg, code).n} />;
}

function Entry({ pkg, focus }: { pkg: Pkg; focus: number | null }) {
  const navigate = useNavigate();
  const router = useRouter();
  const onFloor = pkg.status === "on_floor";
  const admin = useIsAdmin();
  const multi = isMulti(pkg);
  const here = piecesHere(pkg);
  const [ticked, setTicked] = useState<Set<number>>(() => new Set(focus ? [focus] : []));
  // Only pieces still here can be picked; another phone may have just taken one.
  const picked = here.filter((x) => ticked.has(x.n));
  const some = multi && picked.length > 0 && picked.length < here.length;
  const nPicked = picked.length || here.length;
  // Everything ticked (or the piece whose label was scanned) is out. Say who has it; never fall back to "all".
  const gone = multi && !picked.length ? pkg.pieces.filter((x) => ticked.has(x.n)) : [];
  // What the open sheet is about, fixed when it opens. Null = the whole delivery, chosen on purpose.
  const [picks, setPicks] = useState<number[] | null>(null);
  const openSheet = (open: (v: boolean) => void) => {
    setPicks(multi && picked.length ? picked.map((x) => x.n) : null);
    open(true);
  };
  const [splitting, setSplitting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormValues>(() => formFromPkg(pkg));
  const [busy, setBusy] = useState(false);
  const [checkout, setCheckout] = useState(false);
  const [moving, setMoving] = useState(false);
  const history = useLiveQuery(`history:${pkg.code}`, () => listHistory(pkg.code));
  // Bringing back one piece (its number), or everything that's out.
  const [returning, setReturning] = useState<number | "all" | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [camera, setCamera] = useState(false);
  const [viewer, setViewer] = useState(false);
  const [slipCamera, setSlipCamera] = useState(false);
  const [slipViewer, setSlipViewer] = useState(false);
  const slipFull = photoUrl(pkg.slipPhotoPath);
  const slipThumb = photoUrl(pkg.slipThumbPath);
  const [imgBroken, setImgBroken] = useState(false);
  const full = photoUrl(pkg.photoPath);

  useEffect(() => {
    if (!editing) setForm(formFromPkg(pkg));
  }, [pkg, editing]);
  useEffect(() => setImgBroken(false), [pkg.photoPath]);

  async function act<T>(fn: () => Promise<T>, ok: string) {
    setBusy(true);
    try {
      await fn();
      notifyChanged();
      if (ok) toast(ok);
      return true;
    } catch (err) {
      toast(errorText(err, "That did not save."), "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** The pieces picked when the sheet opened, or with none picked the whole delivery. Someone taking a piece meanwhile never widens it. */
  async function takeOut(who: string) {
    if (!picks) return checkOut(pkg.code, who);
    const r = await checkOutMany(picks.map((n) => ({ code: pieceCode(pkg.code, n), jobName: [`piece ${n}`, itemName(pkg, n)].filter(Boolean).join(" ") })), who);
    if (r.skipped.length) throw new Error(r.skipped.map((s) => `${s.jobName}: ${s.reason}`).join(", "));
  }
  async function moveTo(to: string, who: string) {
    if (!picks) return movePackage(pkg.code, to, who);
    const still = here.filter((x) => picks.includes(x.n));
    if (!still.length) throw new Error("Someone just checked that out. Nothing was moved.");
    await Promise.all(still.filter((x) => x.lastLocation !== to).map((x) => movePackage(pieceCode(pkg.code, x.n), to, who)));
  }
  const pickNames = (picks ?? []).map((n) => itemName(pkg, n)).filter(Boolean).join(", ");
  const which = picks ? `${picks.length === 1 ? "piece" : "pieces"} ${picks.join(", ")} of ${pkg.pieces.length}${pickNames ? ` · ${pickNames}` : ""}` : multi ? `all ${here.length} pieces here` : itemName(pkg, null);

  const back = () => (router.history.length > 1 ? router.history.back() : void navigate({ to: onFloor ? "/" : "/out" }));

  if (editing && admin) {
    return (
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void act(() => editPackage(pkg.code, form), "Saved.").then((ok) => ok && setEditing(false));
        }}
        className="flex flex-col gap-6"
      >
        <div className="flex items-center justify-between">
          <h1 className="m-0 text-[28px] font-semibold tracking-[-0.03em]"><span className="grad-title">Edit</span></h1>
          <span className="code text-[15px] text-cyan">{pkg.code}</span>
        </div>
        <PackageForm values={form} onChange={(p) => setForm((f) => ({ ...f, ...p }))} />
        <div className="flex flex-col gap-2">
          <Button big variant="primary" type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  return (
    <article className="flex flex-col gap-5 pb-20">
      <div className="-mt-1 flex items-center gap-2">
        <BackButton onClick={back} />
        <span className="flex-1" />
        <span className="text-[13px] text-faint">recv {receivedText(pkg)}</span>
      </div>

      <div
        className={
          onFloor
            ? "self-start rounded-[6px] border border-cyan bg-cyan/10 px-2 py-0.5 text-[13px] text-cyan uppercase"
            : "self-start rounded-[6px] border border-line bg-raised px-2 py-0.5 text-[13px] text-ink"
        }
      >
        {onFloor ? (multi && here.length < pkg.pieces.length ? `On the floor · ${here.length} of ${pkg.pieces.length} here` : multi ? `On the floor · ${pkg.pieces.length} pieces` : "On the floor") : `Checked out · ${pkg.checkedOutTo ?? "?"} · ${stamp(pkg.checkedOutAt)}`}
      </div>
      {!onFloor && pkg.lastLocation ? (
        <p className="-mt-3 flex items-center gap-1.5 text-[14px] text-dim">
          <MapPin aria-hidden className="size-4 text-cyan" strokeWidth={2} /> Taken from <span className="text-white">{places(pkg).join(" + ")}</span>
        </p>
      ) : null}

      <div>
        <h1 className="m-0 font-sans text-[32px] leading-[1.1] font-bold tracking-[-0.02em] break-words text-white">{pkg.jobName}</h1>
        <Decode text={pkg.code} className="grad-code mt-1 block text-[19px] font-semibold tracking-[0.02em]" />
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <ColorChip tag={pkg.colorTag} large />
          {pkg.damaged ? <DamageChip /> : null}
          {pkg.legacy ? <LegacyChip /> : null}
        </div>
      </div>

      {gone.length ? (
        <section role="status" className="flex flex-col gap-2.5 rounded-[12px] border border-amber/60 bg-amber/10 px-3.5 py-3">
          {gone.map((x) => (
            <p key={x.n} className="font-sans text-[18px] leading-tight font-semibold text-white">
              Piece {x.n}
              {itemName(pkg, x.n) ? ` · ${itemName(pkg, x.n)}` : ""} is out to {x.checkedOutTo ?? "someone"}
              <span className="block text-[14px] font-normal text-amber">{ago(x.checkedOutAt)}</span>
            </p>
          ))}
          {here.length ? (
            <Button onClick={() => setTicked(new Set())}>{here.length === 1 ? "Take the one still here" : `Take from the ${here.length} still here`}</Button>
          ) : null}
        </section>
      ) : null}

      <section aria-label="Location" className="flex items-center gap-3 rounded-[12px] border border-line bg-panel px-3.5 py-3">
        <MapPin className="size-5 shrink-0 text-cyan" strokeWidth={2} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[12px] text-faint lowercase">last known location</span>
          <span className="font-sans text-[17px] leading-tight font-semibold text-white">{places(pkg).join(" + ") || "Not set"}</span>
          {pkg.locationAt && places(pkg).length < 2 ? <span className="text-[13px] text-dim">marked {ago(pkg.locationAt)}</span> : null}
        </div>
        <Button className="w-auto! shrink-0 px-4" disabled={busy || gone.length > 0} onClick={() => openSheet(setMoving)}>
          {some ? `Move ${picked.length}` : "Move"}
        </Button>
      </section>

      {multi ? (
        <section aria-label="Pieces" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="section-label">pieces{here.length ? " · tick the ones you're taking or moving" : ""}</span>
            {picked.length ? (
              <button type="button" onClick={() => setTicked(new Set())} className="vw-press min-h-12 px-2 text-[13px] text-cyan">
                clear
              </button>
            ) : null}
          </div>
          <ul className="m-0 flex list-none flex-col overflow-hidden rounded-[12px] border border-line bg-panel p-0">
            {pkg.pieces.map((x) => {
              const out = x.status === "checked_out";
              const on = !out && ticked.has(x.n);
              const text = (
                <span className="flex min-w-0 flex-1 flex-col">
                  {itemName(pkg, x.n) ? <span className={cx("font-sans text-[16px] leading-tight font-semibold", out ? "text-faint" : "text-white")}>{itemName(pkg, x.n)}</span> : null}
                  <span className="flex min-w-0 items-baseline gap-3">
                  <span className={cx("shrink-0 tabular-nums", itemName(pkg, x.n) ? "text-[13px] text-dim" : cx("font-sans text-[16px] font-semibold", out ? "text-faint" : "text-white"))}>
                    {x.n} of {pkg.pieces.length}
                  </span>
                  <span className={cx("min-w-0 truncate text-[13px]", out ? "text-amber" : "text-dim")}>
                    {out ? `out · ${x.checkedOutTo ?? "?"} · ${ago(x.checkedOutAt)}` : (x.lastLocation ?? "").toLowerCase()}
                  </span>
                  </span>
                </span>
              );
              return (
                <li key={x.n} className={cx("border-b border-hair last:border-b-0", on && "bg-cyan/[0.08]", out && ticked.has(x.n) && "bg-amber/10")}>
                  {out ? (
                    <div className="flex min-h-13 items-center gap-3 py-1.5 pr-2 pl-3.5">
                      {text}
                      {admin ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setReturning(x.n)}
                          aria-label={`Return piece ${x.n} to the floor`}
                          className="vw-press flex min-h-12 shrink-0 items-center gap-1.5 rounded-[8px] border border-line px-2.5 text-[13px] text-ink"
                        >
                          <Undo2 aria-hidden className="size-4" /> return
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`Piece ${pieceTitle(pkg, x.n)}`}
                      onClick={() =>
                        setTicked((cur) => {
                          const next = new Set(cur);
                          if (!next.delete(x.n)) next.add(x.n);
                          return next;
                        })
                      }
                      className="flex min-h-13 w-full items-center gap-3 py-1.5 pr-3.5 pl-3.5 text-left"
                    >
                      {text}
                      <span aria-hidden className={cx("flex size-6 shrink-0 items-center justify-center rounded-[6px] border-2", on ? "border-cyan bg-cyan text-cyan-ink" : "border-line")}>
                        {on ? <Check className="size-4" strokeWidth={3.2} /> : null}
                      </span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {full && !imgBroken ? (
        <button type="button" onClick={() => setViewer(true)} aria-label="Open full photo" className="block overflow-hidden rounded-[12px] border border-line bg-black">
          <img src={full} alt={`Photo of ${pkg.jobName}`} onError={() => setImgBroken(true)} className="mx-auto max-h-[60vh] w-full object-contain" />
        </button>
      ) : null}
      {onFloor && (admin || !full) ? (
        <Button onClick={() => setCamera(true)} disabled={busy}>
          <Camera className="size-[18px]" /> {full ? "Retake photo" : "Add photo"}
        </Button>
      ) : null}

      <dl className="m-0 border-t border-hair">
        <Row label="Received" value={pkg.legacy ? `${receivedText(pkg)} · here before Floorcast` : stamp(pkg.receivedAt)} />
        <Row label="PO number" value={pkg.poNumber && <span className="code">{pkg.poNumber}</span>} />
        <Row label="Vendor" value={pkg.vendor} />
        <Row label="Delivered by" value={pkg.deliveredBy} />
        <Row label="Received by" value={pkg.receivedBy} />
        <Row label="PM" value={pkg.pm} />
        <Row label="Quantities / attributes" value={pkg.quantities} />
        <Row label="Packing slip" value={yn(pkg.packingSlip)} />
        <Row label="Damage" value={yn(pkg.damaged)} />
        <Row label="Notes" value={pkg.notes} />
        {!onFloor && !multi ? <Row label="Taken from" value={pkg.lastLocation} /> : null}
        {!onFloor && !multi ? <Row label="Taken by" value={`${pkg.checkedOutTo ?? ""} · ${stamp(pkg.checkedOutAt)}`} /> : null}
      </dl>

      {slipFull || admin ? (
        <section aria-label="Packing slip" className="flex flex-col gap-2">
          <span className="section-label">packing slip</span>
          <div className="flex items-center gap-3">
            {slipFull ? (
              <button
                type="button"
                onClick={() => setSlipViewer(true)}
                aria-label="Open packing slip photo"
                className="vw-press size-24 shrink-0 overflow-hidden rounded-[8px] border border-line bg-black"
              >
                <img src={slipThumb ?? slipFull} alt="Packing slip" className="size-full object-cover" />
              </button>
            ) : (
              <span className="flex size-24 shrink-0 items-center justify-center rounded-[8px] border border-dashed border-line text-center text-[12px] text-faint">
                no slip photo
              </span>
            )}
            {admin ? (
              <Button className="flex-1" onClick={() => setSlipCamera(true)} disabled={busy}>
                <FileText className="size-[18px]" /> {slipFull ? "Replace slip photo" : "Add slip photo"}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {history.data?.length ? (
        <section aria-label="History" className="flex flex-col gap-2">
          <span className="section-label">history</span>
          <ol className="m-0 flex list-none flex-col p-0">
            {history.data.map((h, i) => {
              const last = i === history.data!.length - 1;
              return (
                <li key={h.type === "move" ? `m${h.id}` : `c${h.kind}${h.who}${h.at}`} className="relative flex gap-3 pb-3 pl-1">
                  <span aria-hidden className="relative mt-1.5 flex flex-col items-center">
                    <span className={cx("size-2 rounded-full", h.type === "custody" && h.kind === "out" ? "bg-amber" : i === 0 ? "bg-cyan shadow-[0_0_8px_var(--color-cyan)]" : "border border-line bg-raised")} />
                    {last ? null : <span className="mt-1 w-px flex-1 bg-line" />}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className={cx("flex flex-wrap items-center gap-1.5 text-[14px]", i === 0 ? "text-white" : "text-ink")}>
                      {h.type === "custody" ? (
                        h.kind === "out" ? (
                          <>
                            <span className="text-dim">checked out to</span> {h.who ?? "someone"}
                          </>
                        ) : (
                          <>
                            back on the floor
                            {h.who ? <span className="text-dim">· brought by {h.who}</span> : null}
                          </>
                        )
                      ) : (
                        <>
                          {h.from ? (
                            <>
                              <span className="text-dim">{h.from}</span>
                              <ArrowRight aria-label="to" className="size-3.5 text-faint" />
                            </>
                          ) : (
                            <span className="text-dim">received at</span>
                          )}
                          {h.to}
                        </>
                      )}
                    </span>
                    <span className="text-[13px] text-dim">
                      {(() => {
                        const ns = h.type === "custody" ? h.pieces : h.piece ? [h.piece] : [];
                        return ns.length ? <span className="text-cyan">{ns.length === 1 ? ["piece", ns[0], itemName(pkg, ns[0])].filter(Boolean).join(" ") : `pieces ${ranges(ns)}`} · </span> : null;
                      })()}
                      {stamp(h.at)}
                      {h.type === "move" && h.by ? ` · ${h.by}` : ""}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      <section aria-label="Labels" className="flex flex-col gap-3">
        <span className="section-label">{multi ? "labels" : "label"}</span>
        <LabelSet key={pkg.pieces.length} pkg={pkg} only={focus} />
      </section>

      {admin ? (
        <div className="mt-2 flex flex-col gap-3 border-t-2 border-line pt-5">
          {onFloor ? (
            <Button onClick={() => setEditing(true)} disabled={busy}>
              <Pencil className="size-5" /> Edit details
            </Button>
          ) : null}
          {onFloor ? (
            <Button onClick={() => setSplitting(true)} disabled={busy}>
              <Boxes className="size-5" /> {multi ? "Edit pieces and names" : "Split or name pieces"}
            </Button>
          ) : null}
          <Button variant="danger" onClick={() => setConfirmRemove(true)} disabled={busy}>
            <Trash2 className="size-5" /> Remove
          </Button>
        </div>
      ) : null}

      {checkout ? (
        <CheckoutSheet
          pkg={pkg}
          which={which}
          busy={busy}
          onCancel={() => setCheckout(false)}
          onConfirm={(who) =>
            void act(() => takeOut(who), `Checked out to ${who}.`).then((ok) => {
              if (ok) {
                setCheckout(false);
                setTicked(new Set());
              }
            })
          }
        />
      ) : null}

      {moving ? (
        <MoveSheet
          pkg={pkg}
          which={which}
          now={picks ? [...new Set(pkg.pieces.filter((x) => picks.includes(x.n)).map((x) => x.lastLocation ?? "unknown"))] : places(pkg)}
          busy={busy}
          onCancel={() => setMoving(false)}
          onConfirm={(to, who) =>
            void act(() => moveTo(to, who), `Marked at ${to}.`).then((ok) => {
              if (!ok) return;
              setMoving(false);
              setTicked(new Set());
            })
          }
        />
      ) : null}

      {returning && admin ? (
        <ReturnSheet
          pkg={pkg}
          which={returning === "all" ? (multi ? `all ${pkg.pieces.length} pieces` : itemName(pkg, null)) : `piece ${pieceTitle(pkg, returning)}`}
          from={returning === "all" ? takers(pkg) : (pkg.pieces.find((x) => x.n === returning)?.checkedOutTo ?? null)}
          place={(returning === "all" ? places(pkg)[0] : pkg.pieces.find((x) => x.n === returning)?.lastLocation) ?? ""}
          busy={busy}
          onCancel={() => setReturning(null)}
          onConfirm={(to, who) =>
            void act(() => bringBack(returning === "all" ? pkg.code : pieceCode(pkg.code, returning), who, to), returning === "all" ? "Back on the floor." : `Piece ${returning} is back on the floor.`).then((ok) => {
              if (ok) setReturning(null);
            })
          }
        />
      ) : null}

      {splitting && admin ? (
        <SplitSheet
          pkg={pkg}
          busy={busy}
          onCancel={() => setSplitting(false)}
          onConfirm={(n, names) =>
            void act(() => setPieces(pkg.code, n, names), "Saved. Print the new labels below.").then((ok) => {
              if (!ok) return;
              setSplitting(false);
              setTicked(new Set());
            })
          }
        />
      ) : null}

      {confirmRemove && admin ? (
        <Confirm
          title={`Remove ${pkg.code}?`}
          body={multi ? `Takes all ${pkg.pieces.length} pieces off every phone. An admin can put them back from Backup & setup.` : "Takes it off every phone. An admin can put it back from Backup & setup."}
          confirmLabel="Remove"
          danger
          busy={busy}
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() =>
            void act(() => removePackage(pkg.code), "Removed.").then((ok) => {
              if (ok) void navigate({ to: onFloor ? "/" : "/out", replace: true });
            })
          }
        />
      ) : null}

      {camera ? (
        <PhotoCamera
          saving={busy}
          onClose={() => setCamera(false)}
          onUse={(p: CapturedPhoto) =>
            act(() => replacePhoto(pkg.code, p), "Photo saved.").then((ok) => {
              if (ok) setCamera(false);
            })
          }
        />
      ) : null}
      {viewer && full ? <PhotoViewer src={full} alt={pkg.jobName} onClose={() => setViewer(false)} /> : null}
      {slipCamera && admin ? (
        <PhotoCamera
          kind="slip"
          saving={busy}
          onClose={() => setSlipCamera(false)}
          onUse={(p: CapturedPhoto) =>
            act(() => replaceSlipPhoto(pkg.code, p), "Slip photo saved.").then((ok) => {
              if (ok) setSlipCamera(false);
            })
          }
        />
      ) : null}
      {slipViewer && slipFull ? <PhotoViewer src={slipFull} alt={`Packing slip for ${pkg.jobName}`} onClose={() => setSlipViewer(false)} /> : null}
      {/* Always in reach: the entry scrolls behind it. */}
      {gone.length || (!onFloor && !admin) ? null : (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(92px+env(safe-area-inset-bottom))] z-20 px-4">
          <div className="pointer-events-auto mx-auto max-w-2xl rounded-[12px] bg-bg shadow-[0_0_0_4px_rgb(5_8_10/0.85),0_-14px_28px_10px_rgb(5_8_10/0.7)]">
            {onFloor ? (
        <Button big variant="primary" disabled={busy} onClick={() => openSheet(setCheckout)}>
          {!multi ? "Check out" : picked.length ? `Check out ${nPicked === 1 ? `piece ${picked[0].n}` : `${nPicked} pieces`}` : `Check out ${here.length === 1 ? "the last piece" : `all ${here.length} here`}`}
        </Button>
      ) : admin ? (
        <Button big variant="primary" disabled={busy} onClick={() => setReturning("all")}>
          <Undo2 className="size-5" /> {multi ? `Return all ${pkg.pieces.length} to floor` : "Return to floor"}
        </Button>
      ) : null}
          </div>
        </div>
      )}
    </article>
  );
}

/** How many boxes this entry really is, and what each one is. Each gets its own numbered label. */
function SplitSheet({ pkg, busy, onCancel, onConfirm }: { pkg: Pkg; busy: boolean; onCancel: () => void; onConfirm: (n: number | null, names: string[]) => void }) {
  const was = Math.max(1, pkg.pieces.length);
  // Pieces that are out can't be dropped, so the count can't go below the highest one.
  const min = Math.max(1, ...piecesOut(pkg).map((x) => x.n));
  const [n, setN] = useState(was);
  const [names, setNames] = useState<string[]>(() => (pkg.pieceNames ?? []).map((x) => x ?? ""));
  const renamed = JSON.stringify(cleanNames(names, n)) !== JSON.stringify(cleanNames(pkg.pieceNames, was));
  const changed = n !== was || renamed;
  return (
    <Overlay title={was === 1 ? "Split or name pieces" : "Edit pieces and names"} onClose={onCancel} closeLabel="Cancel">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) onConfirm(n === was ? pkg.pieceCount : n, names);
        }}
        className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <p className="m-0 text-[15px] text-dim">
          {pkg.jobName} · <span className="code text-cyan">{pkg.code}</span>
        </p>
        {pkg.quantities ? <p className="m-0 rounded-[10px] border border-line bg-panel px-3.5 py-2.5 text-[14px] whitespace-pre-wrap text-ink">{pkg.quantities}</p> : null}
        <h2 className="m-0 font-sans text-[28px] leading-tight font-bold tracking-[-0.02em]">How many boxes or pieces?</h2>
        <div className="self-center py-2">
          <Stepper big label="pieces" value={n} min={min} max={MAX_PIECES} onChange={setN} />
        </div>
        <ItemNames count={n} names={names} onChange={setNames} startOpen />
        <p className="m-0 text-[14px] leading-snug text-dim">
          {!changed ? "" : n === was ? "Print the labels you named again after saving. The old ones still scan." : n > 1 ? `You'll get ${n} new labels. Put one on each box, over the old one. Old labels stop working for check-out.` : "It goes back to one box with one label. Print it again after saving."}
        </p>
        <span className="flex-1" />
        <Button big variant="primary" type="submit" disabled={busy || !changed}>
          {busy ? "Saving…" : n === was ? "Save names" : n > 1 ? `Make it ${n} pieces` : "Make it one box"}
        </Button>
      </form>
    </Overlay>
  );
}

function CheckoutSheet({
  pkg,
  which,
  busy,
  onCancel,
  onConfirm,
}: {
  pkg: Pkg;
  /** "pieces 2, 5 of 7"; null for a single box. */
  which: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (who: string) => void;
}) {
  const [who, setWho] = useState("");
  return (
    <Overlay title="Check out" onClose={onCancel} closeLabel="Cancel">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!who.trim()) return;
          rememberName(who);
          onConfirm(who.trim());
        }}
        className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <p className="text-[15px] text-dim">
          {pkg.jobName} · <span className="code text-cyan">{pkg.code}</span>
          {which ? <span className="block text-ink">{which}</span> : null}
        </p>
        <label htmlFor="taken-by" className="font-sans text-[28px] leading-tight font-bold tracking-[-0.02em]">
          Checked out by:
        </label>
        <NameField id="taken-by" autoFocus value={who} onChange={setWho} />
        <span className="flex-1" />
        <Button big variant="primary" type="submit" disabled={busy || !who.trim()}>
          {busy ? "Saving…" : "Check out"}
        </Button>
      </form>
    </Overlay>
  );
}

/** Who brought it back and where it is now. Both are filled in, so usually it's one tap. */
function ReturnSheet({
  pkg,
  which,
  from,
  place,
  busy,
  onCancel,
  onConfirm,
}: {
  pkg: Pkg;
  which: string | null;
  from: string | null;
  place: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (to: string, who: string) => void;
}) {
  const [to, setTo] = useState(place);
  const [who, setWho] = useState(from ?? "");
  const ready = to.trim() && who.trim();
  return (
    <Overlay title="Return to floor" onClose={onCancel} closeLabel="Cancel">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          rememberName(who);
          onConfirm(to.trim(), who.trim());
        }}
        className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <p className="text-[15px] text-dim">
          {pkg.jobName} · <span className="code text-cyan">{pkg.code}</span>
          {which ? <span className="block text-ink">{which}</span> : null}
        </p>
        <h2 className="m-0 font-sans text-[28px] leading-tight font-bold tracking-[-0.02em]">Where is it now?</h2>
        <LocationPicker id="return-to" value={to} onChange={setTo} />
        <label htmlFor="returned-by" className="mt-2 font-sans text-[20px] leading-tight font-bold tracking-[-0.02em]">
          Brought back by:
        </label>
        <NameField id="returned-by" value={who} onChange={setWho} />
        <span className="flex-1" />
        <Button big variant="primary" type="submit" disabled={busy || !ready}>
          {busy ? "Saving…" : "Back on the floor"}
        </Button>
      </form>
    </Overlay>
  );
}

function MoveSheet({
  pkg,
  which,
  now,
  busy,
  onCancel,
  onConfirm,
}: {
  pkg: Pkg;
  which: string | null;
  now: string[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (to: string, who: string) => void;
}) {
  const [to, setTo] = useState("");
  const [who, setWho] = useState("");
  const same = to.trim() !== "" && now.length === 1 && to.trim() === now[0];
  const ready = to.trim() && who.trim() && !same;
  return (
    <Overlay title="Move" onClose={onCancel} closeLabel="Cancel">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          rememberName(who);
          onConfirm(to.trim(), who.trim());
        }}
        className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 overflow-y-auto px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <p className="text-[15px] text-dim">
          {pkg.jobName} · <span className="code text-cyan">{pkg.code}</span>
          {which ? <span className="block text-ink">{which}</span> : null}
        </p>
        <p className="text-[13px] text-faint">now at {now.join(" + ") || "unknown"}</p>
        <h2 className="m-0 font-sans text-[28px] leading-tight font-bold tracking-[-0.02em]">Moved to:</h2>
        <LocationPicker id="move-to" value={to} onChange={setTo} />
        {same ? <p className="text-[13px] text-danger">It's already marked there.</p> : null}
        <label htmlFor="moved-by" className="mt-2 font-sans text-[20px] leading-tight font-bold tracking-[-0.02em]">
          Moved by:
        </label>
        <NameField id="moved-by" value={who} onChange={setWho} />
        <span className="flex-1" />
        <Button big variant="primary" type="submit" disabled={busy || !ready}>
          {busy ? "Saving…" : "Save location"}
        </Button>
      </form>
    </Overlay>
  );
}
