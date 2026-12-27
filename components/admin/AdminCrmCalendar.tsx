"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, type CrmCalendar } from "@/lib/api";

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n: number) => String(n).padStart(2, "0");
const nowMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const shiftMonth = (ym: string, d: number) => { const [y, m] = ym.split("-").map(Number); const dt = new Date(y, m - 1 + d, 1); return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`; };
const monthLabel = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("en-MY", { month: "long", year: "numeric" }); };
const EV_COLOR = (kind: string) => (kind === "followup" ? "#f59e0b" : "#38bdf8");

export default function CalendarPanel() {
  const router = useRouter();
  const [month, setMonth] = useState(nowMonth());
  const [data, setData] = useState<CrmCalendar | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => { api.adminCrmCalendar(month).then(setData).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load.")); }, [month]);
  useEffect(() => load(), [load]);

  if (err) return <div className="crm-err">{err}</div>;
  if (!data) return <p className="crm-muted">Loading…</p>;

  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const startW = first.getDay();
  const dim = new Date(y, m, 0).getDate();
  const weeks = Math.ceil((startW + dim) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => { const n = i - startW + 1; const inM = n >= 1 && n <= dim; return { n, inM, date: inM ? `${y}-${pad(m)}-${pad(n)}` : null }; });
  const td = data.today;

  return (
    <div>
      <div className="crm-src-toolbar">
        <div className="crm-src-month">
          <button type="button" className="crm-btn ghost sm" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <b>{monthLabel(month)}</b>
          <button type="button" className="crm-btn ghost sm" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
          {month !== nowMonth() && <button type="button" className="crm-btn ghost sm" onClick={() => setMonth(nowMonth())}>This month</button>}
        </div>
      </div>

      <div className="crm-stat-row">
        <div className="crm-stat" style={{ borderLeft: data.summary.overdue ? "3px solid #ef4444" : undefined }}><b>{data.summary.overdue}</b><span>Overdue</span></div>
        <div className="crm-stat" style={{ borderLeft: data.summary.today ? "3px solid #f59e0b" : undefined }}><b>{data.summary.today}</b><span>Due Today</span></div>
        <div className="crm-stat"><b>{data.summary.upcoming7}</b><span>Next 7 Days</span></div>
      </div>

      <div className="crm-grid" style={{ gridTemplateColumns: "1fr 300px" }}>
        <div className="crm-calm">
          {DOW.map((d) => <div key={d} className="crm-calm-dow">{d}</div>)}
          {cells.map((c, i) => (
            <div key={i} className={`crm-calm-cell${c.inM ? "" : " crm-calm-out"}${c.date === td ? " crm-calm-today" : ""}`}>
              {c.inM && <span className="crm-calm-day">{c.n}</span>}
              {(c.date ? data.events[c.date] || [] : []).map((e) => {
                const overdue = c.date! < td && !e.done;
                return (
                  <button key={`${e.kind}-${e.id}`} type="button" className="crm-calm-chip" style={{ background: `${overdue ? "#ef4444" : EV_COLOR(e.kind)}22`, color: overdue ? "#fda4af" : EV_COLOR(e.kind), textDecoration: e.done ? "line-through" : "none" }} onClick={() => e.kind === "followup" ? router.push("/admin/crm?view=leads") : router.push("/admin/crm?view=tasks")}>
                    {e.kind === "followup" ? "☎ " : "✓ "}{e.title}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="crm-ov-card">
          <div className="crm-ov-card-h"><span>Needs Attention</span></div>
          {data.upcoming.length === 0 ? <span className="crm-muted sm">Nothing due soon. 🎉</span> : (
            <div className="crm-devices">
              {data.upcoming.map((e) => {
                const overdue = e.date < td;
                return (
                  <button key={`${e.kind}-${e.id}`} type="button" className="crm-device" style={{ cursor: "pointer", textAlign: "left", width: "100%" }} onClick={() => e.kind === "followup" ? router.push("/admin/crm?view=leads") : router.push("/admin/crm?view=tasks")}>
                    <span><span className="crm-dot" style={{ background: EV_COLOR(e.kind) }} /> {e.title}<span className="crm-muted sm"> · {e.owner || "—"}</span></span>
                    <span className={overdue ? "crm-unverified" : "crm-muted sm"}>{e.date}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
