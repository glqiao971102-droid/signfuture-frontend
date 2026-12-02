"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ProductionJob } from "@/lib/api";

/* ------------------------------------------------------------------ *
 * Production Schedule — a standalone page (under Production): a day-by-
 * day plan of what still needs FINISHING. An overdue backlog on top,
 * then Today and each of the next 7 days. Only jobs still in production
 * appear; each group is sorted by job number (earliest first). Live data
 * from the board; Malaysia time; due dates from the working-day engine.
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
// Stages where production is still happening (job not yet finished).
const NEED = ["check_file", "in_progress", "router_3d", "qc"];
const STAGE_LABEL: Record<string, string> = {
  check_file: "Check File",
  in_progress: "Job In Progress",
  router_3d: "Router & 3D Printer",
  qc: "QC",
};

export default function AdminProductionSchedule() {
  const [jobs, setJobs] = useState<ProductionJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.adminProduction();
      setJobs(r.jobs);
      setUpdatedAt(new Date());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the schedule");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const g = useMemo(() => {
    const today = klToday();
    const byRef = (a: ProductionJob, b: ProductionJob) =>
      a.ref.localeCompare(b.ref, undefined, { numeric: true, sensitivity: "base" }) || a.jobNo - b.jobNo;
    const prod = jobs.filter((j) => NEED.includes(laneOf(j)));
    const dayStr = (n: number) => new Date(Date.parse(today + "T00:00:00Z") + n * DAY_MS).toISOString().slice(0, 10);
    const overdue = prod.filter((j) => j.dueDate && daysBetween(j.dueDate, today) < 0).sort(byRef);
    const days = Array.from({ length: 8 }, (_, i) => ({ i, day: dayStr(i), list: prod.filter((j) => j.dueDate === dayStr(i)).sort(byRef) }));
    return { today, overdue, days };
  }, [jobs]);

  const parts = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return { wd: dt.toLocaleDateString("en-MY", { weekday: "long" }), dm: dt.toLocaleDateString("en-MY", { day: "2-digit", month: "short" }) };
  };
  const Row = ({ j }: { j: ProductionJob }) => {
    const late = j.dueDate ? -daysBetween(j.dueDate, g.today) : 0;
    return (
      <a className="prod-sched-row" href="/admin/production?view=flow" title="Open the production board">
        <strong className="prod-sched-ref">{j.jobRef}</strong>
        <span className="prod-sched-prod">{j.productName}</span>
        <span className="prod-sched-cust">{j.customerName ?? "—"}</span>
        <span className="prod-sched-stage">{STAGE_LABEL[laneOf(j)] ?? laneOf(j)}</span>
        {late > 0 && <span className="prod-sched-late">{late}d late</span>}
      </a>
    );
  };

  if (loading) return <div className="prod-wrap"><div className="adm-card-sub">Loading the schedule…</div></div>;
  if (error) return <div className="prod-wrap"><div className="quote-empty">{error}</div></div>;

  return (
    <div className="prod-wrap prod-sched-page">
      <div className="prod-head">
        <div>
          <h1>Production Schedule</h1>
          <p className="adm-card-sub">
            What still needs finishing — an overdue backlog on top, then today and each of the next 7 days. In-production jobs only; earliest job number first. Malaysia time.
          </p>
        </div>
        <div className="prod-head-right">
          {updatedAt && <span className="prod-sched-updated">Updated {updatedAt.toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" })}</span>}
          <button type="button" className="prod-sched-btn" onClick={load}>↻ Refresh</button>
        </div>
      </div>

      {g.overdue.length > 0 && (
        <section className="prod-sched-group is-overdue">
          <div className="prod-sched-ghead">
            <span className="prod-sched-glabel">⚠ Overdue backlog</span>
            <span className="prod-sched-gdate">past due, still unfinished</span>
            <span className="prod-sched-gcount">{g.overdue.length}</span>
          </div>
          <div className="prod-sched-list">{g.overdue.map((j) => <Row key={j.id} j={j} />)}</div>
        </section>
      )}

      {g.days.map((d) => {
        const p = parts(d.day);
        return (
          <section key={d.day} className={`prod-sched-group${d.i === 0 ? " is-today" : ""}`}>
            <div className="prod-sched-ghead">
              <span className="prod-sched-glabel">{d.i === 0 ? "Today" : d.i === 1 ? "Tomorrow" : p.wd}</span>
              <span className="prod-sched-gdate">{p.dm}{d.i <= 1 ? ` · ${p.wd}` : ""}</span>
              <span className="prod-sched-gcount">{d.list.length}</span>
            </div>
            {d.list.length === 0 ? <div className="prod-sched-empty">No jobs due.</div> : <div className="prod-sched-list">{d.list.map((j) => <Row key={j.id} j={j} />)}</div>}
          </section>
        );
      })}
    </div>
  );
}
