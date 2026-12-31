import { useEffect, useRef, useState } from "react";
import { Archive, Download, Lock, QrCode, ShieldCheck, Undo2, Upload } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useRole } from "@/lib/role";
import { AlertsSection } from "@/components/Alerts";
import { BadgesSection } from "@/components/Badges";
import { CopySql } from "@/components/Gate";
import { UPGRADES, neededUpgrades, upgradeSql } from "@/lib/upgrades";
import { PageTitle } from "@/components/Shell";
import { Button, Confirm, cx, errorText, toast } from "@/components/ui";
import { buildBackup, restoreBackup } from "@/lib/backup";
import { notifyChanged } from "@/lib/live";
import { listRemoved, putBack, type Removed } from "@/lib/packages";
import { ago } from "@/lib/time";
import { stationPayload, stationToken } from "@/lib/returns";
import { renderAppPoster, renderStationPoster } from "@/lib/posterArt";
import { downloadBlob } from "@/lib/sticker";
import { BARCODES_BUCKET, DEMO_UI, PHOTOS_BUCKET, pendingUpgrades, probeSchema, sb } from "@/lib/supabase";

type Check = { label: string; ok: boolean; detail: string };

/** When this copy of the app was built, e.g. "Oct 14, 5:13 PM". Newer upload = later time. */
const BUILT = (() => {
  const at = typeof __BUILT_AT__ === "string" ? new Date(__BUILT_AT__) : null;
  return at && !Number.isNaN(at.getTime())
    ? at.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
    : "unknown";
})();

async function bucketOk(id: string): Promise<Check> {
  const { error } = await sb().storage.from(id).list("", { limit: 1 });
  return { label: `Storage bucket “${id}”`, ok: !error, detail: error ? error.message : "Ready" };
}

async function systemCheck(): Promise<Check[]> {
  const schema = await probeSchema();
  const table: Check = {
    label: "packages table + photo columns",
    ok: schema === "ready" || schema === "upgrade",
    detail: schema === "ready" || schema === "upgrade" ? "Ready" : schema === "outdated" ? "Old table. Run the setup SQL." : schema === "missing" ? "Missing. Run the setup SQL." : "Unreachable",
  };
  const missing = pendingUpgrades();
  const updates: Check[] = UPGRADES.map((u) => {
    const ok = schema === "ready" || (schema === "upgrade" && !missing.includes(u.id));
    return {
      label: u.label,
      ok,
      detail: ok ? "Ready" : schema === "upgrade" ? "Not added yet. Run the update SQL below." : "Waiting on the packages table.",
    };
  });
  const token = schema === "ready" || (schema === "upgrade" && !missing.includes("002")) ? await stationToken() : null;
  const station: Check = { label: "Returns station code", ok: Boolean(token), detail: token ? "Ready" : "Missing. Run the update SQL below." };
  return [table, ...updates, station, await bucketOk(BARCODES_BUCKET), await bucketOk(PHOTOS_BUCKET)];
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-hair pb-6">
      <h2 className="m-0 text-[13px] font-normal text-faint">{title.toLowerCase()}</h2>
      {children}
    </section>
  );
}

export function MorePage() {
  const { role, switchRole } = useRole();
  const navigate = useNavigate();
  const toChooser = () => {
    void navigate({ to: "/" });
    switchRole();
  };
  if (role !== "admin") {
    return (
      <div className="flex flex-col gap-4 py-6">
        <h1 className="m-0 flex items-center gap-3 text-[28px] font-semibold tracking-[-0.03em]">
          <ShieldCheck className="size-6 text-cyan" strokeWidth={2.2} />
          <span className="grad-title">Administrators only</span>
        </h1>
        <Button big variant="primary" onClick={toChooser}>
          Switch to Administrator
        </Button>
      </div>
    );
  }
  return <AdminMore onSwitch={toChooser} />;
}

const TAB_KEY = "vw.setupTab";
type Tab = "setup" | "posters";
function readTab(): Tab {
  try {
    return sessionStorage.getItem(TAB_KEY) === "posters" ? "posters" : "setup";
  } catch {
    return "setup";
  }
}

function AdminMore({ onSwitch }: { onSwitch: () => void }) {
  const [tab, setTab] = useState<Tab>(readTab);
  const pickTab = (t: Tab) => {
    setTab(t);
    try {
      sessionStorage.setItem(TAB_KEY, t);
    } catch {
      /* ignore */
    }
  };
  const [exporting, setExporting] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoring, setRestoring] = useState("");
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [checking, setChecking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function doExport() {
    setExporting("Starting…");
    try {
      const r = await buildBackup((d, t) => setExporting(`${d} of ${t}`));
      if (r.count === 0) toast("Nothing to back up yet.");
      downloadBlob(r.blob, r.filename);
      if (r.missing.length) toast(`Backup saved, but ${r.missing.length} photo${r.missing.length === 1 ? "" : "s"} wouldn't download. MISSING.txt in the zip lists them. Try again on better signal.`, "error");
      else toast(`Backup saved: ${r.count} package${r.count === 1 ? "" : "s"}, with everything in it.`);
    } catch (err) {
      toast(errorText(err, "Backup failed."), "error");
    } finally {
      setExporting("");
    }
  }

  async function doRestore() {
    if (!restoreFile) return;
    setRestoring("Reading…");
    try {
      const r = await restoreBackup(restoreFile, (d, t) => setRestoring(`${d} of ${t}`));
      notifyChanged();
      toast(`Restored ${r.restored} package${r.restored === 1 ? "" : "s"}${r.skipped ? `, skipped ${r.skipped}` : ""}${r.badgesRestored ? `, ${r.badgesRestored} badges` : ""}${r.exceptionsRestored ? `, ${r.exceptionsRestored} exceptions` : ""}.`);
    } catch (err) {
      toast(errorText(err, "Restore failed."), "error");
    } finally {
      setRestoring("");
      setRestoreFile(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle>Backup & setup</PageTitle>
      <div className="-mt-3 flex gap-2" role="tablist" aria-label="Backup & setup">
        {(["setup", "posters"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => pickTab(t)}
            className={cx(
              "vw-press flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-[10px] border px-3 text-[14px] lowercase",
              tab === t ? "border-cyan bg-cyan/10 text-cyan" : "border-line bg-panel text-dim",
            )}
          >
            {t === "setup" ? <Archive aria-hidden className="size-4" /> : <QrCode aria-hidden className="size-4" />}
            {t}
          </button>
        ))}
      </div>

      {tab === "posters" ? (
        <>
          <Section title="Open the app">
            <AppPoster />
          </Section>
          <Section title="Returns station">
            <StationPoster />
          </Section>
        </>
      ) : (
        <>
          <Section title="Export backup">
            {DEMO_UI ? <p className="text-[15px] text-dim">Downloads are blocked in this preview. Export works on the live site.</p> : null}
            <Button big variant="primary" disabled={!!exporting || DEMO_UI} onClick={() => void doExport()}>
              <Archive className="size-5" /> {exporting ? `Packing ${exporting}` : "Export backup"}
            </Button>
            <p className="text-[14px] text-dim">Has everyone's badges in it. Keep it somewhere private.</p>
          </Section>

          <Section title="Removed boxes">
            <RemovedSection />
          </Section>

          <Section title="Restore">
            <p className="text-[15px] text-dim">Same codes are overwritten. Nothing is deleted.</p>
            <input
              ref={fileRef}
              type="file"
              accept=".zip,application/zip"
              className="sr-only"
              tabIndex={-1}
              onChange={(e) => {
                setRestoreFile(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            <Button disabled={!!restoring} onClick={() => fileRef.current?.click()}>
              <Upload className="size-[18px]" /> {restoring ? `Restoring ${restoring}` : "Choose backup zip"}
            </Button>
          </Section>

          <Section title="System check">
            <Button
              disabled={checking}
              onClick={() => {
                setChecking(true);
                void systemCheck()
                  .then(setChecks)
                  .catch((err) => toast(errorText(err, "Check failed."), "error"))
                  .finally(() => setChecking(false));
              }}
            >
              {checking ? "Checking…" : "Check database & storage"}
            </Button>
            {checks ? (
              <ul className="flex flex-col gap-2">
                {checks.map((c) => (
                  <li key={c.label} className={cx("rounded-[var(--radius-box)] border bg-panel px-4 py-3 text-[14px]", c.ok ? "border-line" : "border-danger/60")}>
                    <p className="font-semibold">
                      <span className={c.ok ? "text-cyan" : "text-danger"}>{c.ok ? "✓" : "✗"}</span> {c.label}
                    </p>
                    <p className={cx("text-[13px]", c.ok ? "text-dim" : "text-danger")}>{c.detail}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {checks?.some((c) => !c.ok) ? (
              checks[0].ok ? <CopySql sql={upgradeSql(neededUpgrades())} label="Copy update SQL" /> : <CopySql />
            ) : null}
          </Section>

          <Section title="Check-out station">
            <BadgesSection />
          </Section>

          <Section title="Alerts">
            <AlertsSection />
          </Section>

          <Section title="This phone">
            <Button onClick={onSwitch}>
              <Lock className="size-[18px]" /> Switch role
            </Button>
            <p className="text-center text-[13px] text-faint">
              Floorcast version: <span className="code text-dim">{BUILT}</span>
            </p>
          </Section>

        </>
      )}

      {restoreFile ? (
        <Confirm
          title="Restore this backup?"
          body={
            <>
              <span className="code text-ink">{restoreFile.name}</span> will be merged into the live list on every phone.
            </>
          }
          confirmLabel="Restore"
          onCancel={() => setRestoreFile(null)}
          onConfirm={() => void doRestore()}
          busy={!!restoring}
        />
      ) : null}
    </div>
  );
}

/** Boxes removed by mistake come back as they were, with their pieces, history and photos. */
function RemovedSection() {
  const [list, setList] = useState<Removed[] | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>, failed: string) {
    setBusy(true);
    try {
      await fn();
      setList(await listRemoved());
    } catch (err) {
      toast(errorText(err, failed), "error");
    } finally {
      setBusy(false);
    }
  }
  if (!list)
    return (
      <Button disabled={busy} onClick={() => void run(async () => undefined, "Could not load the removed boxes.")}>
        <Undo2 className="size-[18px]" /> {busy ? "Loading…" : "Show removed boxes"}
      </Button>
    );
  if (!list.length) return <p className="text-[15px] text-dim">Nothing removed.</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {list.map((r) => (
        <li key={r.id} className="flex items-center gap-3 rounded-[12px] border border-line bg-panel py-2.5 pr-2.5 pl-3.5">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-sans text-[16px] leading-tight font-semibold break-words text-white">{r.jobName}</span>
            <span className="text-[13px] text-dim">
              <span className="code text-cyan">{r.code}</span>
              {r.pieces > 1 ? ` · ${r.pieces} pieces` : ""} · removed {ago(r.removedAt)}
            </span>
          </span>
          <Button
            className="w-auto! shrink-0 px-4"
            disabled={busy}
            aria-label={`Put back ${r.jobName} ${r.code}`}
            onClick={() =>
              void run(async () => {
                await putBack(r.id);
                notifyChanged();
                toast(`${r.jobName} is back.`);
              }, "Could not put it back.")
            }
          >
            Put back
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** The QR posted in the warehouse. Starting a return requires scanning it. */
function StationPoster() {
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let made: string | null = null;
    let alive = true;
    void stationToken()
      .then(async (token) => {
        if (!token) {
          if (alive) setMissing(true);
          return;
        }
        const b = await renderStationPoster(stationPayload(token));
        if (!alive) return;
        made = URL.createObjectURL(b);
        setBlob(b);
        setUrl(made);
      })
      .catch(() => alive && setMissing(true));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, []);
  if (missing)
    return <p className="text-[15px] text-dim">Not set up yet. Run the update SQL from the system check.</p>;
  return (
    <>
      <p className="text-[15px] text-dim">Post it in the warehouse. Returns start by scanning it.</p>
      <div className="overflow-hidden rounded-[12px] border border-line bg-white">
        {url ? <img src={url} alt="Returns station poster with QR code" className="mx-auto block max-h-[60vh] w-auto" /> : <div className="aspect-[17/22] w-full" />}
      </div>
      {DEMO_UI ? <p className="text-[13px] text-faint">Downloads are blocked in this preview. Save the poster from the live site.</p> : null}
      <Button variant="primary" disabled={!blob || DEMO_UI} onClick={() => blob && downloadBlob(blob, "returns-station-poster.png")}>
        <Download className="size-[18px]" /> Save poster to print
      </Button>
    </>
  );
}

/** A QR that opens this site. Post it wherever the crew needs the app. */
function AppPoster() {
  const url = `${window.location.origin}/`;
  const [img, setImg] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let alive = true;
    void renderAppPoster(url).then((b) => {
      if (!alive) return;
      made = URL.createObjectURL(b);
      setBlob(b);
      setImg(made);
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  return (
    <>
      <p className="text-[15px] text-dim">
        Opens Floorcast at{" "}
        <span className="code text-cyan">{url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>.
      </p>
      <div className="overflow-hidden rounded-[12px] border border-line bg-white">
        {img ? <img src={img} alt="Poster with a QR code that opens Floorcast" className="mx-auto block max-h-[60vh] w-auto" /> : <div className="aspect-[17/22] w-full" />}
      </div>
      {DEMO_UI ? <p className="text-[13px] text-faint">Downloads are blocked in this preview. Save the poster from the live site.</p> : null}
      <Button variant="primary" disabled={!blob || DEMO_UI} onClick={() => blob && downloadBlob(blob, "floorcast-app-poster.png")}>
        <Download className="size-[18px]" /> Save poster to print
      </Button>
    </>
  );
}
