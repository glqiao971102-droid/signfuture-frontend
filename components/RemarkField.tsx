"use client";

export const REMARK_MAX = 200;

/**
 * Shared customer "Remark" field for product configuration pages (the xprod
 * layout). The product keeps its own `remark` state and includes
 * `Remark: ${remark.trim() || "—"}` in the cart `meta`, so the note flows through
 * checkout into the order's options and shows on the admin order AND the Job
 * Order PDF. Matches the inline markup already used by Easel Stand / H-Stand.
 */
export default function RemarkField({
  value,
  onChange,
  placeholder = "Any notes or special requests for this order (optional)...",
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="xprod-field">
      <span className="xprod-remark-label">
        Remark <span className="xprod-optional">(Optional)</span>
      </span>
      <div className="xprod-textarea-wrap">
        <textarea
          maxLength={REMARK_MAX}
          value={value}
          onChange={(e) => onChange(e.target.value.slice(0, REMARK_MAX))}
          placeholder={placeholder}
        />
        <span className="xprod-charcount">{value.length} / {REMARK_MAX}</span>
      </div>
    </label>
  );
}
