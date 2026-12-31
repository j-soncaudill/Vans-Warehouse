import { useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, History, ListChecks, MapPin, PackagePlus, X } from "lucide-react";
import { BatchCheckoutSheet } from "@/components/BatchCheckout";
import { PackageCard } from "@/components/Package";
import { PageTitle } from "@/components/Shell";
import { DockWaiting } from "@/routes/Dock";
import { Button, btn, cx } from "@/components/ui";
import { COLOR_HEX, COLOR_TAGS } from "@/lib/form";
import { useLiveQuery } from "@/lib/live";
import { listPackages, type Pkg, type PkgStatus } from "@/lib/packages";
import { boxesHere, lastOutAt, piecesOut, places } from "@/lib/pieces";
import { matches } from "@/lib/search";

/** The out list also has deliveries still partly on the floor: some of their pieces are out. */
async function loadList(status: PkgStatus): Promise<Pkg[]> {
  if (status === "on_floor") return listPackages(status);
  const [out, floor] = await Promise.all([listPackages("checked_out"), listPackages("on_floor")]);
  return [...out, ...floor.filter((p) => piecesOut(p).length > 0)].sort((a, b) => (lastOutAt(b) ?? "").localeCompare(lastOutAt(a) ?? ""));
}

const LEGACY_OPEN = "vw.legacyOpen";
function readLegacyOpen() {
  try {
    return sessionStorage.getItem(LEGACY_OPEN) === "1";
  } catch {
    return false;
  }
}

/** Legacy boxes: known months newest first, then the ones nobody knows the date of. */
const byLegacyAge = (a: Pkg, b: Pkg) => Number(a.arrivalUnknown) - Number(b.arrivalUnknown) || b.receivedAt.localeCompare(a.receivedAt);

function PackageList({ status }: { status: PkgStatus }) {
  const { data, error, loading, reload } = useLiveQuery(`list:${status}`, () => loadList(status));
  const [q, setQ] = useState("");
  const [color, setColor] = useState("");
  const [place, setPlace] = useState("");
  const [legacyOnly, setLegacyOnly] = useState(false);
  // Batch check-out: tick boxes on the floor list, then check them all out at once.
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [batch, setBatch] = useState<"out" | "move" | null>(null);
  const toggle = (code: string) =>
    setPicked((cur) => {
      const next = new Set(cur ?? []);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  const all = data ?? [];
  const shown = useMemo(
    () =>
      all.filter(
        (p) =>
          matches(p, q) && (!color || p.colorTag === color) && (!place || places(p).includes(place)) && (!legacyOnly || p.legacy),
      ),
    [all, q, color, place, legacyOnly],
  );
  const legacyCount = useMemo(() => all.filter((p) => p.legacy).length, [all]);
  const floor = status === "on_floor";
  // Searching also looks at the other list, so a box that already left isn't just "No match".
  const searching = q.trim() !== "";
  const other = useLiveQuery(searching ? `list:${floor ? "checked_out" : "on_floor"}` : "list:none", () => (searching ? loadList(floor ? "checked_out" : "on_floor") : Promise.resolve([])));
  const elsewhere = useMemo(() => {
    if (!searching) return [];
    const here = new Set(all.map((p) => p.code));
    return (other.data ?? []).filter((p) => !here.has(p.code) && matches(p, q));
  }, [searching, other.data, all, q]);
  // On the floor, recent deliveries come first; legacy boxes sit in their own section below.
  const recent = useMemo(() => (floor ? shown.filter((p) => !p.legacy) : shown), [floor, shown]);
  const legacy = useMemo(() => (floor ? shown.filter((p) => p.legacy).sort(byLegacyAge) : []), [floor, shown]);
  const [legacyPref, setLegacyPref] = useState(readLegacyOpen);
  const legacyForced = legacyOnly || q.trim() !== "" || recent.length === 0;
  const legacyOpen = legacyForced || legacyPref;
  const toggleLegacy = () =>
    setLegacyPref((v) => {
      try {
        sessionStorage.setItem(LEGACY_OPEN, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  const visible = legacyOpen ? [...recent, ...legacy] : recent;
  // Ticking a delivery takes every piece still here.
  const pickedBoxes = picked ? all.filter((p) => picked.has(p.code)).reduce((n, p) => n + boxesHere(p), 0) : 0;
  const usedColors = COLOR_TAGS.filter((t) => all.some((p) => p.colorTag === t));
  // Only places something is actually at, busiest first.
  const usedPlaces = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of all) for (const at of places(p)) counts.set(at, (counts.get(at) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [all]);
  // Rows present on first load cascade in; rows that show up later (another
  // phone, over realtime) glow once so the change is noticed.
  const seen = useRef<Set<number> | null>(null);
  if (data && !seen.current) seen.current = new Set(data.map((p) => p.id));
  const isNew = (id: number) => {
    if (!seen.current || seen.current.has(id)) return false;
    seen.current.add(id);
    return true;
  };

  return (
    <>
      <PageTitle count={data ? all.length : undefined}>{floor ? "On floor" : "Checked out"}</PageTitle>
      {floor ? <DockWaiting /> : null}
      {floor && all.length > 0 ? (
        <div className="-mt-2 mb-3 flex items-center justify-end gap-2">
          {picked ? (
            <>
              <span className="mr-auto text-[13px] text-dim">tap boxes to pick</span>
              <button type="button" onClick={() => setPicked(new Set(visible.map((p) => p.code)))} className="vw-press min-h-12 rounded-[8px] border border-line bg-panel px-3 text-[13px] text-dim lowercase">
                all {visible.length}
              </button>
              <button type="button" onClick={() => setPicked(null)} className="vw-press min-h-12 rounded-[8px] border border-line bg-panel px-3 text-[13px] text-ink lowercase">
                cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setPicked(new Set())}
              className="vw-press flex min-h-12 items-center gap-1.5 rounded-[8px] border border-line bg-panel px-3 text-[13px] text-cyan lowercase"
            >
              <ListChecks aria-hidden className="size-4" /> select
            </button>
          )}
        </div>
      ) : null}

      {all.length > 0 ? (
        <div className="mb-4 flex flex-col gap-3">
          <div className="relative">
            <span aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-semibold text-cyan">/</span>
            <input
              type="search"
              aria-label="Search"
              className="field pr-12 pl-8"
              placeholder="search job, code, po, vendor, place"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? (
              <button type="button" aria-label="Clear search" onClick={() => setQ("")} className="vw-press absolute top-0 right-0 flex size-12 items-center justify-center text-dim">
                <X className="size-[18px]" />
              </button>
            ) : null}
          </div>
          {usedPlaces.length > 1 || (usedPlaces.length === 1 && place) || legacyCount > 0 ? (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Filter by location">
              {legacyCount > 0 ? (
                <button
                  type="button"
                  aria-pressed={legacyOnly}
                  aria-label={`Legacy only, ${legacyCount}`}
                  onClick={() => setLegacyOnly((v) => !v)}
                  className={cx(
                    "vw-press flex min-h-12 shrink-0 items-center gap-1.5 rounded-[8px] border px-3 text-[13px] lowercase",
                    legacyOnly ? "border-amber bg-amber/10 text-amber" : "border-line bg-panel text-dim",
                  )}
                >
                  <History aria-hidden className="size-3.5 text-amber" />
                  legacy
                  <span className="rounded-[4px] bg-raised px-1.5 text-[12px] text-faint tabular-nums">{legacyCount}</span>
                </button>
              ) : null}
              {usedPlaces.map(([name, n]) => {
                const on = place === name;
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPlace(on ? "" : name)}
                    className={cx(
                      "vw-press flex min-h-12 shrink-0 items-center gap-1.5 rounded-[8px] border px-3 text-[13px] lowercase",
                      on ? "border-cyan bg-cyan/10 text-cyan" : "border-line bg-panel text-dim",
                    )}
                  >
                    <MapPin aria-hidden className="size-3.5" />
                    {name}
                    <span className="rounded-[4px] bg-raised px-1.5 text-[12px] text-faint tabular-nums">{n}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
          {usedColors.length > 0 ? (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1" role="group" aria-label="Filter by color tag">
              {usedColors.map((t) => {
                const on = color === t;
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setColor(on ? "" : t)}
                    className={cx(
                      "vw-press flex min-h-12 shrink-0 items-center gap-2 rounded-[8px] border px-3 text-[13px] lowercase",
                      on ? "border-cyan bg-cyan/10 text-cyan" : "border-line bg-panel text-dim",
                    )}
                  >
                    <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: COLOR_HEX[t] }} />
                    {t}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div className="mb-4 rounded-[var(--radius-box)] border border-danger p-4">
          <p className="mb-3 text-[15px]">{error}</p>
          <Button onClick={reload}>Try again</Button>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="flex flex-col gap-3" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="vw-skeleton h-[80px] border-b border-hair" style={{ animationDelay: `${i * 120}ms` }} />
          ))}
        </div>
      ) : data && all.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-[12px] border border-dashed border-line p-5">
          <p className="font-sans text-[20px] font-semibold">{floor ? "Floor is empty" : "Nothing is out"}</p>
          {floor ? (
            <Link to="/receive" className={btn("primary", true)}>
              <PackagePlus className="size-[18px]" /> Receive
            </Link>
          ) : null}
        </div>
      ) : data && shown.length === 0 ? (
        elsewhere.length ? (
          <p className="pt-2 text-[15px] text-dim">{floor ? "Not on the floor." : "Not checked out."}</p>
        ) : searching && other.loading && !other.data ? (
          <p className="py-8 text-center text-[15px] text-dim">Looking…</p>
        ) : (
          <p className="py-8 text-center text-[15px] text-dim">No match.</p>
        )
      ) : (
        <>
          {recent.length > 0 ? (
            <ul className="flex flex-col border-t border-hair">
              {recent.map((p, i) => (
                <li key={p.id} className={isNew(p.id) ? "vw-new" : "vw-row"} style={{ "--i": i } as CSSProperties}>
                  <PackageCard pkg={p} asOut={!floor} select={picked ? { on: picked.has(p.code), toggle: () => toggle(p.code) } : undefined} />
                </li>
              ))}
            </ul>
          ) : null}
          {legacy.length > 0 ? (
            <section className={cx("flex flex-col", recent.length > 0 && "mt-6")} aria-label="Legacy boxes">
              {recent.length > 0 || !legacyOnly ? (
                <button
                  type="button"
                  aria-expanded={legacyOpen}
                  disabled={legacyForced}
                  onClick={toggleLegacy}
                  className="vw-press flex min-h-12 items-center gap-2 rounded-[10px] border border-amber/40 bg-panel px-3.5 text-left disabled:cursor-default"
                >
                  <History aria-hidden className="size-4 text-amber" />
                  <span className="flex-1 font-sans text-[15px] font-semibold text-ink">
                    Legacy boxes <span className="text-faint">·</span> <span className="tabular-nums text-amber">{legacy.length}</span>
                  </span>
                  <span className="text-[13px] text-faint">{legacyOpen ? "here before Floorcast" : "tap to show"}</span>
                  {legacyForced ? null : <ChevronDown aria-hidden className={cx("size-4 text-dim transition-transform", legacyOpen && "rotate-180")} />}
                </button>
              ) : null}
              {legacyOpen ? (
                <ul className="mt-2 flex flex-col border-t border-hair">
                  {legacy.map((p, i) => (
                    <li key={p.id} className={isNew(p.id) ? "vw-new" : "vw-row"} style={{ "--i": i } as CSSProperties}>
                      <PackageCard pkg={p} select={picked ? { on: picked.has(p.code), toggle: () => toggle(p.code) } : undefined} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}

      {elsewhere.length ? (
        <section className="mt-6 flex flex-col" aria-label={floor ? "Matches that are checked out" : "Matches on the floor"}>
          <h2 className={cx("m-0 font-sans text-[17px] font-semibold", floor ? "text-amber" : "text-cyan")}>
            {floor ? "Checked out" : "On the floor"} <span className="tabular-nums">· {elsewhere.length}</span>
          </h2>
          <ul className="mt-2 flex flex-col border-t border-hair">
            {elsewhere.slice(0, 50).map((p) => (
              <li key={p.id}>
                <PackageCard pkg={p} asOut={floor} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Room to scroll the last row above the buttons. */}
      {picked?.size ? <div aria-hidden className="h-20" /> : null}
      {picked && picked.size > 0 ? (
        <div className="fixed inset-x-0 bottom-[calc(92px+env(safe-area-inset-bottom))] z-40 px-4">
          <div className="mx-auto flex max-w-2xl gap-2">
            <Button big className="w-auto! shrink-0 bg-raised! px-4!" onClick={() => setBatch("move")}>
              Move {pickedBoxes}
            </Button>
            <Button big variant="primary" className="px-2! whitespace-nowrap" onClick={() => setBatch("out")}>
              Check out {pickedBoxes} {pickedBoxes === 1 ? "box" : "boxes"}
            </Button>
          </div>
        </div>
      ) : null}
      {batch && picked ? (
        <BatchCheckoutSheet
          move={batch === "move"}
          pkgs={all.filter((p) => picked.has(p.code)).map((p) => ({ code: p.code, jobName: p.jobName, boxes: boxesHere(p) }))}
          onCancel={() => setBatch(null)}
          onDone={() => {
            setBatch(null);
            setPicked(null);
            reload();
          }}
        />
      ) : null}
    </>
  );
}

export function FloorPage() {
  return <PackageList status="on_floor" />;
}

export function OutPage() {
  return <PackageList status="checked_out" />;
}
