import { Check } from "lucide-react";
import { LocationPicker } from "@/components/LocationPicker";
import { NameField } from "@/components/NameField";
import { ItemNames } from "@/components/ItemNames";
import { JobInput } from "@/components/JobInput";
import { PmPicker, VendorPicker } from "@/components/VendorPicker";
import { Field, Stepper, YesNoBlank, cx } from "@/components/ui";
import { MAX_PIECES } from "@/lib/pieces";
import { COLOR_HEX, COLOR_TAGS, type FormValues } from "@/lib/form";

type TextKey = "poNumber" | "deliveredBy";

const thisMonth = () => new Date().toISOString().slice(0, 7);

/** "Legacy box": here before Floorcast. Its arrival month is a guess, and optional. */
function LegacySwitch({ values, onChange }: { values: FormValues; onChange: (patch: Partial<FormValues>) => void }) {
  return (
    <div className="-mb-1 flex flex-col gap-3">
      <button
        id="f-legacy"
        type="button"
        role="switch"
        aria-checked={values.legacy}
        aria-label="Legacy box, here before Floorcast"
        onClick={() => onChange({ legacy: !values.legacy, ...(values.legacy ? { legacyMonth: "" } : {}) })}
        className={cx(
          "vw-press inline-flex h-12 items-center gap-2 self-start rounded-full border px-3 font-mono text-[13px] lowercase",
          values.legacy ? "border-amber bg-amber/15 text-amber" : "border-line bg-panel text-dim",
        )}
      >
        <span aria-hidden className={cx("size-2 rounded-full", values.legacy ? "bg-amber" : "bg-faint")} />
        legacy box
      </button>
      {values.legacy ? (
        <Field label="About when did it arrive?" htmlFor="f-legacy-month" hint="optional">
          <input
            id="f-legacy-month"
            type="month"
            className="field"
            max={thisMonth()}
            value={values.legacyMonth}
            onChange={(e) => onChange({ legacyMonth: e.target.value })}
          />
        </Field>
      ) : null}
    </div>
  );
}

/** Every field the floor fills in by hand. Only Job is required. */
export function PackageForm({
  values,
  onChange,
  withLocation = false,
}: {
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  /** Receive only. Later changes go through Move so the history stays complete. */
  withLocation?: boolean;
}) {
  const text = (key: TextKey, id: string, label: string, opts: { placeholder?: string; max?: number; mono?: boolean } = {}) => (
    <Field label={label} htmlFor={id} hint="optional">
      <input
        id={id}
        className={cx("field", opts.mono && "code")}
        maxLength={opts.max ?? 120}
        autoComplete="off"
        placeholder={opts.placeholder}
        value={values[key]}
        onChange={(e) => onChange({ [key]: e.target.value })}
      />
    </Field>
  );

  const job = (
      <Field label="Job" htmlFor="f-job" hint="required">
        <JobInput id="f-job" value={values.jobName} onChange={(jobName) => onChange({ jobName })} />
      </Field>
  );
  const sameAsVendor = Boolean(values.vendor.trim()) && values.deliveredBy.trim().toLowerCase() === values.vendor.trim().toLowerCase();
  const details = (
    <>
      {text("poNumber", "f-po", "PO number", { placeholder: "PO #", max: 60, mono: true })}
      <Field label="Vendor" htmlFor="f-vendor" hint="optional">
        {/* "Same as vendor" stays in step when the vendor changes. */}
        <VendorPicker id="f-vendor" value={values.vendor} onChange={(vendor) => onChange({ vendor, ...(sameAsVendor ? { deliveredBy: vendor } : {}) })} />
      </Field>
      <div className="grid grid-cols-2 items-start gap-2.5 *:min-w-0">
        <div className="flex flex-col gap-2">
          {text("deliveredBy", "f-delivered", "Delivered by", { placeholder: "Carrier or driver" })}
          <button
            id="f-delivered-same"
            type="button"
            role="switch"
            aria-checked={sameAsVendor}
            disabled={!values.vendor.trim()}
            onClick={() => onChange({ deliveredBy: sameAsVendor ? "" : values.vendor.trim() })}
            className={cx(
              "vw-press flex min-h-12 items-center gap-2 rounded-[var(--radius-box)] border px-3 text-left text-[13px] disabled:opacity-40",
              sameAsVendor ? "border-cyan bg-cyan/10 text-cyan" : "border-line bg-panel text-dim",
            )}
          >
            <span aria-hidden className={cx("flex size-4 shrink-0 items-center justify-center rounded-[4px] border", sameAsVendor ? "border-cyan bg-cyan" : "border-faint")}>
              {sameAsVendor ? <Check className="size-3 text-cyan-ink" strokeWidth={3.5} /> : null}
            </span>
            Same as vendor
          </button>
        </div>
        <Field label="Received by" htmlFor="f-received" hint="optional">
          <NameField id="f-received" big={false} required={false} placeholder="Who signed" value={values.receivedBy} onChange={(receivedBy) => onChange({ receivedBy })} />
        </Field>
      </div>
      <Field label="PM" htmlFor="f-pm" hint="optional">
        <PmPicker id="f-pm" value={values.pm} onChange={(pm) => onChange({ pm })} />
      </Field>

      <Field label="Quantities / attributes" htmlFor="f-qty" hint="optional">
        <textarea
          id="f-qty"
          rows={2}
          className="field resize-y"
          maxLength={1000}
          placeholder="Size, contents, anything on the box"
          value={values.quantities}
          onChange={(e) => onChange({ quantities: e.target.value })}
        />
      </Field>

      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Packing slip" htmlFor="f-slip">
          <YesNoBlank id="f-slip" value={values.packingSlip} onChange={(v) => onChange({ packingSlip: v })} />
        </Field>
        <Field label="Damage" htmlFor="f-damage">
          <YesNoBlank id="f-damage" value={values.damaged} onChange={(v) => onChange({ damaged: v })} />
        </Field>
      </div>
    </>
  );
  const color = (
      <Field label={values.colorTag ? `color tag · ${values.colorTag.toLowerCase()}` : "color tag"} htmlFor="f-color">
        <div id="f-color" role="radiogroup" className="grid grid-cols-8 gap-1.5">
          {COLOR_TAGS.map((tag) => {
            const on = values.colorTag === tag;
            return (
              <button
                key={tag}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={tag}
                title={tag}
                onClick={() => onChange({ colorTag: on ? "" : tag })}
                style={{ background: COLOR_HEX[tag] }}
                className={cx(
                  "vw-press flex h-11 items-center justify-center rounded-[6px]",
                  tag === "Black" && "border border-[#2a4a52]",
                  on && "vw-ring shadow-[0_0_0_2px_#05080a,0_0_0_4px_var(--color-cyan)]",
                )}
              >
                {on ? <Check aria-hidden className={cx("vw-tap size-5", tag === "White" || tag === "Yellow" ? "text-black" : "text-white")} strokeWidth={3.5} /> : null}
              </button>
            );
          })}
        </div>
      </Field>
  );
  const pieces = withLocation ? (
      <Field label="How many boxes or pieces?" htmlFor="f-pieces">
        <div id="f-pieces" className="flex items-center justify-between gap-3 rounded-[12px] border border-line bg-panel p-2 pl-3.5">
          <span className="text-[13px] leading-snug text-dim">{values.pieces > 1 ? `${values.pieces} labels, one for each` : "1 label"}</span>
          <Stepper big label="pieces" value={values.pieces} min={1} max={MAX_PIECES} onChange={(n) => onChange({ pieces: n })} />
        </div>
        <div className="mt-2">
          <ItemNames count={values.pieces} names={values.pieceNames ?? []} onChange={(pieceNames) => onChange({ pieceNames })} />
        </div>
      </Field>
  ) : null;
  const location = withLocation ? (
        <Field label="Last known location" htmlFor="f-location" hint="required">
          <LocationPicker id="f-location" value={values.location} onChange={(location) => onChange({ location })} />
        </Field>
      
  ) : null;
  const notes = (
      <Field label="Notes" htmlFor="f-notes" hint="optional">
        <textarea
          id="f-notes"
          rows={3}
          className="field resize-y"
          maxLength={2000}
          placeholder="Anything the floor should know"
          value={values.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
        />
      </Field>
  );

  // A legacy box (here before Floorcast) only needs job, place and photo; the rest folds away.
  if (values.legacy) {
    return (
      <div className="flex flex-col gap-4">
        <LegacySwitch values={values} onChange={onChange} />
        {job}
        {pieces}
        {color}
        {location}
        <details className="vw-details group rounded-[var(--radius-box)] border border-line bg-panel/60">
          <summary className="vw-press flex min-h-12 cursor-pointer list-none items-center justify-between px-3.5 text-[14px] text-dim lowercase">
            more details <span className="text-[13px] text-faint">optional</span>
          </summary>
          <div className="flex flex-col gap-4 border-t border-hair px-3.5 pt-3.5 pb-4">
            {details}
            {notes}
          </div>
        </details>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <LegacySwitch values={values} onChange={onChange} />
      {job}
      {pieces}
      {details}
      {color}
      {location}
      {notes}
    </div>
  );
}
