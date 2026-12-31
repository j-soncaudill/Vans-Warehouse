import sql002 from "../../supabase/migrations/002_locations_returns.sql?raw";
import sql003 from "../../supabase/migrations/003_legacy.sql?raw";
import sql004 from "../../supabase/migrations/004_slips_alerts.sql?raw";
import sql005 from "../../supabase/migrations/005_arrival_unknown.sql?raw";
import sql006 from "../../supabase/migrations/006_badges.sql?raw";
import sql007 from "../../supabase/migrations/007_badge_roles.sql?raw";
import sql008 from "../../supabase/migrations/008_dock_receipts.sql?raw";
import sql009 from "../../supabase/migrations/009_exception_log.sql?raw";
import sql010 from "../../supabase/migrations/010_pieces.sql?raw";
import sql011 from "../../supabase/migrations/011_item_names.sql?raw";
import sql012 from "../../supabase/migrations/012_history.sql?raw";
import { pendingUpgrades } from "@/lib/supabase";

/** Database updates in the order they must run. Each is safe to run twice. */
export const UPGRADES = [
  { id: "002", label: "locations + returns (update 002)", adds: "locations and returns", sql: sql002 },
  { id: "003", label: "legacy boxes (update 003)", adds: "legacy boxes", sql: sql003 },
  { id: "004", label: "slip photos + alerts (update 004)", adds: "packing slip photos and admin alerts", sql: sql004 },
  { id: "005", label: "date unknown (update 005)", adds: "\"date unknown\" for legacy boxes", sql: sql005 },
  { id: "006", label: "station badges (update 006)", adds: "badges for the check-out station", sql: sql006 },
  { id: "007", label: "admin badges (update 007)", adds: "admin badges", sql: sql007 },
  { id: "008", label: "dock receipts (update 008)", adds: "dock receipts", sql: sql008 },
  { id: "009", label: "exception log (update 009)", adds: "the exception log", sql: sql009 },
  { id: "010", label: "piece labels (update 010)", adds: "a label for every piece", sql: sql010 },
  { id: "011", label: "item names (update 011)", adds: "a name for each item in a delivery", sql: sql011 },
  { id: "012", label: "who had each box (update 012)", adds: "a history of who had each box", sql: sql012 },
] as const;

/** What the last schema probe found missing; all of them if it found none. */
export function neededUpgrades() {
  const ids = pendingUpgrades();
  const list = UPGRADES.filter((u) => ids.includes(u.id));
  return list.length ? list : [...UPGRADES];
}

export function upgradeSql(list = neededUpgrades()): string {
  return list.map((u) => u.sql.trim()).join("\n\n-- ----------------------------------------------------------------\n\n");
}
