"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ProductionJob } from "@/lib/api";

/* ------------------------------------------------------------------ *
 * Production Schedule — a standalone page: a 7-day board of what still
 * needs FINISHING, one card per day (Today + next 6 days), plus an
 * overdue backlog bar. Only in-production jobs appear; each day is
 * sorted by job number (earliest first). Live board data, Malaysia time,
 * due dates from the working-day engine (Sundays carry no production).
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

function dparts(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return {
    long: dt.toLocaleDateString("en-MY", { day: "2-digit", month: "short" }),
    full: dt.toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" }),
    wd3: dt.toLocaleDateString("en-MY", { weekday: "short" }),
    dow: dt.getDay(), // 0 = Sunday
  };
}

export default function AdminProductionSchedule() {
  const [jobs, setJobs] = useState<ProductionJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<{ title: string; jobs: ProductionJob[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.adminProduction();
      setJobs(r.jobs);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the schedule");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const g = useMemo(() => {
    const today = klToday();
    const byRef = (a: ProductionJob, b: ProductionJob) =>
      a.ref.localeCompare(b.ref, undefined, { numeric: true, sensitivity: "base" }) || a.jobNo - b.jobNo;
    const prod = jobs.filter((j) => NEED.includes(laneOf(j)));
    const dayStr = (n: number) => new Date(Date.parse(today + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
    const overdue = prod.filter((j) => j.dueDate && daysBetween(j.dueDate, today) < 0).sort(byRef);
    const days = Array.from({ length: 7 }, (_, i) => ({ i, day: dayStr(i), list: prod.filter((j) => j.dueDate === dayStr(i)).sort(byRef) }));
    return { today, overdue, days, rangeEnd: dayStr(7) };
  }, [jobs]);

  if (loading) return <div className="prod-wrap"><div className="adm-card-sub">Loading the schedule…</div></div>;
  if (error) return <div className="prod-wrap"><div className="quote-empty">{error}</div></div>;

  const lateOf = (j: ProductionJob) => (j.dueDate ? -daysBetween(j.dueDate, g.today) : 0);

  const renderDay = (d: { i: number; day: string; list: ProductionJob[] }) => {
    const p = dparts(d.day);
    const sunday = p.dow === 0;
    const label = d.i === 0 ? "Today" : d.i === 1 ? "Tomorrow" : `+${d.i} Days`;
    const cls = sunday ? "c-grey" : COLOR_BY_I[d.i] ?? "c-blue";
    return (
      <div key={d.day} className={`psch-col ${cls}${d.i === 0 ? " is-today" : ""}${sunday ? " is-off" : ""}`}>
        <div className="psch-col-head">
          <span className="psch-col-ic">📅</span>
          <div className="psch-col-when">
            <div className="psch-col-label">{label}</div>
            <div className="psch-col-date">{p.long} ({p.wd3})</div>
          </div>
        </div>
        {sunday ? (
          <>
            <div className="psch-col-count"><strong>–</strong></div>
            <div className="psch-off">
              <div className="psch-off-ic">🗓️</div>
              <span>No Production<br />(Sunday)</span>
            </div>
          </>
        ) : (
          <>
            <div className="psch-col-count"><strong>{d.list.length}</strong> <span>Jobs</span></div>
            <div className="psch-col-jobs">
              {d.list.slice(0, 3).map((j) => (
                <a key={j.id} className="psch-job" href="/admin/production?view=flow" title="Open the production board">
                  <span className="psch-job-ref">{j.jobRef}</span>
                  <span className="psch-job-prod">{j.productName}</span>
                </a>
              ))}
              {d.list.length === 0 && <div className="psch-col-empty">No jobs due</div>}
              {d.list.length > 3 && (
                <button type="button" className="psch-more" onClick={() => setModal({ title: `${label} · ${p.long}`, jobs: d.list })}>
                  + {d.list.length - 3} more
                </button>
              )}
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
          <div className="psch-col-jobs">
            {g.overdue.slice(0, 3).map((j) => (
              <a key={j.id} className="psch-job" href="/admin/production?view=flow" title="Open the production board">
                <span className="psch-job-ref">{j.jobRef}</span>
                <span className="psch-job-prod">{j.productName} <em className="psch-late-inline">{lateOf(j)}d late</em></span>
              </a>
            ))}
            {g.overdue.length === 0 && <div className="psch-col-empty">Nothing overdue 🎉</div>}
            {g.overdue.length > 3 && (
              <button type="button" className="psch-more" onClick={() => setModal({ title: `Overdue · ${g.overdue.length} jobs`, jobs: g.overdue })}>
                View All {g.overdue.length}
              </button>
            )}
          </div>
        </div>
        {g.days.slice(0, 2).map((d) => renderDay(d))}
      </div>

      {/* Row 2 (smaller, more of them): +2 … +6 */}
      <div className="psch-grid psch-grid-5">
        {g.days.slice(2).map((d) => renderDay(d))}
      </div>

      {modal && (
        <div className="prod-modal-backdrop" onClick={() => setModal(null)}>
          <div className="prod-sched-modal" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="prod-modal-x" onClick={() => setModal(null)} aria-label="Close">×</button>
            <h2 className="prod-sched-title">{modal.title} <span className="adm-card-sub">({modal.jobs.length})</span></h2>
            <div className="prod-sched-group">
              <div className="prod-sched-list">
                {modal.jobs.map((j) => {
                  const late = lateOf(j);
                  return (
                    <a key={j.id} className="prod-sched-row" href="/admin/production?view=flow" title="Open the production board">
                      <strong className="prod-sched-ref">{j.jobRef}</strong>
                      <span className="prod-sched-prod">{j.productName}</span>
                      <span className="prod-sched-cust">{j.customerName ?? "—"}</span>
                      <span className="prod-sched-stage">{STAGE_LABEL[laneOf(j)] ?? laneOf(j)}</span>
                      {late > 0 && <span className="prod-sched-late">{late}d late</span>}
                    </a>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
