"use client";

/**
 * Draft Paper ADD-ON — an optional proof printed alongside the main product
 * (PVC Foamboard, Acrylic Sheet, …). Renders as a toggle directly under the
 * Artwork Quantity selector; ticking it opens a centered modal to pick the draft
 * paper size (pre-filled with the product's own size) and tell production whether
 * the uploaded artwork is at real size or drawn 10× smaller.
 *
 * The chosen config flows up via `onChange`; the parent folds its price into the
 * order total and records it in the order meta (so the admin order + Job Order
 * PDF both show it), and into the pricing `spec` so the server re-prices it.
 *
 * The product pages are rendered directly (not inside an iframe), so a plain
 * position:fixed overlay centres in the viewport — no scroll gymnastics needed.
 */

import { useEffect, useState } from "react";
import {
  DRAFT_UNITS,
  draftTierTotals,
  draftWidthOverMax,
  type DraftPaperCfg,
  type DraftScale,
} from "@/lib/draftPaperAddon";
import styles from "./DraftPaperAddon.module.css";

const money = (v: number) => "RM " + v.toFixed(2);

export default function DraftPaperAddon({
  productH,
  productW,
  quantity,
  tierIdx,
  value,
  onChange,
}: {
  productH: number;
  productW: number;
  quantity: number;
  tierIdx: number;
  value: DraftPaperCfg | null;
  onChange: (cfg: DraftPaperCfg | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [h, setH] = useState(String(productH));
  const [w, setW] = useState(String(productW));
  const [unit, setUnit] = useState("in");
  const [scale, setScale] = useState<DraftScale>("");
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");

  // Escape closes the modal (cancel).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const openModal = (from: DraftPaperCfg | null) => {
    if (from) {
      setH(String(from.height));
      setW(String(from.width));
      setUnit(from.unit || "in");
      setScale(from.scale);
      setFile(from.file ?? null);
      setFileName(from.fileName ?? "");
    } else {
      // First time: prefill with the product's own size.
      setH(String(productH));
      setW(String(productW));
      setUnit("in");
      setScale("");
      setFile(null);
      setFileName("");
    }
    setOpen(true);
  };

  const onToggle = (checked: boolean) => {
    if (checked) openModal(value);
    else onChange(null);
  };

  const working = { width: Number(w) || 0, height: Number(h) || 0, unit };
  const overMax = draftWidthOverMax({ width: working.width, unit });
  const valid = working.width > 0 && working.height > 0 && !overMax && !!scale && !!fileName;
  const addon = draftTierTotals(working, quantity)[tierIdx] ?? 0;

  const save = () => {
    if (!valid) return;
    onChange({ enabled: true, width: working.width, height: working.height, unit, scale, file, fileName });
    setOpen(false);
  };

  const committed = !!value?.enabled;
  const committedPrice = committed
    ? draftTierTotals({ width: value!.width, height: value!.height, unit: value!.unit }, quantity)[tierIdx] ?? 0
    : 0;

  return (
    <div className={styles.wrap}>
      <label className={styles.toggle}>
        <input type="checkbox" checked={committed} onChange={(e) => onToggle(e.target.checked)} />
        <span className={styles.toggleText}>
          <span className={styles.toggleTitle}>Add Draft Paper (optional)</span>
          <span className={styles.toggleHint}>
            A printed draft paper proof of your artwork, produced together with this order — no
            separate order needed.
          </span>
        </span>
      </label>

      {committed && (
        <div className={styles.summary}>
          <span className={styles.summaryText}>
            <b>Draft Paper</b> — {value!.height}
            {value!.unit}(H) × {value!.width}
            {value!.unit}(W) · {value!.scale}
            {value!.fileName ? ` · 📎 ${value!.fileName}` : ""}
            {"  "}
            <button type="button" className={styles.editBtn} onClick={() => openModal(value)}>
              Edit
            </button>
          </span>
          <span className={styles.summaryPrice}>+{money(committedPrice)}</span>
        </div>
      )}

      {open && (
        <div
          className={styles.overlay}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className={styles.card} role="dialog" aria-modal="true" aria-label="Draft paper options">
            <h3 className={styles.cardTitle}>Draft Paper</h3>
            <p className={styles.cardDesc}>
              Choose the draft paper size (pre-filled with your product size) and tell production
              whether your uploaded artwork file is at the real size, or drawn 10× smaller.
            </p>

            <div className={styles.row}>
              <div className={styles.field}>
                <label>Height</label>
                <input
                  type="number"
                  min={0}
                  value={h}
                  onChange={(e) => setH(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label>Width</label>
                <input
                  type="number"
                  min={0}
                  value={w}
                  onChange={(e) => setW(e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label>Unit</label>
                <select value={unit} onChange={(e) => setUnit(e.target.value)}>
                  {DRAFT_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {overMax && <p className={styles.warn}>Draft paper width is capped at 60 in (roll width).</p>}

            <div className={styles.scaleLabel}>File scale</div>
            <div className={styles.scaleRow}>
              {([
                { v: "Original", label: "Original file (1:1)" },
                { v: "10x Reduced", label: "10× Reduced" },
              ] as { v: DraftScale; label: string }[]).map((o) => (
                <button
                  key={o.v}
                  type="button"
                  className={`${styles.scaleOpt}${scale === o.v ? " " + styles.scaleOptActive : ""}`}
                  onClick={() => setScale(o.v)}
                >
                  {o.label}
                </button>
              ))}
            </div>

            <div className={styles.fileLabel}>Draft paper file</div>
            <label className={styles.fileField}>
              <span className={fileName ? styles.fileChosen : undefined}>
                {fileName ? `✓ ${fileName}` : "Upload your draft paper file"}
              </span>
              <input
                type="file"
                accept=".ai,.pdf,.jpg,.jpeg,.png,.zip"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  setFileName(f?.name ?? "");
                }}
              />
            </label>

            <div className={styles.priceLine}>
              <span className={styles.priceLabel}>
                Draft paper price{quantity > 1 ? ` (× ${quantity})` : ""}
              </span>
              <span className={styles.priceValue}>+{money(addon)}</span>
            </div>

            <div className={styles.actions}>
              <button type="button" className={styles.cancelBtn} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" className={styles.saveBtn} disabled={!valid} onClick={save}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
