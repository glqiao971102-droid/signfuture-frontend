"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type CrmAuditList } from "@/lib/api";

const TYPE_META: Record<string, { icon: string; color: string; label: string }> = {
  lead: { icon: "◈", color: "#38bdf8", label: "Lead" },
  number: { icon: "☎", color: "#25d366", label: "Number" },
  risk: { icon: "⚖", color: "#ef4444", label: "Risk" },
  offboarding: { icon: "⎋", color: "#a855f7", label: "Offboarding" },
  deletion: { icon: "🚫", color: "#f97316", label: "Deletion" },
};
const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const fmtDT = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export default function AuditPanel() {
  const [data, setData] = useState<CrmAuditList | null>(null);
  const [type, setType] = useState("");
  const [search, setSearch] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api.adminCrmAudit({ type: type || undefined, search: search || undefined }).then(setData).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [type, search]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  if (err) return <div className="crm-err">{err}</div>;
  if (!data) return <p className="crm-muted">Loading…</p>;

  return (
    <div>
      <div className="crm-filters">
        <input className="crm-search" placeholder="Search actor, entity, action…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="crm-select" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All Activity</option>
          {data.types.map((t) => <option key={t} value={t}>{TYPE_META[t]?.label ?? titleCase(t)}</option>)}
        </select>
        <span style={{ flex: 1 }} />
        <span className="crm-muted sm">{data.data.length} entries</span>
      </div>

      {data.data.length === 0 ? <p className="crm-muted sm">No activity.</p> : (
        <div className="crm-audit">
          {data.data.map((r) => {
            const m = TYPE_META[r.type] ?? { icon: "•", color: "#94a3b8", label: r.type };
            return (
              <div key={r.id} className="crm-audit-row">
                <span className="crm-audit-ico" style={{ background: `${m.color}22`, color: m.color }}>{m.icon}</span>
                <div className="crm-audit-main">
                  <div className="crm-audit-top"><b>{r.action}</b><span className="crm-muted sm">{fmtDT(r.at)}</span></div>
                  <div className="crm-audit-sub">
                    <span className="crm-mono sm">{r.entity}</span>{r.entitySub ? <span className="crm-muted sm"> · {r.entitySub}</span> : null}
                    <span className="crm-audit-actor"><span className="crm-avatar" style={{ width: 18, height: 18, fontSize: 8 }}>{initials(r.actor)}</span>{r.actor}</span>
                  </div>
                  {r.detail && <div className="crm-audit-detail">{r.detail}</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
