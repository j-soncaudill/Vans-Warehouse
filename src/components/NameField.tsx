import { useEffect, useState } from "react";
import { cx } from "@/components/ui";
import { peopleNames, recentNames, suggestNames } from "@/lib/names";

/**
 * A name box with names to tap under it. The row keeps its height even when
 * it's empty, so the button below never jumps out from under a thumb.
 */
export function NameField({
  id,
  value,
  onChange,
  placeholder = "Sign your name",
  autoFocus,
  required = true,
  big = true,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  required?: boolean;
  big?: boolean;
}) {
  const [people, setPeople] = useState<string[]>([]);
  const [recent] = useState(recentNames);
  useEffect(() => {
    let live = true;
    void peopleNames().then((n) => live && setPeople(n));
    return () => {
      live = false;
    };
  }, []);
  const list = suggestNames(value, people, recent);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <input
        id={id}
        autoFocus={autoFocus}
        required={required}
        maxLength={80}
        autoComplete="off"
        autoCapitalize="words"
        className={cx("field", big && "h-14 text-[17px]")}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div role="group" aria-label="Names to pick" className="flex h-12 items-center gap-2 overflow-x-auto">
        {list.map((n) => (
          <button
            key={n}
            type="button"
            // Keep the keyboard where it is.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onChange(n)}
            className="vw-press h-12 shrink-0 rounded-[10px] border border-line bg-raised px-3.5 text-[15px] whitespace-nowrap text-ink"
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}
