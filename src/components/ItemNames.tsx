import { useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cx } from "@/components/ui";
import { MAX_NAME } from "@/lib/pieces";

/**
 * What each piece is: "Condenser", "Compressor". Every one is optional, for
 * packing slips nobody can read. Folded away until it's wanted.
 */
export function ItemNames({ count, names, onChange, startOpen = false }: { count: number; names: string[]; onChange: (names: string[]) => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen || names.some((x) => x.trim()));
  const list = useRef<HTMLUListElement>(null);
  const rows = Array.from({ length: count }, (_, i) => names[i] ?? "");
  const named = rows.filter((x) => x.trim()).length;
  const set = (i: number, name: string) => {
    // Names past the count are kept while typing, in case the count goes back up.
    const next = Array.from({ length: Math.max(count, names.length) }, (_, k) => names[k] ?? "");
    next[i] = name;
    onChange(next);
  };
  return (
    <div className="flex flex-col overflow-hidden rounded-[12px] border border-line bg-panel">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="vw-press flex min-h-12 items-center justify-between gap-3 px-3.5 text-left text-[14px] text-ink lowercase">
        {count > 1 ? "Name each item" : "Name the item"}
        <span className="flex items-center gap-2 text-[12px] text-faint">
          {named ? `${named} of ${count} named` : "optional"}
          <ChevronDown aria-hidden className={cx("size-4 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open ? (
        <>
          <p className="m-0 border-t border-hair px-3.5 pt-2.5 pb-1 text-[13px] leading-snug text-dim">Prints on the label. Leave blank if you're not sure.</p>
          <ul ref={list} className="m-0 flex list-none flex-col gap-2 p-2.5">
            {rows.map((name, i) => (
              <li key={i} className="flex items-center gap-2.5">
                <span className="w-7 shrink-0 text-right font-sans text-[16px] font-semibold text-dim tabular-nums">{i + 1}</span>
                <input
                  className="field min-w-0 flex-1"
                  aria-label={`Item ${i + 1} name`}
                  placeholder={i === 0 ? "e.g. Condenser" : ""}
                  maxLength={MAX_NAME}
                  autoComplete="off"
                  enterKeyHint={i < count - 1 ? "next" : "done"}
                  value={name}
                  onChange={(e) => set(i, e.target.value)}
                  onKeyDown={(e) => {
                    // Enter goes to the next item; it must not receive the delivery.
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    const next = list.current?.querySelectorAll("input")[i + 1];
                    if (next) next.focus();
                    else e.currentTarget.blur();
                  }}
                />
                {i > 0 && !name && rows[i - 1].trim() ? (
                  <button type="button" aria-label={`Item ${i + 1} same as above`} onClick={() => set(i, rows[i - 1])} className="vw-press min-h-11 shrink-0 rounded-[8px] border border-line px-2.5 text-[12px] text-dim">
                    same
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
