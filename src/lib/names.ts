import { sb } from "@/lib/supabase";

/** Who's on the badge list, plus names used on this phone. Only suggestions: any name can be typed. */
const RECENT = "vw.names.recent";
const PEOPLE = "vw.names.people";

function read(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function write(key: string, list: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* private mode: no suggestions next time */
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Names signed on this phone, last one first. */
export const recentNames = () => read(RECENT);
export function rememberName(name: string) {
  const n = name.trim();
  if (n) write(RECENT, [n, ...recentNames().filter((x) => !same(x, n))].slice(0, 8));
}

/** Everyone with a badge. The last list seen when there's no signal. */
export async function peopleNames(): Promise<string[]> {
  try {
    const { data, error } = await sb().from("employees").select("name").order("name", { ascending: true });
    if (error) throw error;
    const names = (data as Array<{ name: string }>).map((x) => x.name);
    write(PEOPLE, names);
    return names;
  } catch {
    return read(PEOPLE);
  }
}

/** Nothing typed: the names used here lately. Otherwise names with a word that starts with what's typed. */
export function suggestNames(typed: string, people: string[], recent: string[], max = 5): string[] {
  const q = typed.trim().toLowerCase();
  if (!q) return recent.slice(0, max);
  const all = [...recent, ...people].filter((n, i, list) => list.findIndex((x) => same(x, n)) === i);
  return all.filter((n) => !same(n, q) && (n.toLowerCase().startsWith(q) || n.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))).slice(0, max);
}
