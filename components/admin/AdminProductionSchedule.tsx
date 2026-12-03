"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ProductionJob, type ProductionHoliday } from "@/lib/api";

/* ------------------------------------------------------------------ *
 * Production Schedule — a standalone page. Row 1: three big cards
 * (Overdue, Today, Tomorrow). Row 2: five smaller cards (+2 … +6).
 * Each card shows a Total plus a 3D Printer / Neon / PVC Foam / Outsource
 * breakdown (one category per job, everything else = Outsource) and a
 * SCROLLABLE list of every job due that day. Sundays and public holidays
 * carry no production and show that instead. Live board data, Malaysia
 * time, due dates from the working-day + holiday engine.
 * ------------------------------------------------------------------ */

function klToday(): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}
const DAY_MS = 86400000;
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / DAY_MS);
}
function laneOf(j: ProductionJob): string {
  if (j.status === "waiting" || j.status === "pending_confirmation" || j.status === "check_file") return "check_file";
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
const NEED = ["check_file", "in_progress", "router_3d", "qc"];
const STAGE_LABEL: Record<string, string> = { check_file: "Check File", in_progress: "Job In Progress", router_3d: "Router & 3D Printer", qc: "QC" };
const COLOR_BY_I = ["c-gold", "c-cyan", "c-violet", "c-violet", "c-blue", "c-blue", "c-cyan"];

// Per-card product categories: 3D Printer (3D LED Box Up), Neon and PVC Foamboard
// are counted on their own; EVERYTHING ELSE counts as Outsource. One category per job.
const CATS = [
  { key: "3d", label: "3D Printer", cls: "psch-stat-3d" },
  { key: "neon", label: "Neon", cls: "psch-stat-neon" },
  { key: "pvc", label: "PVC Foam", cls: "psch-stat-pvc" },
  { key: "out", label: "Outsource", cls: "psch-stat-out" },
] as const;
function catOf(j: ProductionJob): string {
  const n = (j.productName || "").toLowerCase();
  if (/box up|box-up|3d printer/.test(n)) return "3d";
  if (n.includes("neon")) return "neon";
  if (/pvc foamboard|foam board/.test(n)) return "pvc";
  return "out";
}

function dparts(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return { long: dt.toLocaleDateString("en-MY", { day: "2-digit", month: "short" }), full: dt.toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" }), wd3: dt.toLocaleDateString("en-MY", { weekday: "short" }), dow: dt.getDay() };
}

export default function AdminProductionSchedule() {
  const [jobs, setJobs] = useState<ProductionJob[]>([]);
  const [holidays, setHolidays] = useState<ProductionHoliday[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Per-card category filter: card id ("overdue" or a YYYY-MM-DD day) -> category key, or null for "all".
  const [filter, setFilter] = useState<Record<string, string | null>>({});
  const toggleFilter = (cardId: string, key: string) =>
    setFilter((f) => ({ ...f, [cardId]: f[cardId] === key ? null : key }));

  const load = useCallback(async () => {
    try {
      const r = await api.adminProduction();
      setJobs(r.jobs);
      setHolidays(r.holidays ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the schedule");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const holidayByDay = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of holidays) m.set(h.day, h.label || "Public Holiday");
    return m;
  }, [holidays]);

  const g = useMemo(() => {
    const today = klToday();
    const byRef = (a: ProductionJob, b: ProductionJob) => a.ref.localeCompare(b.ref, undefined, { numeric: true, sensitivity: "base" }) || a.jobNo - b.jobNo;
    const prod = jobs.filter((j) => NEED.includes(laneOf(j)));
    const dayStr = (n: number) => new Date(Date.parse(today + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
    const overdue = prod.filter((j) => j.dueDate && daysBetween(j.dueDate, today) < 0).sort(byRef);
    const days = Array.from({ length: 7 }, (_, i) => ({ i, day: dayStr(i), list: prod.filter((j) => j.dueDate === dayStr(i)).sort(byRef) }));
    return { today, overdue, days, rangeEnd: dayStr(7) };
  }, [jobs]);

  if (loading) return <div className="prod-wrap"><div className="adm-card-sub">Loading the schedule…</div></div>;
  if (error) return <div className="prod-wrap"><div className="quote-empty">{error}</div></div>;

  const lateOf = (j: ProductionJob) => (j.dueDate ? -daysBetween(j.dueDate, g.today) : 0);
  // Jobs shown in a card after its active category filter (if any) is applied.
  const visible = (list: ProductionJob[], cardId: string) => {
    const active = filter[cardId];
    return active ? list.filter((j) => catOf(j) === active) : list;
  };
  const Stats = ({ list, cardId }: { list: ProductionJob[]; cardId: string }) => {
    if (!list.length) return null;
    const counts: Record<string, number> = { "3d": 0, neon: 0, pvc: 0, out: 0 };
    for (const j of list) counts[catOf(j)]++;
    const shown = CATS.filter((c) => counts[c.key] > 0);
    if (!shown.length) return null;
    const active = filter[cardId] ?? null;
    const showAll = shown.length >= 2;
    return (
      <div className="psch-col-stats">
        {showAll && (
          <button
            type="button"
            className={`psch-stat psch-stat-all${active === null ? " is-active" : ""}`}
            onClick={() => setFilter((f) => ({ ...f, [cardId]: null }))}
            title={active === null ? "Showing all" : "Show all"}
          >
            {list.length} <b>All</b>
          </button>
        )}
        {shown.map((c) => {
          const on = active === c.key;
          const dim = active != null && !on;
          return (
            <button
              type="button"
              key={c.key}
              className={`psch-stat ${c.cls}${on ? " is-active" : ""}${dim ? " is-dim" : ""}`}
              onClick={() => toggleFilter(cardId, c.key)}
              title={on ? `Showing only ${c.label} — click to show all` : `Show only ${c.label}`}
            >
              {counts[c.key]} <b>{c.label}</b>
            </button>
          );
        })}
      </div>
    );
  };
  const JobRow = ({ j, showLate }: { j: ProductionJob; showLate?: boolean }) => (
    <a className="psch-job" href="/admin/production?view=flow" title="Open the production board">
      <span className="psch-job-ref">{j.jobRef}</span>
      <span className="psch-job-prod">{j.productName}{showLate && <em className="psch-late-inline"> {lateOf(j)}d late</em>}</span>
    </a>
  );

  const renderDay = (d: { i: number; day: string; list: ProductionJob[] }) => {
    const p = dparts(d.day);
    const sunday = p.dow === 0;
    const holiday = holidayByDay.get(d.day);
    const off = holiday || (sunday ? "No Production\n(Sunday)" : null);
    const label = d.i === 0 ? "Today" : d.i === 1 ? "Tomorrow" : `+${d.i} Days`;
    const cls = off ? "c-grey" : COLOR_BY_I[d.i] ?? "c-blue";
    return (
      <div key={d.day} className={`psch-col ${cls}${d.i === 0 ? " is-today" : ""}${off ? " is-off" : ""}`}>
        <div className="psch-col-head">
          <span className="psch-col-ic">📅</span>
          <div className="psch-col-when">
            <div className="psch-col-label">{label}</div>
            <div className="psch-col-date">{p.long} ({p.wd3})</div>
          </div>
        </div>
        {off ? (
          <>
            <div className="psch-col-count"><strong>–</strong></div>
            <div className="psch-off">
              <div className="psch-off-ic">{holiday ? "🎉" : "🗓️"}</div>
              {holiday ? (<span><b>Public Holiday</b><br />{holiday}</span>) : (<span>No Production<br />(Sunday)</span>)}
            </div>
          </>
        ) : (
          <>
            <div className="psch-col-count"><strong>{d.list.length}</strong> <span>Jobs</span></div>
            <Stats list={d.list} cardId={d.day} />
            <div className="psch-col-jobs">
              {(() => {
                if (d.list.length === 0) return <div className="psch-col-empty">No jobs due</div>;
                const vis = visible(d.list, d.day);
                if (vis.length === 0) return <div className="psch-col-empty">No jobs in this category</div>;
                return vis.map((j) => <JobRow key={j.id} j={j} />);
              })()}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="prod-wrap psch-wrap">
      <div className="psch-head">
        <div className="psch-titlebox">
          <span className="psch-ic">📅</span>
          <div>
            <h1>Production Schedule</h1>
            <p className="adm-card-sub">Daily production jobs by due date (Today – Next 7 Days)</p>
          </div>
        </div>
        <button type="button" className="psch-range" onClick={load} title="Refresh">
          📅 {dparts(g.today).long} – {dparts(g.rangeEnd).full} <span className="psch-range-caret">⟳</span>
        </button>
      </div>

      {/* Row 1 (big): Overdue + Today + Tomorrow */}
      <div className="psch-grid psch-grid-3">
        <div className="psch-col c-red">
          <div className="psch-col-head">
            <span className="psch-col-ic">⚠</span>
            <div className="psch-col-when">
              <div className="psch-col-label">Overdue</div>
              <div className="psch-col-date">past due, still unfinished</div>
            </div>
          </div>
          <div className="psch-col-count"><strong>{g.overdue.length}</strong> <span>Jobs</span></div>
          <Stats list={g.overdue} cardId="overdue" />
          <div className="psch-col-jobs">
            {(() => {
              if (g.overdue.length === 0) return <div className="psch-col-empty">Nothing overdue 🎉</div>;
              const vis = visible(g.overdue, "overdue");
              if (vis.length === 0) return <div className="psch-col-empty">No jobs in this category</div>;
              return vis.map((j) => <JobRow key={j.id} j={j} showLate />);
            })()}
          </div>
        </div>
        {g.days.slice(0, 2).map((d) => renderDay(d))}
      </div>

      {/* Row 2 (smaller, more of them): +2 … +6 */}
      <div className="psch-grid psch-grid-5">
        {g.days.slice(2).map((d) => renderDay(d))}
      </div>
    </div>
  );
}
