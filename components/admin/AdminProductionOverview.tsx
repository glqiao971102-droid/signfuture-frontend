"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ProductionJob } from "@/lib/api";

/* ------------------------------------------------------------------ *
 * Production Overview — a management dashboard for the floor. All data
 * is read live from the board + status history (no dummy data). All
 * time logic runs in Malaysia time; due dates follow the existing
 * working-day + holiday engine (as returned by the board API).
 *
 * Phase 1 (this file): everything computable from existing data. Items
 * that need new capture — Delay Reason, Supplier PO details, Rework,
 * PIC, Revised Due Date — show an honest empty / N/A state.
 * ------------------------------------------------------------------ */

// ---------- time helpers (Malaysia) ----------
function klToday(): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}
function klDayOf(iso: string | null | undefined): string {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}
const DAY_MS = 86400000;
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / DAY_MS);
}
function addDays(ymd: string, n: number): string {
  return new Date(Date.parse(ymd + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
}
function shortDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-MY", { day: "2-digit", month: "short" });
}
function weekday(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-MY", { weekday: "short" });
}
function hoursSince(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return isNaN(t) ? null : Math.max(0, (nowMs - t) / 3600000);
}
function fmtDur(hours: number | null): string {
  if (hours == null) return "—";
  if (hours < 24) return `${Math.round(hours)}h`;
  const d = hours / 24;
  return d < 10 ? `${d.toFixed(1)}d` : `${Math.round(d)}d`;
}

// ---------- domain ----------
function laneOf(j: ProductionJob): string {
  if (j.status === "waiting" || j.status === "pending_confirmation" || j.status === "check_file") return "check_file";
  if (j.status === "on_hold") return "on_hold";
  if (j.status === "processing") {
    if (j.productionStage === "router_3d") return "router_3d";
    if (j.productionStage === "qc") return "qc";
    if (j.productionStage === "staged") return "staged";
    return "in_progress";
  }
  if (j.status === "ready") return "ready";
  if (j.status === "shipped") return "shipped";
  if (j.status === "collection") return "collection";
  if (j.status === "delivered") return "delivered";
  return "in_progress";
}
// Stages where production is ACTIVELY happening (job not finished). Everything past
// QC (staged/ready/shipped) is production-done and only awaits hand-over.
const UNFINISHED_LANES = ["check_file", "in_progress", "router_3d", "qc", "on_hold"];
const DONE_LANES = ["collection", "delivered"];
const isUnfinished = (j: ProductionJob) => UNFINISHED_LANES.includes(laneOf(j));

// Production stages for the bottleneck chart + stage labels/colours.
const STAGES: { key: string; label: string; color: string }[] = [
  { key: "check_file", label: "Check File", color: "#2dd4bf" },
  { key: "in_progress", label: "Job In Progress", color: "#6fd0ff" },
  { key: "router_3d", label: "Router & 3D Printer", color: "#b08bff" },
  { key: "qc", label: "QC", color: "#ffab3c" },
  { key: "staged", label: "Ready for AC / RS", color: "#8fd0ff" },
  { key: "ready", label: "Available for Collection", color: "#3ecf8e" },
  { key: "shipped", label: "Ready to Ship", color: "#f0c758" },
];
const stageLabel = (k: string) => STAGES.find((s) => s.key === k)?.label ?? (k === "on_hold" ? "On Hold" : k);
const stageColor = (k: string) => STAGES.find((s) => s.key === k)?.color ?? "#9fb0c6";

// Default stuck thresholds (hours in a stage). Admin-configurable later (Phase 2).
const STUCK_HOURS: Record<string, number> = { check_file: 24, in_progress: 48, router_3d: 48, qc: 12 };
function stuckHours(j: ProductionJob): number | null {
  const thr = STUCK_HOURS[laneOf(j)];
  return thr ?? null;
}
function isStuck(j: ProductionJob, nowMs: number): boolean {
  const thr = stuckHours(j);
  const h = hoursSince(j.stageSince, nowMs);
  return thr != null && h != null && h > thr;
}

function productCategory(name: string): string {
  const n = (name || "").toLowerCase();
  if (n.includes("box up") || n.includes("box-up")) return "3D LED Box Up";
  if (n.includes("neon")) return "Neon Sign";
  if (n.includes("pvc foamboard") || n.includes("foam board")) return "PVC Foamboard";
  if (n.includes("acrylic")) return "Acrylic";
  if (n.includes("lightbox") || n.includes("light box")) return "Lightbox";
  if (/sticker|print|banner|poster|bunting|backdrop|zigzag|roll ?up|x stand/.test(n)) return "Sticker & Printing";
  return "Other Products";
}

// Unfinished-job urgency bucket (mutually exclusive).
function bucketOf(j: ProductionJob, today: string): "overdue" | "today" | "atrisk" | "ontrack" | "nodue" {
  if (!j.dueDate) return "nodue";
  const d = daysBetween(j.dueDate, today);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d <= 2) return "atrisk";
  return "ontrack";
}

// Add-ons ordered separately from a supplier (the Check File outsource twins).
const OUTSOURCE: { key: string; label: string; match: (j: ProductionJob) => boolean }[] = [
  { key: "sticker", label: "UV sticker", match: (j) => (j.options ?? []).some((o) => /uv\s*print/i.test(o.value)) },
  { key: "spray", label: "2K spray", match: (j) => (j.options ?? []).some((o) => /2k\s*spray/i.test(o.value)) },
  { key: "acrylic", label: "10mm clear acrylic", match: (j) => /10\s*mm\s*clear\s*acrylic/i.test(`${j.productName ?? ""} ${(j.options ?? []).map((o) => o.value).join(" ")}`) },
];
const isBoxUp = (j: ProductionJob) => /box\s*up|box-up/i.test(j.productName || "");

type Stats = { monthly: { month: string; completed: number; onTime: number; late: number; noDue: number; onTimeRate: number | null }[]; currentlyOverdue: number };
type DateKey = "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month";

export default function AdminProductionOverview() {
  const [jobs, setJobs] = useState<ProductionJob[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  // Filters
  const [fProduct, setFProduct] = useState("all");
  const [fStage, setFStage] = useState("all");
  const [fStatus, setFStatus] = useState("all");
  const [dateKey, setDateKey] = useState<DateKey>("this_month");
  const [schedDays, setSchedDays] = useState<7 | 14 | 30>(7);
  const [trendGran, setTrendGran] = useState<"daily" | "weekly" | "monthly">("monthly");
  const [tab, setTab] = useState("overdue");
  const [modal, setModal] = useState<{ title: string; jobs: ProductionJob[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [board, st] = await Promise.all([api.adminProduction(), api.adminProductionStats(12)]);
      setJobs(board.jobs);
      setStats(st as Stats);
      setUpdatedAt(new Date());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the overview");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const resetFilters = () => { setFProduct("all"); setFStage("all"); setFStatus("all"); setDateKey("this_month"); };

  // Product-type filter applies across the whole dashboard; stage/status apply to the
  // job-list tabs (so the top metrics stay a true floor snapshot).
  const scoped = useMemo(() => (fProduct === "all" ? jobs : jobs.filter((j) => productCategory(j.productName) === fProduct)), [jobs, fProduct]);

  const nowMs = Date.now();
  const m = useMemo(() => {
    const today = klToday();
    const tomorrow = addDays(today, 1);
    const inProd = scoped.filter(isUnfinished);
    const withDue = inProd.filter((j) => j.dueDate);

    const overdue = withDue.filter((j) => daysBetween(j.dueDate!, today) < 0).sort((a, b) => daysBetween(a.dueDate!, today) - daysBetween(b.dueDate!, today));
    const dueToday = withDue.filter((j) => j.dueDate === today);
    const dueTomorrow = withDue.filter((j) => j.dueDate === tomorrow);
    const dueWeek = withDue.filter((j) => { const d = daysBetween(j.dueDate!, today); return d >= 0 && d <= 7; });
    const atRisk = withDue.filter((j) => bucketOf(j, today) === "atrisk");
    const onHold = scoped.filter((j) => laneOf(j) === "on_hold");
    const stuck = inProd.filter((j) => isStuck(j, nowMs));
    const noDue = inProd.filter((j) => !j.dueDate);
    // Awaiting supplier = box-up jobs still in production with an unordered outsource add-on.
    const awaitingSupplier = inProd.filter((j) => isBoxUp(j) && OUTSOURCE.some((o) => o.match(j) && !j.separateOrders?.[o.key]));

    const pendingCollection = scoped.filter((j) => laneOf(j) === "ready");
    const pendingShipment = scoped.filter((j) => laneOf(j) === "shipped");
    const overdueRate = inProd.length > 0 ? Math.round((overdue.length / inProd.length) * 100) : null;

    // Completed = production finished (finishedAt set OR in a done/hand-over lane).
    const isDoneProd = (j: ProductionJob) => !!j.finishedAt || ["staged", "ready", "shipped", "collection", "delivered"].includes(laneOf(j));
    const completedDay = (j: ProductionJob) => klDayOf(j.finishedAt) || klDayOf(j.completedAt);
    const done = scoped.filter(isDoneProd);
    const compToday = done.filter((j) => completedDay(j) === today);
    const compWeek = done.filter((j) => { const d = completedDay(j); return d && daysBetween(today, d) >= 0 && daysBetween(today, d) <= 6; });
    const compMonth = done.filter((j) => (completedDay(j) || "").slice(0, 7) === today.slice(0, 7));
    // On-time rate (completed this month, by finished_at vs due).
    const compMonthDue = compMonth.filter((j) => j.dueDate);
    const onTimeCount = compMonthDue.filter((j) => completedDay(j) <= j.dueDate!).length;
    const onTimeRate = compMonthDue.length > 0 ? Math.round((onTimeCount / compMonthDue.length) * 100) : null;
    // Avg production time (order → finished), days, completed this month.
    const leadDays = compMonth.map((j) => { const f = completedDay(j); return j.orderDate && f ? daysBetween(f, klDayOf(j.orderDate)) : null; }).filter((v): v is number => v != null && v >= 0);
    const avgLead = leadDays.length ? Math.round((leadDays.reduce((a, b) => a + b, 0) / leadDays.length) * 10) / 10 : null;

    // Active job health (mutually exclusive buckets over unfinished jobs).
    const health = { overdue: overdue.length, today: dueToday.length, atrisk: atRisk.length, ontrack: withDue.filter((j) => bucketOf(j, today) === "ontrack").length };
    const healthTotal = health.overdue + health.today + health.atrisk + health.ontrack;

    // Overdue aging buckets.
    const aging = { a: 0, b: 0, c: 0, d: 0 };
    let agingDaysSum = 0, agingMax = 0;
    for (const j of overdue) { const late = -daysBetween(j.dueDate!, today); agingDaysSum += late; agingMax = Math.max(agingMax, late); if (late <= 3) aging.a++; else if (late <= 7) aging.b++; else if (late <= 14) aging.c++; else aging.d++; }

    // Schedule (next N days) + overdue backlog.
    const sched = Array.from({ length: schedDays }, (_, i) => {
      const day = addDays(today, i);
      const dayJobs = withDue.filter((j) => j.dueDate === day);
      return { day, jobs: dayJobs };
    });
    const schedMax = Math.max(1, ...sched.map((d) => d.jobs.length));

    // Bottleneck by stage (active floor incl. hand-over lanes).
    const floorLanes = [...UNFINISHED_LANES, "staged", "ready", "shipped"];
    const floor = scoped.filter((j) => floorLanes.includes(laneOf(j)));
    const byStage = STAGES.map((s) => {
      const items = floor.filter((j) => laneOf(j) === s.key);
      const seg = { normal: 0, atrisk: 0, today: 0, overdue: 0 };
      const times: number[] = [];
      let longest = 0, stuckN = 0;
      for (const j of items) {
        const b = bucketOf(j, today);
        if (b === "overdue") seg.overdue++; else if (b === "today") seg.today++; else if (b === "atrisk") seg.atrisk++; else seg.normal++;
        const h = hoursSince(j.stageSince, nowMs); if (h != null) { times.push(h); longest = Math.max(longest, h); }
        if (isStuck(j, nowMs)) stuckN++;
      }
      // on_hold jobs sit in the in_progress column visually — fold their count in.
      const extra = s.key === "in_progress" ? floor.filter((j) => laneOf(j) === "on_hold") : [];
      const avg = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
      return { ...s, items: [...items, ...extra], total: items.length + extra.length, overdue: seg.overdue, seg, avg, longest: longest || null, stuck: stuckN };
    });
    const stageMax = Math.max(1, ...byStage.map((s) => s.total));

    // Production by product category.
    const cats = new Map<string, ProductionJob[]>();
    for (const j of scoped) { const c = productCategory(j.productName); if (!cats.has(c)) cats.set(c, []); cats.get(c)!.push(j); }
    const products = [...cats.entries()].map(([cat, js]) => {
      const active = js.filter(isUnfinished);
      const comp = js.filter(isDoneProd);
      const od = active.filter((j) => j.dueDate && daysBetween(j.dueDate, today) < 0);
      const compDue = comp.filter((j) => j.dueDate);
      const ot = compDue.filter((j) => completedDay(j) <= j.dueDate!).length;
      const lead = comp.map((j) => { const f = completedDay(j); return j.orderDate && f ? daysBetween(f, klDayOf(j.orderDate)) : null; }).filter((v): v is number => v != null && v >= 0);
      return {
        cat, total: js.length, active: active.length, completed: comp.length, overdue: od.length, jobs: js,
        overdueRate: active.length ? Math.round((od.length / active.length) * 100) : 0,
        avgDays: lead.length ? Math.round((lead.reduce((a, b) => a + b, 0) / lead.length) * 10) / 10 : null,
        onTime: compDue.length ? Math.round((ot / compDue.length) * 100) : null,
      };
    }).sort((a, b) => b.total - a.total);

    // Outsource (supplier) monitoring from the Check File purchase tasks.
    const outsourceRows: { job: ProductionJob; item: string; key: string; ordered: boolean; by?: string; at?: string }[] = [];
    for (const j of scoped) {
      if (!isBoxUp(j)) continue;
      for (const o of OUTSOURCE) {
        if (!o.match(j)) continue;
        const rec = j.separateOrders?.[o.key];
        outsourceRows.push({ job: j, item: o.label, key: o.key, ordered: !!rec, by: rec?.byName, at: rec?.at });
      }
    }
    const outOrdered = outsourceRows.filter((r) => r.ordered);
    const outPending = outsourceRows.filter((r) => !r.ordered);

    // Performance trend (from order / finished dates; backlog is point-in-time).
    const periods = buildPeriods(today, trendGran);
    const trend = periods.map((p) => {
      const created = scoped.filter((j) => { const d = klDayOf(j.orderDate); return d && d >= p.start && d <= p.end; }).length;
      const completedIn = done.filter((j) => { const d = completedDay(j); return d && d >= p.start && d <= p.end; });
      const onT = completedIn.filter((j) => j.dueDate && completedDay(j) <= j.dueDate).length;
      const late = completedIn.filter((j) => j.dueDate && completedDay(j) > j.dueDate).length;
      // Point-in-time backlog: created on/before period end, not finished by then, past due by then.
      const backlog = scoped.filter((j) => {
        const od = klDayOf(j.orderDate); if (!od || od > p.end) return false;
        const fd = completedDay(j); if (fd && fd <= p.end) return false; // finished within/by period
        return !!j.dueDate && j.dueDate < p.end;
      }).length;
      return { ...p, created, completed: completedIn.length, onTime: onT, late, backlog };
    });
    const trendMax = Math.max(1, ...trend.flatMap((t) => [t.created, t.completed]));

    const month = stats?.monthly?.find((x) => x.month === today.slice(0, 7)) ?? null;

    return {
      today, overdue, dueToday, dueTomorrow, dueWeek, atRisk, onHold, stuck, noDue, awaitingSupplier,
      inProd, pendingCollection, pendingShipment, overdueRate,
      compToday, compWeek, compMonth, onTimeRate, avgLead,
      health, healthTotal, aging, agingAvg: overdue.length ? Math.round((agingDaysSum / overdue.length) * 10) / 10 : null, agingMax,
      sched, schedMax, byStage, stageMax, products, outsourceRows, outOrdered, outPending, trend, trendMax, month,
    };
  }, [scoped, stats, schedDays, trendGran, nowMs]);

  if (loading) return <div className="po-wrap"><div className="adm-card-sub">Loading overview…</div></div>;
  if (error) return <div className="po-wrap"><div className="quote-empty">{error}</div></div>;

  const pct = (v: number | null | undefined) => (v == null ? "N/A" : `${v}%`);
  const open = (title: string, js: ProductionJob[]) => setModal({ title, jobs: js });
  const productOptions = [...new Set(jobs.map((j) => productCategory(j.productName)))].sort();

  // KPI card
  const Kpi = ({ cap, val, sub, tone, jobsFor, na }: { cap: string; val: React.ReactNode; sub?: string; tone?: string; jobsFor?: ProductionJob[]; na?: boolean }) => (
    <button type="button" className={`po-kpi${tone ? " po-kpi-" + tone : ""}${jobsFor && jobsFor.length ? " is-clickable" : ""}`} disabled={!jobsFor || !jobsFor.length} onClick={() => jobsFor && open(cap, jobsFor)}>
      <span className="po-kpi-cap">{cap}</span>
      <strong className="po-kpi-num">{na ? "N/A" : val}</strong>
      {sub && <span className="po-kpi-sub">{sub}</span>}
    </button>
  );

  return (
    <div className="po-wrap">
      <div className="po-head">
        <div>
          <h1>Production Overview</h1>
          <p className="adm-card-sub">Live floor dashboard — what&apos;s due, what&apos;s late, where jobs pile up, and how production is keeping pace. Malaysia time.</p>
        </div>
        <div className="po-head-right">
          {updatedAt && <span className="po-updated">Updated {updatedAt.toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" })}</span>}
          <button type="button" className="hero-btn" onClick={load}>↻ Refresh</button>
        </div>
      </div>

      {/* Filters */}
      <div className="po-filters">
        <select className="adm-select po-f" value={fProduct} onChange={(e) => setFProduct(e.target.value)}>
          <option value="all">All products</option>
          {productOptions.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <select className="adm-select po-f" value={fStage} onChange={(e) => setFStage(e.target.value)}>
          <option value="all">All stages</option>
          {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          <option value="on_hold">On Hold</option>
        </select>
        <select className="adm-select po-f" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
          <option value="all">All job states</option>
          <option value="unfinished">In production</option>
          <option value="overdue">Overdue</option>
          <option value="done">Completed</option>
        </select>
        <select className="adm-select po-f" value={dateKey} onChange={(e) => setDateKey(e.target.value as DateKey)} title="Applies to completion / trend sections">
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="this_week">This Week</option>
          <option value="last_week">Last Week</option>
          <option value="this_month">This Month</option>
          <option value="last_month">Last Month</option>
        </select>
        <button type="button" className="po-reset" onClick={resetFilters}>Reset</button>
      </div>

      {/* Section 1 — Key Metrics */}
      <div className="po-kpi-row">
        <Kpi cap="Due Today" val={m.dueToday.length} tone="today" sub="finish today" jobsFor={m.dueToday} />
        <Kpi cap="Due Tomorrow" val={m.dueTomorrow.length} tone="blue" sub={`by ${shortDate(addDays(m.today, 1))}`} jobsFor={m.dueTomorrow} />
        <Kpi cap="Overdue" val={m.overdue.length} tone="red" sub="past due, unfinished" jobsFor={m.overdue} />
      </div>
      {/* Compact status strip — the secondary numbers at a glance (small, so the
          top stays clean). Attention items (Stuck / At Risk / Awaiting Supplier …)
          live in the Action Center below. */}
      <div className="po-sstrip">
        <button type="button" className="po-sstat is-clickable" onClick={() => open("In production", m.inProd)}><strong>{m.inProd.length}</strong><span>in production</span></button>
        <div className="po-sstat"><strong className={m.overdueRate != null && m.overdueRate > 0 ? "po-neg" : undefined}>{pct(m.overdueRate)}</strong><span>overdue rate</span></div>
        <div className="po-sstat"><strong className="po-pos">{pct(m.onTimeRate)}</strong><span>on-time (month)</span></div>
        <button type="button" className="po-sstat is-clickable" onClick={() => m.compMonth.length && open("Completed this month", m.compMonth)}><strong>{m.compMonth.length}</strong><span>completed (month)</span></button>
        <div className="po-sstat"><strong>{m.avgLead == null ? "N/A" : `${m.avgLead}d`}</strong><span>avg production</span></div>
        <button type="button" className="po-sstat is-clickable" onClick={() => m.pendingCollection.length && open("Pending collection", m.pendingCollection)}><strong>{m.pendingCollection.length}</strong><span>pending collection</span></button>
        <button type="button" className="po-sstat is-clickable" onClick={() => m.pendingShipment.length && open("Pending shipment", m.pendingShipment)}><strong>{m.pendingShipment.length}</strong><span>pending shipment</span></button>
      </div>

      {/* Section 2 — Action Center */}
      <section className="po-card">
        <h3 className="po-card-h">Production Action Center</h3>
        <div className="po-actions">
          {([
            ["Overdue", m.overdue, "red"], ["Due Today", m.dueToday, "today"], ["Due Tomorrow", m.dueTomorrow, "blue"],
            ["At Risk", m.atRisk, "today"], ["Stuck Jobs", m.stuck, "red"], ["Awaiting Supplier", m.awaitingSupplier, "purple"],
            ["On Hold", m.onHold, "purple"], ["No Due Date", m.noDue, "grey"], ["Ready for Collection", m.pendingCollection, "green"],
            ["Ready to Ship", m.pendingShipment, "green"],
          ] as [string, ProductionJob[], string][]).filter(([, js]) => js.length > 0)
            .sort((a, b) => b[1].length - a[1].length)
            .map(([label, js, tone]) => (
              <button key={label} type="button" className={`po-act po-act-${tone}`} onClick={() => open(label, js)}>
                <strong>{js.length}</strong><span>{label}</span>
              </button>
            ))}
          {[m.overdue, m.dueToday, m.stuck, m.atRisk, m.awaitingSupplier, m.onHold].every((x) => x.length === 0) && (
            <div className="adm-card-sub">✅ Nothing needs attention right now.</div>
          )}
        </div>
      </section>

      {/* Section 3 — Schedule + Active Job Health */}
      <div className="po-grid po-grid-2">
        <section className="po-card">
          <div className="po-card-h po-card-h-row">
            <span>Production Schedule</span>
            <span className="po-seg">{([7, 14, 30] as const).map((d) => <button key={d} type="button" className={schedDays === d ? "is-on" : ""} onClick={() => setSchedDays(d)}>{d}d</button>)}</span>
          </div>
          <div className="po-bars">
            {m.sched.map((d, i) => (
              <button key={d.day} type="button" className="po-bar-col" disabled={!d.jobs.length} onClick={() => d.jobs.length && open(`Due ${shortDate(d.day)}`, d.jobs)}>
                <div className="po-bar-track">
                  <div className={`po-bar-fill${i === 0 ? " is-today" : ""}`} style={{ height: `${Math.round((d.jobs.length / m.schedMax) * 100)}%` }}>
                    {d.jobs.length > 0 && <span className="po-bar-val">{d.jobs.length}</span>}
                  </div>
                </div>
                <span className="po-bar-day">{i === 0 ? "Today" : weekday(d.day)}</span>
                {schedDays <= 14 && <span className="po-bar-date">{shortDate(d.day)}</span>}
              </button>
            ))}
          </div>
          <button type="button" className="po-backlog" disabled={!m.overdue.length} onClick={() => m.overdue.length && open("Overdue backlog", m.overdue)}>
            ⚠ Overdue backlog: <strong>{m.overdue.length}</strong> jobs past due (shown separately, not in the days above)
          </button>
        </section>

        <section className="po-card">
          <h3 className="po-card-h">Active Job Health</h3>
          <Donut
            total={m.healthTotal}
            segments={[
              { label: "On Track", value: m.health.ontrack, color: "#3ecf8e", jobs: scopedBucket(scoped, m.today, "ontrack") },
              { label: "Due Today", value: m.health.today, color: "#ffab3c", jobs: m.dueToday },
              { label: "At Risk", value: m.health.atrisk, color: "#ff9f43", jobs: m.atRisk },
              { label: "Overdue", value: m.health.overdue, color: "#ff566e", jobs: m.overdue },
            ]}
            center={{ num: m.overdueRate == null ? "N/A" : `${m.overdueRate}%`, label: "overdue rate" }}
            onSeg={open}
            empty="No unfinished jobs with a due date."
          />
        </section>
      </div>

      {/* Section 4 — Bottleneck + Overdue Aging */}
      <div className="po-grid po-grid-2">
        <section className="po-card">
          <h3 className="po-card-h">Production Bottleneck — by stage</h3>
          <div className="po-stage-list">
            {m.byStage.map((s) => (
              <div key={s.key} className="po-bn-row">
                <button type="button" className="po-bn-label" disabled={!s.total} onClick={() => s.total && open(stageLabel(s.key), s.items)}>{s.label}</button>
                <div className="po-bn-track" title={`${s.total} jobs`}>
                  {(["overdue", "today", "atrisk", "normal"] as const).map((seg) => s.seg[seg] > 0 && (
                    <div key={seg} className={`po-bn-seg po-bn-${seg}`} style={{ width: `${(s.seg[seg] / m.stageMax) * 100}%` }} />
                  ))}
                </div>
                <span className="po-bn-count">{s.total}</span>
                <span className="po-bn-meta">{s.overdue > 0 && <em className="po-bn-od">{s.overdue} od</em>} avg {fmtDur(s.avg)} · max {fmtDur(s.longest)}{s.stuck > 0 && <em className="po-bn-stuck"> · {s.stuck} stuck</em>}</span>
              </div>
            ))}
          </div>
          <div className="po-legend">
            <span><i style={{ background: "#ff566e" }} />Overdue</span><span><i style={{ background: "#ffab3c" }} />Due today</span>
            <span><i style={{ background: "#ff9f43" }} />At risk</span><span><i style={{ background: "#4a6fa5" }} />On track</span>
          </div>
        </section>

        <section className="po-card">
          <h3 className="po-card-h">Overdue Aging</h3>
          <Donut
            total={m.overdue.length}
            segments={[
              { label: "1–3 days", value: m.aging.a, color: "#ffab3c", jobs: m.overdue.filter((j) => -daysBetween(j.dueDate!, m.today) <= 3) },
              { label: "4–7 days", value: m.aging.b, color: "#ff8c42", jobs: m.overdue.filter((j) => { const l = -daysBetween(j.dueDate!, m.today); return l > 3 && l <= 7; }) },
              { label: "8–14 days", value: m.aging.c, color: "#ff6b57", jobs: m.overdue.filter((j) => { const l = -daysBetween(j.dueDate!, m.today); return l > 7 && l <= 14; }) },
              { label: "14+ days", value: m.aging.d, color: "#ff566e", jobs: m.overdue.filter((j) => -daysBetween(j.dueDate!, m.today) > 14) },
            ]}
            center={{ num: String(m.overdue.length), label: "overdue" }}
            onSeg={open}
            empty="🎉 Nothing overdue."
          />
          <div className="po-aging-meta">Avg overdue <b>{m.agingAvg == null ? "—" : `${m.agingAvg}d`}</b> · Longest <b>{m.agingMax || 0}d</b></div>
        </section>
      </div>

      {/* Section 5 — Performance Trend + Delay Reason */}
      <div className="po-grid po-grid-2">
        <section className="po-card">
          <div className="po-card-h po-card-h-row">
            <span>Production Performance Trend</span>
            <span className="po-seg">{(["daily", "weekly", "monthly"] as const).map((g) => <button key={g} type="button" className={trendGran === g ? "is-on" : ""} onClick={() => setTrendGran(g)}>{g[0].toUpperCase() + g.slice(1)}</button>)}</span>
          </div>
          <div className="po-trend">
            {m.trend.map((t) => (
              <div key={t.label} className="po-trend-col" title={`New ${t.created} · Done ${t.completed} · On-time ${t.onTime} · Late ${t.late} · Backlog ${t.backlog}`}>
                <div className="po-trend-bars">
                  <div className="po-trend-bar po-tr-new" style={{ height: `${Math.round((t.created / m.trendMax) * 100)}%` }} />
                  <div className="po-trend-bar po-tr-done" style={{ height: `${Math.round((t.completed / m.trendMax) * 100)}%` }}>
                    <div className="po-tr-late" style={{ height: `${t.completed ? Math.round((t.late / t.completed) * 100) : 0}%` }} />
                  </div>
                </div>
                <span className="po-trend-lbl">{t.label}</span>
              </div>
            ))}
          </div>
          <div className="po-legend"><span><i style={{ background: "#6fd0ff" }} />New jobs</span><span><i style={{ background: "#3ecf8e" }} />Completed (on time)</span><span><i style={{ background: "#ff566e" }} />Completed late</span></div>
        </section>

        <section className="po-card">
          <h3 className="po-card-h">Delay Reason Analysis</h3>
          <div className="po-empty-feat">
            <div className="po-empty-ic">🕒</div>
            <strong>Not captured yet</strong>
            <p>Delay reasons need a capture step (prompt the PIC to pick a reason when a job goes overdue). This is a Phase-2 add-on — say the word and I&apos;ll build the reason table + the prompt, then this chart fills in automatically.</p>
          </div>
        </section>
      </div>

      {/* Section 6 — Production by Product */}
      <section className="po-card">
        <h3 className="po-card-h">Production by Product</h3>
        <div className="po-ptable">
          <div className="po-ptr po-pth"><span>Product</span><span className="po-r">Total</span><span className="po-r">Active</span><span className="po-r">Done</span><span className="po-r">Overdue</span><span className="po-r">Overdue%</span><span className="po-r">Avg days</span><span className="po-r">On-time%</span></div>
          {m.products.map((p) => (
            <button key={p.cat} type="button" className="po-ptr" onClick={() => open(p.cat, p.jobs)}>
              <span className="po-pname">{p.cat}</span>
              <span className="po-r">{p.total}</span><span className="po-r">{p.active}</span><span className="po-r">{p.completed}</span>
              <span className="po-r po-pod">{p.overdue}</span><span className="po-r">{p.overdueRate}%</span>
              <span className="po-r">{p.avgDays == null ? "—" : `${p.avgDays}`}</span><span className="po-r">{p.onTime == null ? "—" : `${p.onTime}%`}</span>
            </button>
          ))}
          {m.products.length === 0 && <div className="adm-card-sub" style={{ padding: 10 }}>No jobs.</div>}
        </div>
      </section>

      {/* Section 7 — Supplier & Outsource */}
      <section className="po-card">
        <h3 className="po-card-h po-card-h-row"><span>Supplier &amp; Outsource Monitoring</span>
          <span className="po-sub2">{m.outPending.length} pending · {m.outOrdered.length} ordered · {m.outsourceRows.length} total</span></h3>
        {m.outsourceRows.length === 0 ? (
          <div className="adm-card-sub" style={{ padding: 8 }}>No outsourced items on the current floor.</div>
        ) : (
          <div className="po-otable">
            <div className="po-otr po-oth"><span>Job</span><span>Product</span><span>Outsource item</span><span>Status</span><span>Ordered by</span><span>Supplier / PO</span></div>
            {m.outsourceRows.slice(0, 50).map((r, i) => (
              <div key={i} className="po-otr">
                <span className="po-job">{r.job.jobRef}</span>
                <span className="po-ell">{productCategory(r.job.productName)}</span>
                <span>{r.item}</span>
                <span>{r.ordered ? <em className="po-ok">✓ Ordered</em> : <em className="po-warn">⏳ Pending order</em>}</span>
                <span className="po-ell">{r.ordered ? `${r.by ?? "—"}${r.at ? " · " + shortDate(klDayOf(r.at)) : ""}` : "—"}</span>
                <span className="po-muted">— (Phase 2)</span>
              </div>
            ))}
          </div>
        )}
        <p className="po-note">Supplier name, PO number and expected / actual delivery dates need new fields — a Phase-2 add-on. Today this tracks whether each outsource item has been ordered (from the Check File “Mark as ordered”).</p>
      </section>

      {/* Section 8 — Detailed Job Lists */}
      <section className="po-card">
        <h3 className="po-card-h">Job Lists</h3>
        <div className="po-tabs">
          {([
            ["overdue", "Overdue", m.overdue], ["today", "Due Today", m.dueToday], ["tomorrow", "Due Tomorrow", m.dueTomorrow],
            ["week", "Upcoming (7d)", m.dueWeek], ["atrisk", "At Risk", m.atRisk], ["stuck", "Stuck", m.stuck],
            ["hold", "On Hold", m.onHold], ["done", "Completed (month)", m.compMonth],
          ] as [string, string, ProductionJob[]][]).map(([k, lbl, js]) => (
            <button key={k} type="button" className={`po-tab${tab === k ? " is-on" : ""}`} onClick={() => setTab(k)}>{lbl} <span>{js.length}</span></button>
          ))}
        </div>
        <JobTable jobs={tabJobs(tab, m)} today={m.today} nowMs={nowMs} />
      </section>

      {modal && <JobListModal title={modal.title} jobs={modal.jobs} today={m.today} nowMs={nowMs} onClose={() => setModal(null)} />}
    </div>
  );
}

// ---------- period builder for the trend ----------
function buildPeriods(today: string, gran: "daily" | "weekly" | "monthly"): { label: string; start: string; end: string }[] {
  const out: { label: string; start: string; end: string }[] = [];
  if (gran === "daily") {
    for (let i = 13; i >= 0; i--) { const d = addDays(today, -i); out.push({ label: shortDate(d).split(" ")[0], start: d, end: d }); }
  } else if (gran === "weekly") {
    for (let i = 7; i >= 0; i--) { const end = addDays(today, -i * 7); const start = addDays(end, -6); out.push({ label: shortDate(start), start, end: i === 0 ? today : end }); }
  } else {
    const [y, mo] = today.slice(0, 7).split("-").map(Number);
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(y, mo - 1 - i, 1));
      const start = d.toISOString().slice(0, 10);
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      out.push({ label: d.toLocaleDateString("en-MY", { month: "short", timeZone: "UTC" }), start, end: end > today ? today : end });
    }
  }
  return out;
}
function scopedBucket(jobs: ProductionJob[], today: string, b: string): ProductionJob[] {
  return jobs.filter((j) => isUnfinished(j) && j.dueDate && bucketOf(j, today) === b);
}
function tabJobs(tab: string, m: any): ProductionJob[] {
  switch (tab) {
    case "overdue": return m.overdue; case "today": return m.dueToday; case "tomorrow": return m.dueTomorrow;
    case "week": return m.dueWeek; case "atrisk": return m.atRisk; case "stuck": return m.stuck;
    case "hold": return m.onHold; case "done": return m.compMonth; default: return m.overdue;
  }
}

// ---------- Donut ----------
function Donut({ total, segments, center, onSeg, empty }: {
  total: number; segments: { label: string; value: number; color: string; jobs: ProductionJob[] }[];
  center: { num: string; label: string }; onSeg: (t: string, j: ProductionJob[]) => void; empty: string;
}) {
  if (total === 0) return <div className="adm-card-sub" style={{ padding: "26px 0" }}>{empty}</div>;
  let acc = 0;
  const stops = segments.map((s) => { const from = (acc / total) * 360; acc += s.value; const to = (acc / total) * 360; return `${s.color} ${from}deg ${to}deg`; }).join(", ");
  return (
    <div className="po-ring-wrap">
      <div className="po-ring" style={{ background: `conic-gradient(${stops})` }}>
        <div className="po-ring-hole"><strong>{center.num}</strong><span>{center.label}</span></div>
      </div>
      <div className="po-ring-legend">
        {segments.map((s) => (
          <button key={s.label} type="button" disabled={!s.value} onClick={() => s.value && onSeg(s.label, s.jobs)}>
            <i style={{ background: s.color }} /> {s.label} <b>{s.value}</b> <span className="po-ring-pct">{total ? Math.round((s.value / total) * 100) : 0}%</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- Job table (tab + modal share it) ----------
function JobTable({ jobs, today, nowMs }: { jobs: ProductionJob[]; today: string; nowMs: number }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const PER = 12;
  const filtered = q.trim() ? jobs.filter((j) => `${j.jobRef} ${j.productName} ${j.customerName ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) : jobs;
  const pages = Math.max(1, Math.ceil(filtered.length / PER));
  const pg = Math.min(page, pages - 1);
  const rows = filtered.slice(pg * PER, pg * PER + PER);
  const exportCsv = () => {
    const head = ["Job", "Product", "Customer", "Stage", "Due", "Days overdue", "Time in stage"];
    const lines = filtered.map((j) => {
      const late = j.dueDate ? -daysBetween(j.dueDate, today) : 0;
      return [j.jobRef, j.productName, j.customerName ?? "", stageLabel(laneOf(j)), j.dueDate ?? "", late > 0 ? late : "", fmtDur(hoursSince(j.stageSince, nowMs))].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `production-jobs.csv`; a.click();
  };
  if (!jobs.length) return <div className="adm-card-sub" style={{ padding: "10px 2px" }}>No jobs in this list.</div>;
  return (
    <div>
      <div className="po-jt-top">
        <input className="adm-input po-jt-search" placeholder="Search job / product / customer…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
        <button type="button" className="po-reset" onClick={exportCsv}>⭳ Export CSV</button>
      </div>
      <div className="po-jtable">
        <div className="po-jtr po-jth"><span>Job</span><span>Product</span><span>Customer</span><span>Stage</span><span>Due</span><span className="po-r">Overdue</span><span className="po-r">In stage</span></div>
        {rows.map((j) => {
          const late = j.dueDate ? -daysBetween(j.dueDate, today) : null;
          return (
            <div key={j.id} className="po-jtr">
              <a className="po-job" href={`/admin/production?view=flow`} title="Open the production board">{j.jobRef}</a>
              <span className="po-ell">{j.productName}</span>
              <span className="po-ell po-muted">{j.customerName ?? "—"}</span>
              <span><em className="po-chip" style={{ color: stageColor(laneOf(j)), borderColor: stageColor(laneOf(j)) }}>{stageLabel(laneOf(j))}</em></span>
              <span>{j.dueDate ? shortDate(j.dueDate) : "—"}</span>
              <span className="po-r">{late != null && late > 0 ? <b className="po-late">{late}d</b> : "—"}</span>
              <span className="po-r po-muted">{fmtDur(hoursSince(j.stageSince, nowMs))}</span>
            </div>
          );
        })}
      </div>
      {pages > 1 && (
        <div className="po-pager">
          <button type="button" disabled={pg === 0} onClick={() => setPage(pg - 1)}>‹</button>
          <span>{pg + 1} / {pages} · {filtered.length} jobs</span>
          <button type="button" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>›</button>
        </div>
      )}
    </div>
  );
}

// ---------- Modal ----------
function JobListModal({ title, jobs, today, nowMs, onClose }: { title: string; jobs: ProductionJob[]; today: string; nowMs: number; onClose: () => void }) {
  return (
    <div className="po-modal-bd" onClick={onClose}>
      <div className="po-modal" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="prod-modal-x" onClick={onClose} aria-label="Close">×</button>
        <h3 className="po-card-h">{title} <span className="po-sub2">({jobs.length})</span></h3>
        <JobTable jobs={jobs} today={today} nowMs={nowMs} />
      </div>
    </div>
  );
}
