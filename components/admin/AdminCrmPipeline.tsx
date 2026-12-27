"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SVGProps } from "react";
import { api, ApiError, type CrmPipelineReport } from "@/lib/api";

/**
 * #6 Pipeline & Forecast (CRM view=pipeline; same read-only `crm-saudit` grant as Sales Audit).
 * Stage conversion, days to close, why deals are lost, actual revenue per month and per
 * salesperson, and a transparent next-month forecast. Data: api.adminCrmPipeline({ months, owner }).
 *
 * Charts are hand-built inline SVG (no chart library): the validated palette on the #061121 plot
 * surface (blue → orange → aqua, fixed order), bars ≤ 24px with a 4px rounded data end, recessive
 * hairline grid, text in text inks only, a hover / keyboard-focus tooltip per mark and a Table
 * toggle on every chart. Each SVG is drawn at its measured pixel width so labels stay readable.
 */

type PipelineData = CrmPipelineReport;
type FunnelRow = PipelineData["funnel"][number];
type LostRow = PipelineData["lostReasons"][number];
type TrendRow = PipelineData["trend"][number];
type StageRow = PipelineData["forecast"]["byStage"][number];
type SalesRow = PipelineData["bySalesperson"][number];
type OwnerRow = PipelineData["owners"][number];
type LoadError = { status: number; message: string };

const RANGES = [3, 6, 12] as const;
const ALL = "";
/** Select value for "Unassigned"; sent to the API as owner=-1. */
const UNASSIGNED = "unassigned";

// Chart tokens. Text never takes a series colour.
const GRID = "rgba(255,255,255,.08)";
const BLUE = "#338ced";
const ORANGE = "#e76624";
const AQUA = "#00a888";
/** Hover "lift": the same hue one step lighter. */
const LIFT: Record<string, string> = { [BLUE]: "#5ca3f1", [ORANGE]: "#ec8550", [AQUA]: "#33baa0" };

const PLOT_H = 150;
const PAD_T = 8;
const PAD_B = 22;

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// ---------- formatting ----------

const moneyFmt = new Intl.NumberFormat("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat("en-MY");
const rm = (n: number) => `RM ${moneyFmt.format(Number.isFinite(n) ? n : 0)}`;
const int = (n: number) => intFmt.format(Number.isFinite(n) ? n : 0);
const pctText = (n: number) => `${Math.round(n * 10) / 10}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Compact money for axes: "RM 0", "RM 500", "RM 12k", "RM 2.5k", "RM 1.25M". */
function rmAxis(n: number): string {
  const short = (v: number) => String(Math.round(v * 100) / 100);
  const a = Math.abs(n);
  if (a >= 1e6) return `RM ${short(n / 1e6)}M`;
  if (a >= 1e3) return `RM ${short(n / 1e3)}k`;
  return `RM ${Math.round(n)}`;
}

function ymParts(ym: string): { y: number; m: number } {
  const [y, m] = ym.split("-").map(Number);
  return { y: Number.isFinite(y) ? y : 0, m: Number.isFinite(m) ? m : 0 };
}
const monthLong = (ym: string) => {
  const { y, m } = ymParts(ym);
  return MONTHS_LONG[m - 1] ? `${MONTHS_LONG[m - 1]} ${y}` : ym;
};
/** 'YYYY-MM-DD' → "1 Jul 2026" (parsed by hand — no timezone shifts). */
function dayText(iso: string, withYear = true): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d || !MONTHS_SHORT[m - 1]) return iso;
  return `${d} ${MONTHS_SHORT[m - 1]}${withYear ? ` ${y}` : ""}`;
}
function rangeText(from: string, to: string): string {
  if (!from || !to) return "";
  return from.slice(0, 4) === to.slice(0, 4) ? `${dayText(from, false)} – ${dayText(to)}` : `${dayText(from)} – ${dayText(to)}`;
}
/** Axis label: "Oct"; the first month and every January also carry the year when there is room. */
function monthTick(ym: string, i: number, slot: number): string {
  const { y, m } = ymParts(ym);
  const short = MONTHS_SHORT[m - 1] ?? ym;
  return slot >= 46 && (i === 0 || m === 1) ? `${short} ’${String(y).slice(-2)}` : short;
}
/** Thin month labels so they never collide (~30px per label); the latest month is always labelled. */
const showTick = (i: number, n: number, slot: number) => (n - 1 - i) % Math.max(1, Math.ceil(30 / Math.max(1, slot))) === 0;

const ownerValue = (id: number | null) => (id === null ? UNASSIGNED : String(id));

// ---------- response hardening (never crash on a missing / null field) ----------

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v));
function rowsOf<T>(v: unknown): Partial<T>[] {
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Partial<T>[]) : [];
}
const textsOf = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean) : []);

function normalize(raw: unknown): PipelineData {
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<PipelineData>;
  const range = (d.range ?? {}) as Partial<PipelineData["range"]>;
  const totals = (d.totals ?? {}) as Partial<PipelineData["totals"]>;
  const cycle = (d.cycle ?? {}) as Partial<PipelineData["cycle"]>;
  const f = (d.forecast ?? {}) as Partial<PipelineData["forecast"]>;
  return {
    range: { months: num(range.months) || 6, from: str(range.from), to: str(range.to) },
    owners: rowsOf<OwnerRow>(d.owners).map((o) => ({ id: numOrNull(o.id), name: str(o.name, "Unknown") })),
    funnel: rowsOf<FunnelRow>(d.funnel).map((s) => ({
      stage: str(s.stage), label: str(s.label, str(s.stage)), reached: num(s.reached), pctOfTotal: num(s.pctOfTotal), convFromPrev: numOrNull(s.convFromPrev),
    })),
    totals: { leads: num(totals.leads), open: num(totals.open), won: num(totals.won), lost: num(totals.lost), onHold: num(totals.onHold), winRate: numOrNull(totals.winRate) },
    cycle: { avgDays: numOrNull(cycle.avgDays), medianDays: numOrNull(cycle.medianDays), samples: num(cycle.samples) },
    lostReasons: rowsOf<LostRow>(d.lostReasons).map((r) => ({ reason: str(r.reason, "unspecified"), label: str(r.label, "Unspecified"), count: num(r.count), pct: num(r.pct) })),
    forecast: {
      month: str(f.month),
      expected: num(f.expected),
      low: num(f.low),
      high: num(f.high),
      fromPipeline: num(f.fromPipeline),
      fromNewLeads: num(f.fromNewLeads),
      runRate: num(f.runRate),
      byStage: rowsOf<StageRow>(f.byStage).map((s) => ({
        stage: str(s.stage), label: str(s.label, str(s.stage)), open: num(s.open), value: num(s.value), probability: num(s.probability), expected: num(s.expected),
      })),
      method: textsOf(f.method),
      usedDefaults: Boolean(f.usedDefaults),
    },
    trend: rowsOf<TrendRow>(d.trend).map((t) => ({
      month: str(t.month), label: str(t.label, str(t.month)), newLeads: num(t.newLeads), won: num(t.won), lost: num(t.lost),
      revenue: num(t.revenue), pendingRevenue: num(t.pendingRevenue), declaredRevenue: num(t.declaredRevenue),
    })),
    bySalesperson: rowsOf<SalesRow>(d.bySalesperson).map((s) => ({
      ownerId: numOrNull(s.ownerId), ownerName: str(s.ownerName, "Unassigned"), leads: num(s.leads), open: num(s.open), won: num(s.won), lost: num(s.lost),
      winRate: numOrNull(s.winRate), revenue: num(s.revenue), pipelineValue: num(s.pipelineValue), avgDaysToClose: numOrNull(s.avgDaysToClose),
    })),
    notes: textsOf(d.notes),
  };
}

// ---------- panel ----------

export default function PipelinePanel() {
  const [months, setMonths] = useState<number>(6);
  const [owner, setOwner] = useState<string>(ALL);
  const [data, setData] = useState<PipelineData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    // A superseded request (fast filter changes, unmount) must never write state.
    let cancelled = false;
    setLoading(true);
    const ownerParam = owner === ALL ? undefined : owner === UNASSIGNED ? -1 : Number(owner);
    api
      .adminCrmPipeline({ months, owner: ownerParam !== undefined && Number.isFinite(ownerParam) ? ownerParam : undefined })
      .then((res) => {
        if (cancelled) return;
        setData(normalize(res));
        setError(null);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof ApiError ? { status: e.status, message: e.message } : { status: 0, message: "Could not load the pipeline report." });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [months, owner, reloadKey]);

  if (error?.status === 403) {
    return (
      <div className="crm-pl">
        <div className="crm-ov-card crm-pl-state">
          <div className="crm-pl-state-ico" aria-hidden="true">🔒</div>
          <b>You don&apos;t have access to Sales Audit</b>
          <p className="crm-muted sm">Pipeline &amp; Forecast is part of the Sales Audit section. Ask a super admin to grant it on the Permissions page.</p>
        </div>
        <style>{PL_CSS}</style>
      </div>
    );
  }

  const owners = data?.owners ?? [];
  const ownerListed = owner === ALL || owners.some((o) => ownerValue(o.id) === owner);
  const ownerFallback = data?.bySalesperson.find((s) => ownerValue(s.ownerId) === owner)?.ownerName ?? "Selected salesperson";

  return (
    <div className="crm-pl">
      <div className="crm-filters">
        <div className="crm-modeswitch" role="group" aria-label="Date range">
          {RANGES.map((m) => (
            <button key={m} type="button" className={`crm-modeswitch-btn${months === m ? " is-active" : ""}`} aria-pressed={months === m} onClick={() => setMonths(m)}>
              {m} months
            </button>
          ))}
        </div>
        <select className="crm-select crm-pl-owner" aria-label="Salesperson" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value={ALL}>All salespeople</option>
          {owners.map((o) => (
            <option key={ownerValue(o.id)} value={ownerValue(o.id)}>{o.name}</option>
          ))}
          {!ownerListed && <option value={owner}>{ownerFallback}</option>}
        </select>
        {data?.range.from ? <span className="crm-pl-range">{rangeText(data.range.from, data.range.to)}</span> : null}
        {loading && data ? <span className="crm-pl-updating" role="status">Updating…</span> : null}
        <button type="button" className="crm-btn ghost sm crm-pl-refresh" onClick={load} disabled={loading}>↻ Refresh</button>
      </div>

      {!data ? (
        error ? <ErrorBox message={error.message} onRetry={load} busy={loading} /> : <Skeleton />
      ) : (
        <>
          {error ? <ErrorBox message={`Couldn't refresh — showing the previous report. ${error.message}`} onRetry={load} busy={loading} /> : null}
          <ReportBody r={data} stale={loading} canDrill={owner === ALL} onPickOwner={(id) => setOwner(ownerValue(id))} />
        </>
      )}

      <style>{PL_CSS}</style>
    </div>
  );
}

function ReportBody({ r, stale, canDrill, onPickOwner }: { r: PipelineData; stale: boolean; canDrill: boolean; onPickOwner: (id: number | null) => void }) {
  const t = r.totals;
  const c = r.cycle;
  const f = r.forecast;
  const revenue = sum(r.trend.map((x) => x.revenue));
  const pending = sum(r.trend.map((x) => x.pendingRevenue));
  const declared = sum(r.trend.map((x) => x.declaredRevenue));
  const pipeline = sum(r.bySalesperson.map((s) => s.pipelineValue));
  const openLeads = sum(f.byStage.map((s) => s.open));
  const closed = t.won + t.lost;

  return (
    <div className={`crm-pl-body${stale ? " is-stale" : ""}`} aria-busy={stale}>
      <div className="crm-ov-kpis crm-pl-kpis">
        <Kpi label="Next-month forecast" value={rm(f.expected)} sub={`range ${rm(f.low)} – ${rm(f.high)}`} />
        <Kpi label="Win rate" value={t.winRate === null ? "—" : pctText(t.winRate)} sub={closed ? `${int(t.won)} won / ${int(closed)} closed` : "no closed deals yet"} />
        <Kpi
          label="Days to close"
          value={c.avgDays === null ? "—" : `${c.avgDays} days`}
          sub={c.samples ? `median ${c.medianDays ?? "—"} · ${plural(c.samples, "deal")}` : "no measurable wins yet"}
        />
        <Kpi label="Actual revenue" value={rm(revenue)} sub={pending > 0 ? `+${rm(pending)} awaiting confirmation` : `confirmed · ${r.range.months} months`} />
        {/* Leads that already have a linked order / OMS job are closed deals (their revenue is counted above), so they are left out here. */}
        <Kpi
          label="Open pipeline (not yet ordered)"
          value={rm(pipeline)}
          sub={`${plural(openLeads, "open lead")} · entered estimates only${f.alreadyOrdered ? ` · ${f.alreadyOrdered} with an order / OMS job excluded` : ""}`}
        />
      </div>

      <div className="crm-pl-grid">
        <ChartCard
          title="Stage conversion"
          sub={t.leads ? `${plural(t.leads, "lead")} created in this range · ${int(t.open)} still open${t.onHold ? ` · ${int(t.onHold)} on hold` : ""}` : undefined}
          empty={t.leads === 0 || r.funnel.length === 0 ? <Empty title="No leads were created in this period" hint="Try a longer range or another salesperson." /> : undefined}
          chart={<FunnelChart rows={r.funnel} cohort={t.leads} />}
          table={<FunnelTable rows={r.funnel} />}
        />
        <ChartCard
          title="Why deals are lost"
          sub={t.lost ? `${plural(t.lost, "lost deal")} among leads created in this range` : undefined}
          empty={
            r.lostReasons.length === 0 ? (
              <Empty title="No lost deals in this period" hint="A reason is now asked whenever a lead is marked Lost — they will be ranked here." />
            ) : undefined
          }
          chart={<LostChart rows={r.lostReasons} />}
          table={<LostTable rows={r.lostReasons} />}
        />
        <ChartCard
          title="Leads per month"
          sub="New leads created vs deals won"
          legend={
            <Legend>
              <Key color={BLUE}>New leads</Key>
              <Key color={AQUA}>Won</Key>
            </Legend>
          }
          empty={r.trend.length === 0 ? <Empty title="No months to show" /> : undefined}
          chart={<LeadsChart rows={r.trend} />}
          table={<LeadsTable rows={r.trend} />}
        />
        <ChartCard
          title="Actual revenue per month"
          sub={declared > 0 ? `Confirmed orders + OMS jobs · declared amounts without an order are in the tooltip only` : "Confirmed storefront orders + OMS jobs linked to leads"}
          legend={
            <Legend>
              <Key color={BLUE}>Confirmed</Key>
              <Key color={BLUE} dashed>Awaiting confirmation</Key>
            </Legend>
          }
          empty={r.trend.length === 0 ? <Empty title="No months to show" /> : undefined}
          chart={<RevenueChart rows={r.trend} />}
          table={<RevenueTable rows={r.trend} />}
        />
      </div>

      <ForecastCard f={f} />
      <SalespersonCard rows={r.bySalesperson} canDrill={canDrill} onPick={onPickOwner} />

      {r.notes.length > 0 && (
        <ul className="crm-pl-notes" aria-label="Data notes">
          {r.notes.map((n, i) => (
            <li key={i}>
              <span aria-hidden="true">ℹ️</span>
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- building blocks ----------

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="crm-ov-kpi">
      <span className="crm-ov-kpi-label">{label}</span>
      <span className="crm-ov-kpi-value">{value}</span>
      {sub && <span className="crm-ov-kpi-sub">{sub}</span>}
    </div>
  );
}

function ChartCard({ title, sub, legend, chart, table, empty }: { title: string; sub?: string; legend?: ReactNode; chart: ReactNode; table: ReactNode; empty?: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="crm-ov-card crm-pl-card">
      <div className="crm-pl-card-h">
        <div>
          <b>{title}</b>
          {sub && <small>{sub}</small>}
        </div>
        {!empty && (
          <button type="button" className="crm-btn ghost sm" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
            {asTable ? "Chart" : "Table"}
          </button>
        )}
      </div>
      {empty ? (
        empty
      ) : asTable ? (
        table
      ) : (
        <div className="crm-pl-plot">
          {legend}
          {chart}
        </div>
      )}
    </section>
  );
}

function Empty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="crm-pl-empty">
      <b>{title}</b>
      {hint && <span>{hint}</span>}
    </div>
  );
}

function Legend({ children }: { children: ReactNode }) {
  return <div className="crm-pl-legend">{children}</div>;
}

function Key({ color, dashed, children }: { color: string; dashed?: boolean; children: ReactNode }) {
  return (
    <span className="crm-pl-key">
      <i className={`crm-pl-sw${dashed ? " dashed" : ""}`} style={dashed ? { borderColor: color } : { background: color }} aria-hidden="true" />
      {children}
    </span>
  );
}

function ErrorBox({ message, onRetry, busy }: { message: string; onRetry: () => void; busy: boolean }) {
  return (
    <div className="crm-err crm-pl-err" role="alert">
      <span>{message || "Could not load the pipeline report."}</span>
      <button type="button" className="crm-btn sm" onClick={onRetry} disabled={busy}>{busy ? "Retrying…" : "Retry"}</button>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="crm-pl-skel" aria-busy="true">
      <div className="crm-pl-skel-row">
        {[0, 1, 2, 3, 4].map((i) => <div key={i} className="crm-pl-skel-tile" />)}
      </div>
      <div className="crm-pl-grid">
        <div className="crm-pl-skel-card" />
        <div className="crm-pl-skel-card" />
      </div>
      <p className="crm-muted sm" role="status">Loading pipeline report…</p>
    </div>
  );
}

// ---------- chart plumbing ----------

type TipLine = { value: string; label: string; color?: string; dashed?: boolean };
/** Anchor (x, y) in stage pixels. `side` = half-width of a column's slot: the tooltip then sits beside
 *  the column instead of over it (vertical bar charts). */
type Tip = { x: number; y: number; side?: number; title: string; lines: TipLine[]; foot?: string };

/** Measured width (so the SVG renders 1:1 and text stays at true size) + hover / focus state.
 *  `resetKey` = the chart's rows: when they change, an open tooltip is closed. */
function useChart(resetKey: unknown, fallbackWidth = 520) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallbackWidth);
  const [active, setActive] = useState<number | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  // Layout effect: measure before the first paint, so the chart never flashes at the fallback width.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hide = useCallback(() => {
    setActive(null);
    setTip(null);
  }, []);
  // New data (refetch / filter change) closes an open tooltip — its values would be stale.
  useEffect(hide, [resetKey, hide]);

  /** Props for a mark's transparent hit target (larger than the mark; hover, tap and keyboard focus). */
  const hit = (i: number, label: string, tipFor: () => Tip): SVGProps<SVGRectElement> => {
    const open = () => {
      setActive(i);
      setTip(tipFor());
    };
    return {
      className: "crm-pl-hit",
      fill: "transparent",
      tabIndex: 0,
      role: "img",
      "aria-label": label,
      onPointerEnter: open,
      onPointerDown: open,
      onPointerLeave: (e) => {
        if (e.pointerType !== "touch") hide();
      },
      onFocus: open,
      onBlur: hide,
      onKeyDown: (e) => {
        if (e.key === "Escape") hide();
      },
    };
  };

  return { stageRef, width, active, tip, hit };
}

/** Tooltip box, kept inside the plot (8px bleed into its padding) and measured before paint so it never
 *  flashes out of bounds. Bars: centred above the mark (below when there is no room). Columns (`side`):
 *  beside the column — right of it, or left when there is no room — so the hovered column stays visible. */
function Tooltip({ tip, width }: { tip: Tip; width: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number; ph: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setBox({ w: el.offsetWidth, h: el.offsetHeight, ph: el.parentElement?.clientHeight ?? 0 });
  }, [tip]);
  const w = box?.w ?? 180;
  const h = box?.h ?? 64;
  const clampX = (l: number) => Math.max(-8, Math.min(l, width + 8 - w));
  let left: number;
  let top: number;
  if (tip.side !== undefined) {
    const right = tip.x + tip.side + 6;
    const leftOf = tip.x - tip.side - 6 - w;
    left = right + w <= width + 8 ? right : leftOf >= -8 ? leftOf : clampX(tip.x - w / 2);
    const maxTop = box?.ph ? box.ph - h : tip.y;
    top = Math.max(-8, Math.min(tip.y - h / 2, maxTop));
  } else {
    left = clampX(tip.x - w / 2);
    top = tip.y - h - 10 >= -8 ? tip.y - h - 10 : tip.y + 16;
  }
  return (
    <div ref={ref} className="crm-pl-tip" aria-hidden="true" style={{ left, top, visibility: box ? "visible" : "hidden" }}>
      <div className="crm-pl-tip-t">{tip.title}</div>
      {tip.lines.map((l, i) => (
        <div key={i} className="crm-pl-tip-r">
          <i className={`crm-pl-tip-key${l.dashed ? " dashed" : ""}`} style={{ color: l.color ?? "transparent" }} />
          <b>{l.value}</b>
          <span>{l.label}</span>
        </div>
      ))}
      {tip.foot && <div className="crm-pl-tip-f">{tip.foot}</div>}
    </div>
  );
}

const px = (n: number) => Math.round(n * 10) / 10;
/** Crisp 1px hairline position. */
const hair = (y: number) => Math.round(y) + 0.5;

/** Horizontal bar: square on the baseline (x), 4px-rounded data end. */
function hBar(x: number, y: number, w: number, h: number, r = 4): string {
  if (!(w > 0) || !(h > 0)) return "";
  const rr = Math.min(r, w, h / 2);
  return `M${px(x)},${px(y)}H${px(x + w - rr)}A${rr},${rr} 0 0 1 ${px(x + w)},${px(y + rr)}V${px(y + h - rr)}A${rr},${rr} 0 0 1 ${px(x + w - rr)},${px(y + h)}H${px(x)}Z`;
}

/** Vertical bar: square at the bottom, 4px-rounded top when `round` (the topmost segment of a stack). */
function vBar(x: number, yTop: number, w: number, h: number, round = true, r = 4): string {
  if (!(w > 0) || !(h > 0)) return "";
  const rr = round ? Math.min(r, w / 2, h) : 0;
  const yb = yTop + h;
  if (!rr) return `M${px(x)},${px(yb)}V${px(yTop)}H${px(x + w)}V${px(yb)}Z`;
  return `M${px(x)},${px(yb)}V${px(yTop + rr)}A${rr},${rr} 0 0 1 ${px(x + rr)},${px(yTop)}H${px(x + w - rr)}A${rr},${rr} 0 0 1 ${px(x + w)},${px(yTop + rr)}V${px(yb)}Z`;
}

/** 0-based "nice" axis ticks (~4 steps). */
function niceTicks(max: number, integer: boolean): number[] {
  if (!(max > 0)) return integer ? [0, 1, 2, 3, 4] : [0, 500, 1000, 1500, 2000];
  const rough = max / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  let step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= rough) ?? 10 * mag;
  if (integer) step = Math.max(1, Math.ceil(step));
  const top = Math.max(step, Math.ceil(max / step) * step);
  const out: number[] = [];
  for (let v = 0; v <= top + step / 1e6; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

function YGrid({ ticks, top, left, right, fmt }: { ticks: number[]; top: number; left: number; right: number; fmt: (v: number) => string }) {
  return (
    <g>
      {ticks.map((v) => {
        const y = PAD_T + PLOT_H - (v / top) * PLOT_H;
        return (
          <g key={v}>
            <line x1={left} x2={right} y1={hair(y)} y2={hair(y)} stroke={GRID} strokeWidth={1} />
            <text x={left - 6} y={y + 3.5} textAnchor="end" className="crm-pl-t-axis">{fmt(v)}</text>
          </g>
        );
      })}
    </g>
  );
}

// ---------- charts ----------

function FunnelChart({ rows, cohort }: { rows: FunnelRow[]; cohort: number }) {
  const { stageRef, width: W, active, tip, hit } = useChart(rows);
  // Wide: stage names in a left column. Narrow: the name sits above its bar so the bars keep their length.
  const stacked = W < 360;
  const labelH = stacked ? 17 : 0;
  const x0 = stacked ? 0 : 104;
  const valueW = stacked ? 80 : 96;
  const span = Math.max(24, W - x0 - valueW);
  const barH = 18;
  const gap = 22;
  const rowH = labelH + barH + gap;
  const padT = 4;
  const H = padT + rows.length * rowH - gap + 6;
  const max = Math.max(1, ...rows.map((r) => r.reached));

  return (
    <div className="crm-pl-stage" ref={stageRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="group" aria-label="Stage conversion funnel">
        {!stacked && <line x1={hair(x0) - 1} x2={hair(x0) - 1} y1={0} y2={H} stroke={GRID} strokeWidth={1} />}
        {rows.map((r, i) => {
          const y0 = padT + i * rowH;
          const y = y0 + labelH;
          const w = (r.reached / max) * span;
          const prev = i > 0 ? rows[i - 1] : null;
          const moved = prev && r.convFromPrev !== null ? r.convFromPrev : null;
          const aria = `${r.label}: ${plural(r.reached, "lead")} reached this stage, ${pctText(r.pctOfTotal)} of ${int(cohort)}${moved !== null && prev ? `, ${pctText(moved)} moved on from ${prev.label}` : ""}`;
          return (
            <g key={r.stage || i}>
              {moved !== null && (
                <text x={x0 + 8} y={y0 - gap / 2 + 4} className="crm-pl-t-muted">→ {pctText(moved)} moved on</text>
              )}
              {stacked ? (
                <text x={0} y={y0 + 12} className="crm-pl-t-label">{r.label}</text>
              ) : (
                <text x={0} y={y + barH / 2 + 4} className="crm-pl-t-label">{r.label}</text>
              )}
              {w >= 0.5 && <path d={hBar(x0, y, w, barH)} fill={active === i ? LIFT[BLUE] : BLUE} />}
              <text x={x0 + w + 6} y={y + barH / 2 + 4} className="crm-pl-t-value">{`${int(r.reached)} · ${pctText(r.pctOfTotal)}`}</text>
              <rect
                x={0}
                y={y0 - 5}
                width={W}
                height={labelH + barH + 10}
                {...hit(i, aria, () => ({
                  x: x0 + w,
                  y,
                  title: r.label,
                  lines: [
                    { value: plural(r.reached, "lead"), label: "reached this stage", color: BLUE },
                    { value: pctText(r.pctOfTotal), label: `of ${int(cohort)} created in range` },
                    ...(moved !== null && prev ? [{ value: pctText(moved), label: `moved on from ${prev.label}` }] : []),
                  ],
                }))}
              />
            </g>
          );
        })}
      </svg>
      {tip && <Tooltip tip={tip} width={W} />}
    </div>
  );
}

function LostChart({ rows }: { rows: LostRow[] }) {
  const { stageRef, width: W, active, tip, hit } = useChart(rows);
  const labelH = 16;
  const barH = 16;
  const gap = 12;
  const valueW = 88;
  const span = Math.max(30, W - valueW);
  const rowH = labelH + barH + gap;
  const H = rows.length * rowH - gap + 6;
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = sum(rows.map((r) => r.count));
  const maxChars = Math.max(14, Math.floor(W / 6.8));
  const clip = (s: string) => (s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s);

  return (
    <div className="crm-pl-stage" ref={stageRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="group" aria-label="Lost deals by reason">
        {rows.map((r, i) => {
          const y0 = i * rowH;
          const yb = y0 + labelH;
          const w = (r.count / max) * span;
          return (
            <g key={r.reason || i}>
              <text x={0} y={y0 + 12} className="crm-pl-t-label">{clip(r.label)}</text>
              {w >= 0.5 && <path d={hBar(0, yb, w, barH)} fill={active === i ? LIFT[ORANGE] : ORANGE} />}
              <text x={w + 6} y={yb + barH / 2 + 4} className="crm-pl-t-value">{`${int(r.count)} · ${pctText(r.pct)}`}</text>
              <rect
                x={0}
                y={y0 - 2}
                width={W}
                height={labelH + barH + 6}
                {...hit(i, `${r.label}: ${plural(r.count, "lost deal")}, ${pctText(r.pct)} of lost`, () => ({
                  x: w,
                  y: yb,
                  title: r.label,
                  lines: [
                    { value: plural(r.count, "deal"), label: "lost for this reason", color: ORANGE },
                    { value: pctText(r.pct), label: `of ${int(total)} lost` },
                  ],
                }))}
              />
            </g>
          );
        })}
      </svg>
      {tip && <Tooltip tip={tip} width={W} />}
    </div>
  );
}

function LeadsChart({ rows }: { rows: TrendRow[] }) {
  const { stageRef, width: W, active, tip, hit } = useChart(rows);
  const n = Math.max(1, rows.length);
  const left = 30;
  const right = W - 4;
  const plotW = Math.max(40, right - left);
  const slot = plotW / n;
  const max = Math.max(0, ...rows.map((r) => Math.max(r.newLeads, r.won)));
  const ticks = niceTicks(max, true);
  const top = ticks[ticks.length - 1] || 1;
  const base = PAD_T + PLOT_H;
  const H = base + PAD_B;
  const barW = Math.min(24, Math.max(3, (slot * 0.7 - 2) / 2));
  const groupW = barW * 2 + 2;

  return (
    <div className="crm-pl-stage" ref={stageRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="group" aria-label="Leads per month: new leads and deals won">
        <YGrid ticks={ticks} top={top} left={left} right={right} fmt={(v) => int(v)} />
        {rows.map((r, i) => {
          const gx = left + i * slot + (slot - groupW) / 2;
          const hNew = (r.newLeads / top) * PLOT_H;
          const hWon = (r.won / top) * PLOT_H;
          const lift = active === i;
          return (
            <g key={r.month || i}>
              {hNew > 0 && <path d={vBar(gx, base - hNew, barW, hNew)} fill={lift ? LIFT[BLUE] : BLUE} />}
              {hWon > 0 && <path d={vBar(gx + barW + 2, base - hWon, barW, hWon)} fill={lift ? LIFT[AQUA] : AQUA} />}
              {showTick(i, rows.length, slot) && (
                <text x={left + i * slot + slot / 2} y={H - 5} textAnchor="middle" className="crm-pl-t-axis">{monthTick(r.month, i, slot)}</text>
              )}
              <rect
                x={left + i * slot}
                y={PAD_T}
                width={slot}
                height={PLOT_H + PAD_B}
                {...hit(i, `${r.label}: ${plural(r.newLeads, "new lead")}, ${int(r.won)} won, ${int(r.lost)} lost`, () => ({
                  x: left + i * slot + slot / 2,
                  y: base - Math.max(hNew, hWon),
                  side: Math.max(groupW / 2, 4),
                  title: r.label,
                  lines: [
                    { value: int(r.newLeads), label: "New leads", color: BLUE },
                    { value: int(r.won), label: "Won", color: AQUA },
                    { value: int(r.lost), label: "Lost" },
                  ],
                }))}
              />
            </g>
          );
        })}
        {max === 0 && (
          <text x={left + plotW / 2} y={PAD_T + PLOT_H / 2} textAnchor="middle" className="crm-pl-t-empty">No leads in this range</text>
        )}
      </svg>
      {tip && <Tooltip tip={tip} width={W} />}
    </div>
  );
}

function RevenueChart({ rows }: { rows: TrendRow[] }) {
  const { stageRef, width: W, active, tip, hit } = useChart(rows);
  const n = Math.max(1, rows.length);
  const left = 54;
  const right = W - 4;
  const plotW = Math.max(40, right - left);
  const slot = plotW / n;
  const max = Math.max(0, ...rows.map((r) => r.revenue + r.pendingRevenue));
  const ticks = niceTicks(max, false);
  const top = ticks[ticks.length - 1] || 1;
  const base = PAD_T + PLOT_H;
  const H = base + PAD_B;
  const barW = Math.min(24, Math.max(4, slot * 0.56));
  const declaredAny = rows.some((r) => r.declaredRevenue > 0);

  return (
    <div className="crm-pl-stage" ref={stageRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="group" aria-label="Actual revenue per month: confirmed and awaiting confirmation">
        <YGrid ticks={ticks} top={top} left={left} right={right} fmt={rmAxis} />
        {rows.map((r, i) => {
          const x = left + i * slot + (slot - barW) / 2;
          const hConf = (r.revenue / top) * PLOT_H;
          const hAll = ((r.revenue + r.pendingRevenue) / top) * PLOT_H;
          const lift = active === i;
          // Awaiting confirmation sits on top of confirmed, 2px surface gap between them, never thinner than 3px.
          const pendBottom = hConf > 0 ? base - hConf - 2 : base;
          const pendTop = Math.min(base - hAll, pendBottom - 3);
          const foot = r.declaredRevenue > 0 ? `Declared won amount without an order / OMS value: ${rm(r.declaredRevenue)} — not counted` : undefined;
          return (
            <g key={r.month || i}>
              {hConf > 0 && <path d={vBar(x, base - hConf, barW, hConf, r.pendingRevenue <= 0)} fill={lift ? LIFT[BLUE] : BLUE} />}
              {r.pendingRevenue > 0 && (
                <path
                  d={vBar(x + 0.75, pendTop + 0.75, barW - 1.5, pendBottom - pendTop - 0.75)}
                  fill={BLUE}
                  fillOpacity={lift ? 0.26 : 0.14}
                  stroke={lift ? LIFT[BLUE] : BLUE}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              )}
              {showTick(i, rows.length, slot) && (
                <text x={left + i * slot + slot / 2} y={H - 5} textAnchor="middle" className="crm-pl-t-axis">{monthTick(r.month, i, slot)}</text>
              )}
              <rect
                x={left + i * slot}
                y={PAD_T}
                width={slot}
                height={PLOT_H + PAD_B}
                {...hit(
                  i,
                  `${r.label}: ${rm(r.revenue)} confirmed, ${rm(r.pendingRevenue)} awaiting confirmation${r.declaredRevenue > 0 ? `, ${rm(r.declaredRevenue)} declared (not counted)` : ""}`,
                  () => ({
                    x: left + i * slot + slot / 2,
                    y: r.pendingRevenue > 0 ? pendTop : base - hConf,
                    side: Math.max(barW / 2, 4),
                    title: r.label,
                    lines: [
                      { value: rm(r.revenue), label: "Confirmed", color: BLUE },
                      { value: rm(r.pendingRevenue), label: "Awaiting confirmation", color: BLUE, dashed: true },
                    ],
                    foot,
                  })
                )}
              />
            </g>
          );
        })}
        {max === 0 && (
          <text x={left + plotW / 2} y={PAD_T + PLOT_H / 2} textAnchor="middle" className="crm-pl-t-empty">
            {declaredAny ? "No confirmed revenue yet — hover a month for declared amounts" : "No confirmed revenue in this range"}
          </text>
        )}
      </svg>
      {tip && <Tooltip tip={tip} width={W} />}
    </div>
  );
}

// ---------- table views (the accessible twin of each chart) ----------

function FunnelTable({ rows }: { rows: FunnelRow[] }) {
  return (
    <div className="crm-table-wrap">
      <table className="crm-table crm-pl-table">
        <thead>
          <tr><th>Stage</th><th className="crm-right">Reached</th><th className="crm-right">% of leads</th><th className="crm-right">Moved on</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.stage || i}>
              <td>{r.label}</td>
              <td className="crm-right crm-mono">{int(r.reached)}</td>
              <td className="crm-right">{pctText(r.pctOfTotal)}</td>
              <td className="crm-right">{r.convFromPrev === null ? "—" : pctText(r.convFromPrev)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LostTable({ rows }: { rows: LostRow[] }) {
  return (
    <div className="crm-table-wrap">
      <table className="crm-table crm-pl-table">
        <thead>
          <tr><th>Reason</th><th className="crm-right">Lost deals</th><th className="crm-right">Share</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.reason || i}>
              <td>{r.label}</td>
              <td className="crm-right crm-mono">{int(r.count)}</td>
              <td className="crm-right">{pctText(r.pct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LeadsTable({ rows }: { rows: TrendRow[] }) {
  return (
    <div className="crm-table-wrap">
      <table className="crm-table crm-pl-table">
        <thead>
          <tr><th>Month</th><th className="crm-right">New leads</th><th className="crm-right">Won</th><th className="crm-right">Lost</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.month || i}>
              <td>{r.label}</td>
              <td className="crm-right crm-mono">{int(r.newLeads)}</td>
              <td className="crm-right crm-mono">{int(r.won)}</td>
              <td className="crm-right crm-mono">{int(r.lost)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="crm-right crm-mono">{int(sum(rows.map((r) => r.newLeads)))}</td>
            <td className="crm-right crm-mono">{int(sum(rows.map((r) => r.won)))}</td>
            <td className="crm-right crm-mono">{int(sum(rows.map((r) => r.lost)))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function RevenueTable({ rows }: { rows: TrendRow[] }) {
  return (
    <div className="crm-table-wrap">
      <table className="crm-table crm-pl-table">
        <thead>
          <tr><th>Month</th><th className="crm-right">Confirmed</th><th className="crm-right">Awaiting confirmation</th><th className="crm-right">Declared (not counted)</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.month || i}>
              <td>{r.label}</td>
              <td className="crm-right crm-mono">{rm(r.revenue)}</td>
              <td className="crm-right">{rm(r.pendingRevenue)}</td>
              <td className="crm-right crm-muted">{rm(r.declaredRevenue)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="crm-right crm-mono">{rm(sum(rows.map((r) => r.revenue)))}</td>
            <td className="crm-right">{rm(sum(rows.map((r) => r.pendingRevenue)))}</td>
            <td className="crm-right crm-muted">{rm(sum(rows.map((r) => r.declaredRevenue)))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ---------- forecast ----------

function ForecastCard({ f }: { f: PipelineData["forecast"] }) {
  const open = sum(f.byStage.map((s) => s.open));
  const value = sum(f.byStage.map((s) => s.value));
  return (
    <section className="crm-ov-card crm-pl-fc">
      <div className="crm-pl-card-h">
        <div>
          <b>Next-month forecast{f.month ? ` — ${monthLong(f.month)}` : ""}</b>
          <small>Expected revenue from open leads plus leads that have not arrived yet</small>
        </div>
        {f.usedDefaults && (
          <span
            className="crm-badge crm-badge-amber"
            title="Win rates are measured on leads old enough to have an outcome. Some stages have fewer than 8 such leads, so standard rates are used for them."
          >
            default win rates
          </span>
        )}
      </div>

      <div className="crm-pl-fc-top">
        <div>
          <div className="crm-pl-hero">{rm(f.expected)}</div>
          <div className="crm-pl-band">likely range <b>{rm(f.low)}</b> – <b>{rm(f.high)}</b></div>
        </div>
        <div className="crm-pl-fc-parts">
          <div className="crm-kv"><span className="crm-kv-l">From open leads</span><span className="crm-kv-v">{rm(f.fromPipeline)}</span></div>
          <div className="crm-kv"><span className="crm-kv-l">From new leads</span><span className="crm-kv-v">{rm(f.fromNewLeads)}</span></div>
          <div className="crm-kv"><span className="crm-kv-l">Run-rate (last 3 full months)</span><span className="crm-kv-v">{rm(f.runRate)} / month</span></div>
        </div>
      </div>

      {f.byStage.length > 0 && (
        <div className="crm-table-wrap">
          <table className="crm-table crm-pl-table">
            <thead>
              <tr><th>Stage</th><th className="crm-right">Open leads</th><th className="crm-right">Value</th><th className="crm-right">Win rate</th><th className="crm-right">Expected</th></tr>
            </thead>
            <tbody>
              {f.byStage.map((s, i) => (
                <tr key={s.stage || i}>
                  <td>{s.label}</td>
                  <td className="crm-right crm-mono">{int(s.open)}</td>
                  <td className="crm-right">{rm(s.value)}</td>
                  <td className="crm-right">{pctText(s.probability * 100)}</td>
                  <td className="crm-right crm-mono">{rm(s.expected)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="crm-right crm-mono">{int(open)}</td>
                <td className="crm-right">{rm(value)}</td>
                <td className="crm-right crm-muted">—</td>
                <td className="crm-right crm-mono">{rm(f.fromPipeline)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {f.method.length > 0 && (
        <>
          <div className="crm-sec-title">How this is calculated</div>
          <ul className="crm-pl-method">
            {f.method.map((m, i) => <li key={i}>{m}</li>)}
          </ul>
        </>
      )}
    </section>
  );
}

// ---------- per salesperson ----------

type SortKey = "ownerName" | "leads" | "open" | "won" | "lost" | "winRate" | "revenue" | "pipelineValue" | "avgDaysToClose";
const SP_COLS: { key: SortKey; label: string; numeric: boolean }[] = [
  { key: "ownerName", label: "Salesperson", numeric: false },
  { key: "leads", label: "Leads", numeric: true },
  { key: "open", label: "Open", numeric: true },
  { key: "won", label: "Won", numeric: true },
  { key: "lost", label: "Lost", numeric: true },
  { key: "winRate", label: "Win %", numeric: true },
  { key: "revenue", label: "Actual revenue", numeric: true },
  { key: "pipelineValue", label: "Open pipeline", numeric: true },
  { key: "avgDaysToClose", label: "Avg days", numeric: true },
];

function SalespersonCard({ rows, canDrill, onPick }: { rows: SalesRow[]; canDrill: boolean; onPick: (id: number | null) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "revenue", dir: "desc" });
  const sorted = useMemo(() => {
    const indexed = rows.map((r, i) => ({ r, i }));
    indexed.sort((a, b) => {
      const av = a.r[sort.key];
      const bv = b.r[sort.key];
      // Missing values (no closed deals / no wins) always sink to the bottom.
      if (av === null || bv === null) return av === bv ? a.i - b.i : av === null ? 1 : -1;
      const cmp = typeof av === "string" ? av.localeCompare(String(bv), "en", { sensitivity: "base" }) : av - Number(bv);
      return (sort.dir === "asc" ? cmp : -cmp) || a.i - b.i;
    });
    return indexed.map((x) => x.r);
  }, [rows, sort]);
  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "ownerName" ? "asc" : "desc" }));

  return (
    <section className="crm-ov-card">
      <div className="crm-pl-card-h">
        <div>
          <b>By salesperson</b>
          <small>Leads created in this range, by current owner · revenue credited per order / OMS job · open pipeline = estimates of open leads not yet turned into an order / OMS job</small>
        </div>
        <span className="crm-muted sm">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <Empty title="No salesperson activity in this range" />
      ) : (
        <div className="crm-table-wrap">
          <table className="crm-table crm-pl-table">
            <thead>
              <tr>
                {SP_COLS.map((c) => {
                  const on = sort.key === c.key;
                  return (
                    <th key={c.key} className={c.numeric ? "crm-right" : undefined} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className={`crm-pl-sort${on ? " is-on" : ""}`} onClick={() => toggle(c.key)}>
                        {c.label}
                        <i aria-hidden="true">{on ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}</i>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sorted.map((s) => (
                <tr key={`${s.ownerId ?? "none"}-${s.ownerName}`}>
                  <td>
                    {canDrill ? (
                      <button type="button" className={`crm-pl-who${s.ownerId === null ? " is-none" : ""}`} title={`Show only ${s.ownerName}`} onClick={() => onPick(s.ownerId)}>
                        {s.ownerName}
                      </button>
                    ) : (
                      <span className={s.ownerId === null ? "crm-muted" : undefined}>{s.ownerName}</span>
                    )}
                  </td>
                  <td className="crm-right crm-mono">{int(s.leads)}</td>
                  <td className="crm-right">{int(s.open)}</td>
                  <td className="crm-right">{int(s.won)}</td>
                  <td className="crm-right">{int(s.lost)}</td>
                  <td className="crm-right">{s.winRate === null ? <span className="crm-muted">—</span> : pctText(s.winRate)}</td>
                  <td className="crm-right crm-mono">{rm(s.revenue)}</td>
                  <td className="crm-right">{rm(s.pipelineValue)}</td>
                  <td className="crm-right">{s.avgDaysToClose === null ? <span className="crm-muted">—</span> : s.avgDaysToClose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const PL_CSS = `
.crm-pl{display:flex;flex-direction:column;gap:14px;min-width:0;}
.crm-pl .crm-filters{margin-bottom:0;}
.crm-pl .crm-modeswitch{flex-wrap:wrap;max-width:100%;}
.crm-pl-owner{max-width:100%;min-width:0;}
.crm-pl-range{font-size:12px;color:var(--muted);}
.crm-pl-updating{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);}
.crm-pl-updating::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--cyan);animation:crm-pl-pulse 1s ease-in-out infinite;}
.crm-pl-refresh{margin-left:auto;}
@keyframes crm-pl-pulse{0%,100%{opacity:.25}50%{opacity:1}}
.crm-pl-body{display:flex;flex-direction:column;gap:14px;transition:opacity .15s ease;}
.crm-pl-body.is-stale{opacity:.55;}
.crm-pl-kpis{margin-bottom:0;grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr));}
.crm-pl .crm-ov-kpi{cursor:default;min-width:0;}
.crm-pl .crm-ov-kpi:hover{border-color:var(--line-soft);}
.crm-pl-kpis .crm-ov-kpi-value{font-size:20px;overflow-wrap:anywhere;}
.crm-pl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:14px;align-items:start;}
.crm-pl-card{min-width:0;}
.crm-pl-card-h{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:8px 10px;margin-bottom:10px;}
/* The title keeps at least ~170px: on a narrow card the badge / button wraps under it instead of crushing it. */
.crm-pl-card-h > div{flex:1 1 170px;min-width:0;}
.crm-pl-card-h > .crm-btn,.crm-pl-card-h > .crm-badge,.crm-pl-card-h > .crm-muted{flex-shrink:0;}
.crm-pl-card-h b{display:block;font-size:14px;font-weight:700;}
.crm-pl-card-h small{display:block;font-size:11.5px;color:var(--muted);margin-top:2px;line-height:1.4;}
.crm-pl-plot{background:#061121;border-radius:10px;padding:12px 12px 8px;}
.crm-pl-stage{position:relative;width:100%;}
.crm-pl-stage svg{display:block;width:100%;height:auto;overflow:visible;}
.crm-pl-stage text{font-family:inherit;}
.crm-pl-t-label{fill:#e2e8f0;font-size:12.5px;}
.crm-pl-t-value{fill:#e2e8f0;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;}
.crm-pl-t-muted,.crm-pl-t-axis{fill:#94a3b8;font-size:11px;font-variant-numeric:tabular-nums;}
.crm-pl-t-empty{fill:#94a3b8;font-size:12.5px;}
.crm-pl-hit{outline:none;cursor:default;}
.crm-pl-hit:focus-visible{stroke:rgba(226,232,240,.55);stroke-width:1.5px;}
.crm-pl-legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:#e2e8f0;margin:0 0 10px;}
.crm-pl-key{display:inline-flex;align-items:center;gap:6px;}
.crm-pl-sw{width:11px;height:11px;border-radius:3px;display:inline-block;flex-shrink:0;}
.crm-pl-sw.dashed{background:rgba(51,140,237,.14);border:1.5px dashed;}
.crm-pl-tip{position:absolute;z-index:5;pointer-events:none;width:max-content;min-width:min(150px,calc(100% + 16px));max-width:min(250px,calc(100% + 16px));background:#0b1730;border:1px solid rgba(148,163,184,.3);border-radius:9px;padding:8px 10px;box-shadow:0 10px 28px rgba(0,0,0,.5);font-size:12px;color:#e2e8f0;}
.crm-pl-tip-t{font-size:11px;color:#94a3b8;margin-bottom:4px;}
.crm-pl-tip-r{display:flex;flex-wrap:wrap;align-items:center;column-gap:7px;line-height:1.55;}
.crm-pl-tip-r b{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;}
.crm-pl-tip-r span{color:#94a3b8;}
.crm-pl-tip-key{width:14px;height:2px;border-radius:1px;background:currentColor;flex-shrink:0;}
.crm-pl-tip-key.dashed{background:repeating-linear-gradient(90deg,currentColor 0 4px,transparent 4px 7px);}
.crm-pl-tip-f{margin-top:5px;font-size:11px;color:#94a3b8;line-height:1.4;}
.crm-pl-empty{background:#061121;border-radius:10px;padding:26px 14px;text-align:center;color:#94a3b8;font-size:12.5px;line-height:1.5;display:flex;flex-direction:column;gap:3px;}
.crm-pl-empty b{color:#e2e8f0;font-weight:600;font-size:13px;}
.crm-pl-table th,.crm-pl-table td{padding:8px 10px;font-size:12.5px;}
.crm-pl-table th.crm-right{text-align:right;}
.crm-pl-table td.crm-right{font-variant-numeric:tabular-nums;white-space:nowrap;}
.crm-pl-table tfoot td{font-weight:700;border-top:1px solid var(--line-soft);border-bottom:none;background:var(--panel);}
.crm-pl-sort{background:none;border:none;padding:0;color:inherit;font:inherit;text-transform:inherit;letter-spacing:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:4px;white-space:nowrap;}
.crm-pl-sort:hover,.crm-pl-sort.is-on{color:var(--text);}
.crm-pl-sort i{font-style:normal;font-size:9px;opacity:.75;}
.crm-pl-who{background:none;border:none;padding:0;color:var(--text);font:inherit;cursor:pointer;text-align:left;}
.crm-pl-who.is-none{color:var(--muted);}
.crm-pl-who:hover{color:var(--cyan);text-decoration:underline;}
.crm-pl-fc{container-type:inline-size;}
.crm-pl-fc-top{display:flex;flex-wrap:wrap;align-items:flex-end;gap:14px 24px;margin-bottom:14px;}
.crm-pl-hero{font-size:40px;font-weight:800;line-height:1.05;letter-spacing:-.5px;}
.crm-pl-band{font-size:12.5px;color:var(--muted);margin-top:4px;}
.crm-pl-band b{color:var(--text);font-weight:700;}
.crm-pl-fc-parts{flex:1;min-width:min(100%,420px);display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:8px;}
.crm-pl-method{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:5px;font-size:12.5px;line-height:1.5;}
.crm-pl-notes{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--muted);line-height:1.5;}
.crm-pl-notes li{display:flex;gap:7px;}
.crm-pl-state{text-align:center;padding:36px 16px;display:flex;flex-direction:column;align-items:center;gap:6px;}
.crm-pl-state-ico{font-size:26px;}
.crm-pl-state p{margin:0;max-width:420px;line-height:1.5;}
.crm-pl-err{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:0;}
.crm-pl-skel{display:flex;flex-direction:column;gap:14px;}
.crm-pl-skel-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;}
.crm-pl-skel-tile,.crm-pl-skel-card{border:1px solid var(--line-soft);background:linear-gradient(90deg,var(--panel) 0%,var(--panel-strong) 50%,var(--panel) 100%);background-size:200% 100%;animation:crm-pl-shimmer 1.4s linear infinite;}
.crm-pl-skel-tile{height:72px;border-radius:12px;}
.crm-pl-skel-card{height:230px;border-radius:14px;}
@keyframes crm-pl-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@media (prefers-reduced-motion: reduce){.crm-pl-skel-tile,.crm-pl-skel-card,.crm-pl-updating::before{animation:none;}}
@media(max-width:640px){
  .crm-pl-grid{grid-template-columns:minmax(0,1fr);}
  .crm-pl-kpis{grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));}
  .crm-pl-kpis .crm-ov-kpi-value{font-size:18px;}
  .crm-pl-hero{font-size:32px;}
  .crm-pl-fc-parts{grid-template-columns:minmax(0,1fr);min-width:100%;}
  .crm-pl-plot{padding:10px 8px 6px;}
  .crm-pl .crm-ov-card{padding:13px;}
}
@container (max-width:300px){.crm-pl-hero{font-size:24px;}}
`;
