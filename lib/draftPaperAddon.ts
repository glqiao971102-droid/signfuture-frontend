/**
 * Draft Paper ADD-ON pricing — shared by the product components that offer a
 * draft-paper proof alongside the main item (PVC Foamboard, Acrylic Sheet, …).
 *
 * It mirrors the server's `draft-paper` area config (app/services/pricers/
 * area_pricer.ts) EXACTLY so the price shown on the product page equals the price
 * the backend re-computes on order (anti-tampering). The add-on is priced per
 * sq.ft at the draft-paper rate and multiplied by the PRODUCT quantity (per the
 * business rule: one proof per piece), at the base rate — the collect-speed
 * multiplier applies to the main product only, not the proof.
 */

/** RM per sq.ft by tier [Agent, Silver, Gold, Diamond] — 70gsm draft paper. */
export const DRAFT_PAPER_RATE = [2.2, 2.0, 2.0, 2.0];

/** Draft paper comes off a 60in roll, so width is capped regardless of unit. */
export const DRAFT_MAX_WIDTH_IN = 60;

export const DRAFT_UNIT_TO_INCH: Record<string, number> = {
  in: 1,
  cm: 1 / 2.54,
  mm: 1 / 25.4,
  m: 39.3700787,
  ft: 12,
};

export const DRAFT_UNITS: { value: string; label: string }[] = [
  { value: "in", label: "Inch" },
  { value: "cm", label: "cm" },
  { value: "mm", label: "mm" },
  { value: "m", label: "Meter" },
  { value: "ft", label: "Feet" },
];

export type DraftScale = "" | "Original" | "10x Reduced";

export type DraftPaperCfg = {
  enabled: boolean;
  width: number; // in `unit`
  height: number; // in `unit`
  unit: string; // in | cm | mm | m | ft
  scale: DraftScale;
  /** The customer's OWN draft paper file (separate from the product artwork).
   *  Held only until add-to-cart, where it is uploaded and attached to the SAME
   *  line as a second artwork named "Draft Paper (<scale>) - <fileName>". */
  file?: File | null;
  fileName?: string;
};

const round = (n: number) => Math.round(n * 100) / 100;

export function draftAreaSqft(cfg: { width: number; height: number; unit: string }): number {
  const f = DRAFT_UNIT_TO_INCH[cfg.unit] ?? 1;
  return (Number(cfg.height) || 0) * f * ((Number(cfg.width) || 0) * f) / 144;
}

/** Add-on line totals [Agent, Silver, Gold, Diamond] = area × rate × productQty. */
export function draftTierTotals(
  cfg: { width: number; height: number; unit: string },
  quantity: number,
): number[] {
  const area = draftAreaSqft(cfg);
  const qty = Math.max(1, Math.floor(Number(quantity) || 1));
  return DRAFT_PAPER_RATE.map((r) => Math.max(0, round(area * r * qty)));
}

export function draftWidthOverMax(cfg: { width: number; unit: string }): boolean {
  const f = DRAFT_UNIT_TO_INCH[cfg.unit] ?? 1;
  return (Number(cfg.width) || 0) * f > DRAFT_MAX_WIDTH_IN + 1e-9;
}

/** True when a draft-paper add-on is switched on but not yet valid to order
 *  (missing scale / size / its own uploaded file). */
export function draftIncomplete(cfg: DraftPaperCfg | null): boolean {
  if (!cfg?.enabled) return false;
  return (
    !cfg.scale ||
    !(Number(cfg.width) > 0) ||
    !(Number(cfg.height) > 0) ||
    draftWidthOverMax(cfg) ||
    !cfg.fileName
  );
}

/** Size label for the order meta, e.g. "24in(H) x 24in(W)". */
export function draftSizeLabel(cfg: { width: number; height: number; unit: string }): string {
  const u = cfg.unit || "in";
  return `${cfg.height}${u}(H) x ${cfg.width}${u}(W)`;
}
