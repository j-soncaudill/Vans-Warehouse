import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Camera, Check, ChevronRight, MapPin } from "lucide-react";
import { PhotoViewer } from "@/components/PhotoCamera";
import { cx } from "@/components/ui";
import { colorHex } from "@/lib/form";
import type { Pkg } from "@/lib/packages";
import { isMulti, lastOutAt, namesOf, piecesHere, piecesOut, places, takers } from "@/lib/pieces";
import { photoUrl } from "@/lib/photo";
import { ago, receivedText } from "@/lib/time";

/** 1:1 center crop everywhere. Tap opens the full compressed photo. */
export function Thumb({ pkg, size = 56 }: { pkg: Pkg; size?: number }) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const thumb = photoUrl(pkg.thumbPath) ?? photoUrl(pkg.photoPath);
  const full = photoUrl(pkg.photoPath) ?? thumb;
  const style = { width: size, height: size };
  if (!thumb || broken) {
    return (
      <span style={style} className="flex shrink-0 items-center justify-center rounded-[8px] border border-dashed border-line text-faint" aria-label="No photo">
        <Camera className="size-5" />
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        style={style}
        onClick={() => setOpen(true)}
        aria-label={`Open photo of ${pkg.jobName}`}
        className="shrink-0 overflow-hidden rounded-[8px] transition-opacity duration-150 border border-[#1b3a42] bg-raised active:opacity-80"
      >
        <img src={thumb} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="aspect-square h-full w-full object-cover object-center" />
      </button>
      {open && full ? <PhotoViewer src={full} alt={pkg.jobName} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function ColorChip({ tag, large }: { tag: string | null; large?: boolean }) {
  const hex = colorHex(tag);
  if (!hex || !tag) return null;
  return (
    <span className={cx("inline-flex items-center gap-2 lowercase", large ? "text-[14px]" : "text-[12px] text-dim")}>
      {large ? <span className="text-dim">color tag</span> : null}
      <span aria-hidden className={cx("inline-block rounded-[2px]", large ? "size-2.5" : "size-2")} style={{ background: hex }} />
      {tag}
    </span>
  );
}

export function DamageChip() {
  return <span className="text-[12px] text-danger">!damaged</span>;
}

/** Here before Floorcast, so missing details are expected. */
export function LegacyChip() {
  return <span className="text-[12px] text-amber">legacy</span>;
}

/** "7 pieces", or "5 of 7 here" once some have gone. */
export function PiecesChip({ pkg, out }: { pkg: Pkg; out?: boolean }) {
  if (!isMulti(pkg)) return null;
  const all = pkg.pieces.length;
  const n = out ? piecesOut(pkg).length : piecesHere(pkg).length;
  return (
    <span className={cx("rounded-[5px] border px-1.5 py-px text-[12px] tabular-nums", n === all ? "border-line text-dim" : "border-amber/50 text-amber")}>
      {n === all ? `${all} pieces` : `${n} of ${all} ${out ? "out" : "here"}`}
    </span>
  );
}

/** A row on the floor / out list. `asOut`: on the out list, where a delivery shows up once any piece is out. With `select`, tapping it ticks it for a batch check-out. */
export function PackageCard({ pkg, select, asOut }: { pkg: Pkg; select?: { on: boolean; toggle: () => void }; asOut?: boolean }) {
  const out = asOut || pkg.status === "checked_out";
  const who = takers(pkg);
  const at = places(pkg);
  const line = out
    ? pkg.lastLocation && !isMulti(pkg)
      ? [`taken from ${pkg.lastLocation}`, who ? `by ${who}` : null]
      : [who ? `taken by ${who}` : null]
    : [pkg.vendor?.toLowerCase(), pkg.poNumber ? `po ${pkg.poNumber}` : null];
  const items = namesOf(pkg, isMulti(pkg) ? (out ? "checked_out" : "on_floor") : undefined);
  const when = out ? ago(lastOutAt(pkg)) : pkg.legacy ? receivedText(pkg) : ago(pkg.receivedAt);
  const hex = colorHex(pkg.colorTag);
  const body = (
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-sans text-[17px] font-semibold text-white">{pkg.jobName}</span>
            <span className="shrink-0 text-[12px] text-faint">{when}</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
            <span className="text-cyan">{pkg.code}</span>
            {hex ? <span aria-label={`${pkg.colorTag} tag`} className="inline-block size-2 rounded-[2px]" style={{ background: hex }} /> : null}
            <PiecesChip pkg={pkg} out={out} />
            {pkg.damaged ? <DamageChip /> : null}
            {pkg.legacy ? <LegacyChip /> : null}
            {at.length && !out ? (
              <span className="inline-flex items-center gap-1 text-[12px] text-dim">
                <MapPin aria-hidden className="size-3" />
                {at.join(" + ").toLowerCase()}
              </span>
            ) : null}
          </span>
          {items.length ? <span className="truncate text-[13px] text-ink">{items.join(", ")}</span> : null}
          {line.some(Boolean) ? <span className="truncate text-[12px] text-dim">{line.filter(Boolean).join(" · ")}</span> : null}
        </span>
  );
  return (
    <div className="flex items-center gap-3.5 border-b border-hair py-3">
      <Thumb pkg={pkg} />
      {select ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={select.on}
          aria-label={`Select ${pkg.jobName} ${pkg.code}`}
          onClick={select.toggle}
          className="group flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {body}
          <span
            aria-hidden
            className={cx(
              "flex size-6 shrink-0 items-center justify-center rounded-[6px] border-2",
              select.on ? "border-cyan bg-cyan text-cyan-ink" : "border-line bg-panel",
            )}
          >
            {select.on ? <Check className="size-4" strokeWidth={3.2} /> : null}
          </span>
        </button>
      ) : (
      <Link to="/p/$code" params={{ code: pkg.code }} className="group flex min-w-0 flex-1 items-center gap-2 transition-opacity duration-150 active:opacity-70">
        {body}
        <ChevronRight className="size-4 shrink-0 text-faint transition-transform duration-200 group-active:translate-x-1" />
      </Link>
      )}
    </div>
  );
}
