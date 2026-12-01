"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { useCart } from "@/components/CartProvider";
import RemarkField from "@/components/RemarkField";
import { api } from "@/lib/api";

const FINISHING = ["Printing with Stand", "Printing Only", "Stand Only"];
const PRINT_TECH = ["UV Ink 1200dpi"];
const MATERIAL = "Black Back Tarpaulin 440gsm";

// Eyelet count follows the panel: the taller 2-side board needs four more.
const SIDE = [
  { label: "(W)295cm x (H)95cm (1 Side)",  w: 295, h: 95,  finish: "Welded edge with 24 eyelets" },
  { label: "(W)295cm x (H)200cm (2 Side)", w: 295, h: 200, finish: "Welded edge with 32 eyelets" },
];
const CM2_PER_SQFT = 929.0304;

const COLLECT = [
  { key: "normal", label: "4 Working Days", img: "collect-4-working-days.png", mult: 1 },
  { key: "quick3", label: "3 Working Days", img: "collect-3-working-days.png", mult: 1.45 },
  { key: "rush2", label: "2 Working Days", img: "collect-2-working-days.png", mult: 1.55 },
  { key: "next", label: "Next Working Days", img: "collect-next-working-days.png", mult: 1.65 },
];

// Per-tier price [Agent, Silver, Gold, Diamond] from the price sheet.
// Printing (with Stand / Only) depends on Choose Side; Stand Only is one price.
type Tier4 = number[];
const PRICE: Record<string, Record<string, Tier4>> = {
  "Printing with Stand": { "(W)295cm x (H)95cm (1 Side)": [489.8, 408.2, 408.2, 408.2], "(W)295cm x (H)200cm (2 Side)": [614.6, 512.1, 512.1, 512.1] },
  "Printing Only": { "(W)295cm x (H)95cm (1 Side)": [129.5, 107.9, 107.9, 107.9], "(W)295cm x (H)200cm (2 Side)": [254.2, 211.8, 211.8, 211.8] },
};
const STAND_ONLY_PRICE: Tier4 = [360.3, 300.3, 300.3, 300.3];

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

export default function AluminiumAboardStand100x300Product() {
  const { user } = useAuth();
  const { add } = useCart();
  const [remark, setRemark] = useState("");

  const [finishing, setFinishing] = useState(FINISHING[0]);
  const [tech, setTech] = useState(PRINT_TECH[0]);
  const [side, setSide] = useState(SIDE[0].label);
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
  const [agreed, setAgreed] = useState(false);
  const [artwork, setArtwork] = useState("");
  const [artworkFile, setArtworkFile] = useState<File | null>(null);
  const [added, setAdded] = useState(false);
  const [viewerSrc, setViewerSrc] = useState<string | null>(null);
  const [collectDates, setCollectDates] = useState<Record<string, string>>({});

  // compute collect dates on the client (avoids hydration mismatch from new Date())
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

  const standOnly = finishing === "Stand Only";
  const collectOpt = COLLECT.find((c) => c.key === collect)!;

  const sideOpt = SIDE.find((s) => s.label === side)!;
  // Per-tier live pricing from the price sheet: printing by Finishing + Side;
  // Stand Only is a single price (side-independent).
  const tierUnit: number[] = standOnly
    ? STAND_ONLY_PRICE
    : PRICE[finishing]?.[side] ?? [0, 0, 0, 0];
  const tierTotals = tierUnit.map((v) => Math.max(0, v * qty * collectOpt.mult));
  const total = tierTotals[0];
  const agents = [
    { name: "Agent Price", price: tierTotals[0] },
    { name: "Silver Agent Price", price: tierTotals[1] },
    { name: "Gold Agent Price", price: tierTotals[2] },
    { name: "Diamond Agent Price", price: tierTotals[3] },
  ];

  const addToCart = async () => {
    if (!agreed) return;
    let artworks: { url: string; name: string }[] | undefined;
    if (artworkFile) {
      try {
        const __up = await api.uploadArtwork(artworkFile);
        artworks = [{ url: __up.url, name: artworkFile.name }];
      } catch { /* keep going; artwork can be re-attached later */ }
    }
    add({ artworks, label: "Aluminium Aboard Stand 100cm x 300cm", href: "/catalog/aluminium-aboard-stand-100x300", price: total, image: "/products/aluminium-aboard-stand-100x300-hero.png", meta: `Finishing: ${finishing}${standOnly ? "" : ` · Material: ${MATERIAL} · Printing: ${tech} · Side: ${side} · Material Finishing: ${sideOpt.finish}`} · Qty: ${qty}${standOnly ? "" : ` · ${collectOpt.label}`} · Remark: ${remark.trim() || "—"}` });
    setAdded(true);
  };

  return (
    <div className="xprod">
      {/* ---- hero (single banner-style image) ---- */}
      <section className="xprod-hero">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/products/aluminium-aboard-stand-100x300-hero.png"
          alt="Custom Aluminium Aboard Stand 100cm x 300cm — premium quality"
          className="xprod-hero-img"
        />
      </section>

      {/* ---- options + live quote ---- */}
      <div className="xprod-grid">
        {/* LEFT: options */}
        <section className="xprod-panel">
          <div className="xprod-head">
            <span className="xprod-head-icon" aria-hidden="true">▤</span>
            <h2 className="xprod-stitle" data-kicker="Options">Aluminium Aboard Stand 100cm x 300cm Order</h2>
          </div>

          <div className="xprod-field" data-icon="✎">
            <label>Finishing</label>
            <select value={finishing} onChange={(e) => setFinishing(e.target.value)} disabled={FINISHING.length === 1}>
              {FINISHING.map((o) => <option key={o}>{o}</option>)}
            </select>
          </div>

          {/* A bare stand has no printed panel, so the print options drop out. */}
          {!standOnly && (
            <>
              <div className="xprod-field" data-icon="▤">
                <label>Choose Material</label>
                <select disabled value={MATERIAL}>
                  <option>{MATERIAL}</option>
                </select>
              </div>

              <div className="xprod-field" data-icon="◈">
                <label>Printing</label>
                <select
                  value={tech}
                  onChange={(e) => setTech(e.target.value)}
                  disabled={PRINT_TECH.length === 1}
                >
                  {PRINT_TECH.map((o) => <option key={o}>{o}</option>)}
                </select>
              </div>

              <div className="xprod-field" data-icon="⤢">
                <label>Choose Side</label>
                <select value={side} onChange={(e) => setSide(e.target.value)} disabled={SIDE.length === 1}>
                  {SIDE.map((o) => <option key={o.label}>{o.label}</option>)}
                </select>
              </div>

              {/* Eyelet count is fixed by the chosen panel, so this reads back
                  the side's own finish rather than offering a free choice. */}
              <div className="xprod-field" data-icon="✎">
                <label>Material Finishing</label>
                <select disabled value={sideOpt.finish}>
                  <option>{sideOpt.finish}</option>
                </select>
              </div>

              <label className="xprod-artwork">
                <span>Upload your Artwork</span>
                <input
                  type="file"
                  accept=".ai,.pdf,.jpg,.jpeg,.png,.zip"
                  onChange={(e) => { const f = e.target.files?.[0] ?? null; setArtworkFile(f); setArtwork(f?.name ?? ""); }}
                />
                {artwork && <span className="xprod-artwork-name">✓ {artwork}</span>}
              </label>
            </>
          )}

          <RemarkField value={remark} onChange={setRemark} />

          {/* Collect Date sits last in the form, matching the Inkjet pages.
              A bare stand ships from stock, so it skips this step. */}
          {!standOnly && (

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
                    name="alu100x300collect"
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
          )}
        </section>

        {/* RIGHT: two separate frames — Product Detail + Order */}
        <div className="xprod-summary-col">
          <aside className="xprod-summary">
            <div className="xprod-head">
              <span className="xprod-head-icon" aria-hidden="true">◈</span>
              <h2 className="xprod-stitle" data-kicker="Live Quote">Product Detail</h2>
            </div>
            <div className="xprod-summary-list">
              <div className="xprod-sline"><span data-icon="◈">Printing</span><strong>{standOnly ? "—" : tech}</strong></div>
              <div className="xprod-sline"><span data-icon="▤">Material</span><strong>{standOnly ? "Stand only" : MATERIAL}</strong></div>
              <div className="xprod-sline"><span data-icon="⤢">Side</span><strong>{standOnly ? "—" : side}</strong></div>
              <div className="xprod-sline"><span data-icon="▦">Total Area</span><strong>{standOnly ? "—" : `${((sideOpt.w * sideOpt.h) / CM2_PER_SQFT).toFixed(2)} sq.ft.`}</strong></div>
              <div className="xprod-sline is-wide"><span data-icon="✎">Material Finishing</span><strong>{standOnly ? "—" : sideOpt.finish}</strong></div>
              <div className="xprod-sline is-wide"><span data-icon="✎">Finishing</span><strong>{finishing}</strong></div>
              {!standOnly && (
              <div className="xprod-sline is-wide">
                <span data-icon="▣">Collect</span>
                <strong>
                  {collectOpt.label}
                  {collectDates[collect] ? ` / ${collectDates[collect]}` : ""}
                </strong>
              </div>
              )}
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

              <button type="button" className="xprod-addcart" disabled={!agreed || !artwork} onClick={addToCart}>
                Add to Cart
              </button>

              {added && (
                <div className="xprod-added">
                  <span>✓ Aluminium Aboard Stand 100cm x 300cm added to cart — {money(agents[0].price)}</span>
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
        <Link href="/category/display-system" className="back-link">
          ← Back to Display System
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
