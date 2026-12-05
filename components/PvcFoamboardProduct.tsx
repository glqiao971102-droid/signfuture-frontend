"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { useCart } from "@/components/CartProvider";
import ArtworkUpload from "@/components/ArtworkUpload";
import DraftPaperAddon from "@/components/DraftPaperAddon";
import { api } from "@/lib/api";
import { tierIndex } from "@/lib/tier";
import { PVC_PRICE } from "@/lib/pvcFoamboardPrices";
import RemarkField from "@/components/RemarkField";
import { draftTierTotals, draftSizeLabel, draftIncomplete, type DraftPaperCfg } from "@/lib/draftPaperAddon";

const PRODUCT_NAME = "PVC Foamboard";
const PRODUCT_HREF = "/catalog/pvc-foamboard";

// Options from the old Sign Future PVC Foamboard product page.
const FINISHING = ["Diecut Only", "Diecut + UV Printing"];
const THICKNESS = ["3mm", "5mm", "10mm", "15mm", "18mm", "25mm", "30mm"];
const HEIGHTS = [6, 12, 18, 24, 30, 36, 48];
const WIDTHS = [6, 12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72, 78, 84, 90, 96];
// Single combined size list: 6in(H) x 6in(W) ... 48in(H) x 96in(W) (width >= height).
const SIZE_OPTIONS: { label: string; h: number; w: number }[] = [];
HEIGHTS.forEach((h) =>
  WIDTHS.forEach((w) => {
    if (w >= h) SIZE_OPTIONS.push({ label: `${h}in(H) x ${w}in(W)`, h, w });
  }),
);


const COLLECT = [
  { key: "normal", label: "4 Working Days", img: "collect-4-working-days.png", mult: 1 },
  { key: "quick3", label: "3 Working Days", img: "collect-3-working-days.png", mult: 1.45 },
  { key: "rush2", label: "2 Working Days", img: "collect-2-working-days.png", mult: 1.55 },
  { key: "next", label: "Next Working Days", img: "collect-next-working-days.png", mult: 1.65 },
];

const money = (v: number) => "RM " + v.toFixed(2);

// collect-date calc (mirrors the banner: skip Sundays, after-12:30/Fri-late/Sun pushes start)
const formatDate = (d: Date) =>
  d.toLocaleDateString("en-MY", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
const startDate = () => {
  const now = new Date();
  const day = now.getDay();
  const afterCutoff = now.getHours() > 12 || (now.getHours() === 12 && now.getMinutes() >= 30);
  const fridayLate = day === 5 && now.getHours() >= 18;
  const start = new Date(now);
  if (afterCutoff || fridayLate || day === 0) start.setDate(start.getDate() + 1);
  while (start.getDay() === 0) start.setDate(start.getDate() + 1);
  return start;
};
const addWorkingDays = (days: number) => {
  const date = startDate();
  let added = 0;
  while (added < days) {
    date.setDate(date.getDate() + 1);
    if (date.getDay() !== 0) added += 1;
  }
  return date;
};

export default function PvcFoamboardProduct() {
  const { user } = useAuth();
  const { add } = useCart();

  const [finishing, setFinishing] = useState(FINISHING[0]);
  const [thickness, setThickness] = useState(THICKNESS[0]);
  const [sizeLabel, setSizeLabel] = useState("24in(H) x 24in(W)");
  const [collect, setCollect] = useState(COLLECT[0].key);
  // 'Next Working Days' closes daily at 4pm; re-checked on a timer.
  const [nowHour, setNowHour] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNowHour(new Date().getHours());
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);
  const nextClosed = nowHour !== null && nowHour >= 16;
  useEffect(() => {
    if (nextClosed && collect === "next") setCollect(COLLECT[0].key);
  }, [nextClosed, collect]);
  const [qty, setQty] = useState(1);
  const [remark, setRemark] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [artwork, setArtwork] = useState("");
  const [artworkFile, setArtworkFile] = useState<File | null>(null);
  const [artworkQty, setArtworkQty] = useState("");
  const [draft, setDraft] = useState<DraftPaperCfg | null>(null);
  const [added, setAdded] = useState(false);
  const [viewerSrc, setViewerSrc] = useState<string | null>(null);
  const [collectDates, setCollectDates] = useState<Record<string, string>>({});

  useEffect(() => {
    setCollectDates({
      normal: formatDate(addWorkingDays(4)),
      quick3: formatDate(addWorkingDays(3)),
      rush2: formatDate(addWorkingDays(2)),
      next: formatDate(addWorkingDays(1)),
    });
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewerSrc(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const collectOpt = COLLECT.find((c) => c.key === collect)!;
  const sizeOpt = SIZE_OPTIONS.find((o) => o.label === sizeLabel) || SIZE_OPTIONS[0];
  const areaSqft = (sizeOpt.h * sizeOpt.w) / 144;
  // Per-size price from the PVC foamboard price table (RM per piece), chosen by
  // finishing (Diecut Only / Diecut + UV Printing) x thickness x size, then x qty.
  const finishKey = finishing.includes("UV Printing") ? "uv" : "die";
  const thickKey = thickness.replace("mm", "");
  const sizeKey = `${sizeOpt.h}x${sizeOpt.w}`;
  const baseTiers = PVC_PRICE[finishKey]?.[thickKey]?.[sizeKey] ?? [0, 0, 0, 0];
  // Optional Draft Paper proof folded into the SAME line (per piece, base rate).
  const draftTiers = draft?.enabled ? draftTierTotals(draft, qty) : [0, 0, 0, 0];
  const tierTotals = baseTiers.map((v, i) => Math.max(0, v * qty * collectOpt.mult) + (draftTiers[i] ?? 0));
  const total = tierTotals[tierIndex(user?.tier)];
  const agents = [
    { name: "Agent Price", price: tierTotals[0] },
    { name: "Silver Agent Price", price: tierTotals[1] },
    { name: "Gold Agent Price", price: tierTotals[2] },
    { name: "Diamond Agent Price", price: tierTotals[3] },
  ];

  const addToCart = async () => {
    if (!agreed) return;
    // This line can carry TWO files: the PVC Foamboard artwork + (optional) the
    // customer's own Draft Paper file. The draft file is named "Draft Paper
    // (<scale>) - <name>" so the Job Order renders it as a labelled draft thumbnail.
    const artworks: { url: string; name: string }[] = [];
    if (artworkFile) {
      try {
        const __up = await api.uploadArtwork(artworkFile);
        artworks.push({ url: __up.url, name: artworkFile.name });
      } catch { /* keep going; artwork can be re-attached later */ }
    }
    if (draft?.enabled && draft.file) {
      try {
        const __dp = await api.uploadArtwork(draft.file);
        artworks.push({ url: __dp.url, name: `Draft Paper (${draft.scale}) - ${draft.fileName}` });
      } catch { /* keep going */ }
    }
    // Made-to-order CNC-cut product — deliverable, even though cross-listed under Materials.
    const draftMeta = draft?.enabled ? ` · Draft Size: ${draftSizeLabel(draft)} · Draft Scale: ${draft.scale}` : "";
    const draftSpec = draft?.enabled ? { draftPaper: { width: draft.width, height: draft.height, unit: draft.unit } } : {};
    add({ artworks: artworks.length ? artworks : undefined, label: PRODUCT_NAME, href: PRODUCT_HREF, price: total, image: "/products/pvc-foamboard-hero.png", deliverable: true, tierPrices: tierTotals, spec: { pricer: "lookup", key: "pvc-foamboard", path: [finishKey, thickKey, sizeKey], collect, qty, ...draftSpec }, meta: `Material: PVC Foamboard · Thickness: ${thickness} · Size: ${sizeOpt.label} · Finishing: ${finishing} · Qty: ${qty} · Artwork: ${artworkQty}${draftMeta} · ${collectOpt.label} · Remark: ${remark.trim() || "—"}` });
    setAdded(true);
  };

  return (
    <div className="xprod">
      {/* ---- hero (single banner-style image) ---- */}
      <section className="xprod-hero">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/products/pvc-foamboard-hero.png"
          alt="Custom PVC Foamboard — CNC Cut, premium quality"
          className="xprod-hero-img"
        />
      </section>

      {/* ---- options + live quote ---- */}
      <div className="xprod-grid">
        {/* LEFT: options */}
        <section className="xprod-panel">
          <div className="xprod-head"><span className="xprod-head-icon" aria-hidden="true">▤</span><h2 className="xprod-stitle" data-kicker="Options">PVC Foamboard Order</h2></div>

          <div className="xprod-field" data-icon="▤">
            <label>Choose Material</label>
            <div className="xprod-fixedfield">PVC Foamboard</div>
          </div>

          <div className="xprod-field" data-icon="✎">
            <label>Surface Finishing</label>
            <select value={finishing} onChange={(e) => setFinishing(e.target.value)} disabled={FINISHING.length === 1}>
              {FINISHING.map((o) => <option key={o}>{o}</option>)}
            </select>
          </div>

          <div className="xprod-field" data-icon="▦">
            <label>PVC Thickness</label>
            <select value={thickness} onChange={(e) => setThickness(e.target.value)} disabled={THICKNESS.length === 1}>
              {THICKNESS.map((o) => <option key={o}>{o}</option>)}
            </select>
          </div>

          <div className="xprod-field" data-icon="⤢">
            <label>Size (inch)</label>
            <select value={sizeLabel} onChange={(e) => setSizeLabel(e.target.value)} disabled={SIZE_OPTIONS.length === 1}>
              {SIZE_OPTIONS.map((o) => (
                <option key={o.label} value={o.label}>{o.label}</option>
              ))}
            </select>
          </div>

          <RemarkField value={remark} onChange={setRemark} />

          <ArtworkUpload
            qty={artworkQty}
            onQty={setArtworkQty}
            fileName={artwork}
            onFile={(f) => { setArtworkFile(f); setArtwork(f?.name ?? ""); }}
          />

          <DraftPaperAddon
            productH={sizeOpt.h}
            productW={sizeOpt.w}
            quantity={qty}
            tierIdx={tierIndex(user?.tier)}
            value={draft}
            onChange={setDraft}
          />

          {/* Collect Date sits last in the form, matching the Inkjet pages. */}
          <div className="xprod-collectp">
            <h3>Collect Date</h3>
            <div className="xprod-collect-grid">
              {COLLECT.map((c) => (
                <label
                  key={c.key}
                  className={`xprod-collect-opt${collect === c.key ? " is-selected" : ""}${c.key === "next" && nextClosed ? " is-disabled" : ""}`}
                >
                  <input
                    type="radio"
                    name="pvccollect"
                    checked={collect === c.key}
                    disabled={c.key === "next" && nextClosed}
                    onChange={() => setCollect(c.key)}
                  />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/apps/banner/assets/${c.img}`} alt={c.label} />
                  <button
                    type="button"
                    className="xprod-zoom"
                    aria-label={`Zoom ${c.label}`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setViewerSrc(`/apps/banner/assets/${c.img}`);
                    }}
                  />
                  <strong>{c.label}</strong>
                </label>
              ))}
            </div>
          </div>

          {/* Upload artwork (unchanged) */}

        </section>

        {/* RIGHT: two separate frames — Product Detail + Order */}
        <div className="xprod-summary-col">
          <aside className="xprod-summary">
            <div className="xprod-head"><span className="xprod-head-icon" aria-hidden="true">◈</span><h2 className="xprod-stitle" data-kicker="Live Quote">Product Detail</h2></div>
            <div className="xprod-summary-list">
              <div className="xprod-sline"><span data-icon="▤">Material</span><strong>PVC Foamboard</strong></div>
              <div className="xprod-sline"><span data-icon="▦">Thickness</span><strong>{thickness}</strong></div>
              <div className="xprod-sline"><span data-icon="⤢">Size</span><strong>{sizeOpt.h} x {sizeOpt.w} in</strong></div>
              <div className="xprod-sline"><span data-icon="▦">Total Area</span><strong>{areaSqft.toFixed(2)} sq.ft.</strong></div>
              <div className="xprod-sline is-wide"><span data-icon="✎">Finishing</span><strong>{finishing}</strong></div>
              <div className="xprod-sline is-wide">
                <span data-icon="▣">Collect</span>
                <strong>
                  {collectOpt.label}
                  {collectDates[collect] ? ` / ${collectDates[collect]}` : ""}
                </strong>
              </div>
            </div>
          </aside>

          <aside className="xprod-summary">
            <div className="xprod-order" style={{ border: 0, background: "transparent", boxShadow: "none", margin: 0, padding: 0 }}>
              <h3>Order Summary</h3>
              <div className="xprod-agents">
                {agents.map((a) => (
                  <div key={a.name} className="xprod-agent">
                    <span>{a.name}</span>
                    <strong>{money(a.price)}</strong>
                  </div>
                ))}
              </div>

              <div className="xprod-qrow">
                <span>Quantity</span>
                <div className="xprod-stepper">
                  <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
                  <input type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
                  <button type="button" onClick={() => setQty((q) => q + 1)}>+</button>
                </div>
              </div>

              <label className="xprod-term">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>I agree to the <a href="#" onClick={(e) => e.preventDefault()}>Terms and Conditions</a></span>
              </label>

              <button type="button" className="xprod-addcart" disabled={!agreed || !artworkQty || !artwork || draftIncomplete(draft)} onClick={addToCart}>
                Add to Cart
              </button>

              {added && (
                <div className="xprod-added">
                  <span>✓ {PRODUCT_NAME} added to cart — {money(agents[0].price)}</span>
                  <Link href="/cart">View Cart →</Link>
                </div>
              )}

              <p className="xprod-tolerance">
                Finished goods may differ 0.1 mm – 5.0 mm from the actual size.
              </p>
            </div>
          </aside>
        </div>
      </div>

      <div className="xs-back">
        <Link href="/category/mounting" className="back-link">
          ← Back to Mounting
        </Link>
      </div>

      {/* image viewer / lightbox */}
      {viewerSrc && (
        <div
          className="xprod-viewer is-open"
          onClick={(e) => {
            if (e.target === e.currentTarget) setViewerSrc(null);
          }}
        >
          <div className="xprod-viewer-card">
            <button
              type="button"
              className="xprod-viewer-close"
              aria-label="Close preview"
              onClick={() => setViewerSrc(null)}
            >
              ×
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={viewerSrc} alt="Collect date preview" />
          </div>
        </div>
      )}
    </div>
  );
}
