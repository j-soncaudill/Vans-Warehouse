import { useEffect, useState } from "react";
import { IS_DEMO } from "@/lib/supabase";

/** When this copy of the app was built. The site's version.json says which one is current. */
export const BUILT_AT = __BUILT_AT__;
const TRIED = "vw.update";
const RETRY_MS = 10 * 60_000;

async function siteVersion(): Promise<string | null> {
  try {
    const res = await fetch("/version.json", { cache: "no-store" });
    const v = res.ok ? ((await res.json()) as { builtAt?: unknown }).builtAt : null;
    return typeof v === "string" ? v : null;
  } catch {
    return null; // no signal, or an upload from before version.json
  }
}

/** The new version's name once a newer upload is on the site. Looks every 5 minutes, and when the app comes back into view. */
export function useNewVersion(): string | null {
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    if (IS_DEMO) return;
    let live = true;
    const look = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      void siteVersion().then((v) => live && v && setNext(v === BUILT_AT ? null : v));
    };
    look();
    const timer = window.setInterval(look, 5 * 60_000);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("online", look);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("online", look);
    };
  }, []);
  return next;
}

/** Reloads into it. On weak signal the old saved copy can open again, so by itself it tries each version once per 10 minutes. */
export function updateTo(version: string, tapped = false) {
  try {
    const [v, at] = (sessionStorage.getItem(TRIED) ?? "").split("|");
    if (!tapped && v === version && Date.now() - Number(at) < RETRY_MS) return;
    sessionStorage.setItem(TRIED, `${version}|${Date.now()}`);
  } catch {
    if (!tapped) return; // can't remember trying, so never risk a loop
  }
  location.reload();
}
