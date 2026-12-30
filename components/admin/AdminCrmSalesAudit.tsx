"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { api, ApiError, type CrmSalesAudit } from "@/lib/api";

const PERIODS = [
  { d: 7, l: "Last 7 days" },
  { d: 30, l: "Last 30 days" },
  { d: 90, l: "Last 90 days" },
];

const STATUS_LABEL: Record<string, string> = {
  new: "New", contacted: "Contacted", quoted: "Quoted", negotiating: "Negotiating",
  won: "Won", lost: "Lost", on_hold: "On Hold",
};
const SOURCE_LABEL: Record<string, string> = {
  whatsapp: "WhatsApp", facebook: "Facebook", google: "Google", xiaohongshu: "小红书", referral: "Referral",
  walk_in: "Walk-in", web: "Website", phone: "Phone", other: "Other", unknown: "Unknown",
};

const fmtMin = (m: number | null) =>
  m == null ? "—" : m < 1 ? "<1 min" : m < 60 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`;
const fmtPct = (p: number | null) => (p == null ? "—" : `${p}%`);
const fmtWait = (h: number | null) => {
  if (h == null) return "—";
  if (h < 1) return "just now";
  if (h < 24) return `${Math.round(h)} h`;
  return `${Math.floor(h / 24)} d`;
};
const waitClass = (h: number | null) =>
  h == null ? "crm-badge-muted" : h >= 24 ? "crm-badge-red" : h >= 4 ? "crm-badge-amber" : "crm-badge-blue";

export default function SalesAuditPanel() {
  const router = useRouter();
  // Only make waiting rows clickable-to-Inbox when this viewer can open the Inbox (matches AdminCrm's
  // allow.inbox) — else a partial-grant admin would click into a dead fallback.
  const { user } = useAuth();
  const canInbox = Boolean(user?.isSuperAdmin) || Boolean(((user?.adminPermissions ?? {}) as Record<string, string>)["crm-inbox"]);
  const [days, setDays] = useState(30);
  const [data, setData] = useState<CrmSalesAudit | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    api.adminCrmSalesAudit({ days })
      .then((d) => { setData(d); setErr(null); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."))
      .finally(() => setLoading(false));
  }, [days]);
  useEffect(() => load(), [load]);

  if (err) return <div className="crm-err">{err}</div>;
  if (!data) return <p className="crm-muted">Loading…</p>;

  const k = data.kpis;
  const srcMax = Math.max(1, ...data.bySource.map((s) => s.count));
  const stMax = Math.max(1, ...data.byStatus.map((s) => s.count));

  return (
    <div className="crm-sa">
      <div className="crm-note">
        <span>🔒</span>
        <div>
          <b>Read-only audit panel</b> · All figures come from stored chat history (inbound / outbound messages + timestamps). <b>Nothing is ever sent, so there are no Meta fees.</b>
          Response time is estimated from when each message was stored; phone replies are counted via coexistence sync. "Pending reply" is a live snapshot.
        </div>
      </div>

      <div className="crm-filters">
        <div className="crm-modeswitch">
          {PERIODS.map((p) => (
            <button key={p.d} type="button" className={`crm-modeswitch-btn${days === p.d ? " is-active" : ""}`} onClick={() => setDays(p.d)}>{p.l}</button>
          ))}
        </div>
        <span className="crm-muted sm">{data.period.label}</span>
        <button type="button" className="crm-btn ghost sm" onClick={load} disabled={loading} style={{ marginLeft: "auto" }}>{loading ? "…" : "↻ Refresh"}</button>
      </div>

      <div className="crm-ov-kpis">
        <Kpi label="Conversations" value={k.conversations.toLocaleString()} sub={`${k.inbound.toLocaleString()} in · ${k.outbound.toLocaleString()} replied`} />
        <Kpi label="Pending reply" value={k.waiting} sub="Customer sent, not yet replied" danger={k.waiting > 0} />
        <Kpi label="Avg first response" value={fmtMin(k.avgFirstResponseMin)} sub="Customer → first reply" />
        <Kpi label="Response rate" value={fmtPct(k.responseRatePct)} sub="Share of conversations replied to" />
        <Kpi label="New leads" value={k.newLeads.toLocaleString()} sub="New this period" />
        <Kpi label="Won" value={k.wonLeads.toLocaleString()} sub={`Active leads ${k.activeLeads.toLocaleString()}`} />
      </div>

      <div className="crm-ov-grid">
        {/* Per-salesperson table */}
        <div className="crm-ov-card">
          <div className="crm-ov-card-h"><span>Salesperson performance</span><span className="crm-muted sm">{data.salespeople.length}</span></div>
          {data.salespeople.length === 0 ? (
            <div className="crm-draw-empty">No conversations in this period.</div>
          ) : (
            <div className="crm-table-wrap">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Salesperson</th><th className="crm-right">Convos</th><th className="crm-right">Replies</th>
                    <th className="crm-right">Pending</th><th className="crm-right">First response</th>
                    <th className="crm-right">Response rate</th><th className="crm-right">Leads/Won</th>
                  </tr>
                </thead>
                <tbody>
                  {data.salespeople.map((s) => (
                    <tr key={`${s.id ?? "x"}-${s.name}`}>
                      <td>{s.name === "Unassigned" ? <span className="crm-muted">Unassigned</span> : s.name}</td>
                      <td className="crm-right crm-mono">{s.conversations.toLocaleString()}</td>
                      <td className="crm-right crm-mono">{s.replies.toLocaleString()}</td>
                      <td className="crm-right">{s.waiting > 0 ? <span className="crm-badge crm-badge-amber">{s.waiting}</span> : <span className="crm-muted">0</span>}</td>
                      <td className="crm-right crm-mono">{fmtMin(s.avgFirstResponseMin)}</td>
                      <td className="crm-right crm-mono">{fmtPct(s.responseRatePct)}</td>
                      <td className="crm-right crm-mono">{s.leadsOwned.toLocaleString()} / {s.leadsWon.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right column: waiting list + breakdowns */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>⚠ Pending reply (oldest first)</span><span className="crm-muted sm">{data.waitingList.length}</span></div>
            {data.waitingList.length === 0 ? (
              <div className="crm-draw-empty" style={{ padding: "24px 10px" }}>No conversations waiting 👍</div>
            ) : (
              <div className="crm-sa-waitlist">
                {data.waitingList.slice(0, 12).map((w) => {
                  const open = () => router.push(`/admin/crm?view=inbox&conversation=${w.conversationId}`);
                  const nav = canInbox
                    ? { role: "button" as const, tabIndex: 0, title: "Open this conversation in the Inbox", style: { cursor: "pointer" }, onClick: open, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } }
                    : {};
                  return (
                    <div key={w.conversationId} className="crm-sa-waititem" {...nav}>
                      <div className="crm-sa-waitmain">
                        <b>{w.customerName}</b>
                        <span className="crm-muted sm">{w.salesperson === "Unassigned" ? "Unassigned" : w.salesperson}{w.preview ? ` · ${w.preview.slice(0, 40)}` : ""}</span>
                      </div>
                      <span className={`crm-badge ${waitClass(w.waitingHours)}`}>{fmtWait(w.waitingHours)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Lead source (this period)</span></div>
            <Bars rows={data.bySource.map((s) => ({ label: SOURCE_LABEL[s.source] || s.source, count: s.count }))} max={srcMax} empty="No new leads this period." />
          </div>

          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Lead status (current)</span></div>
            <Bars rows={data.byStatus.map((s) => ({ label: STATUS_LABEL[s.status] || s.status, count: s.count }))} max={stMax} empty="No active leads." />
          </div>
        </div>
      </div>

      <style>{SA_CSS}</style>
    </div>
  );
}

function Kpi({ label, value, sub, danger }: { label: string; value: number | string; sub?: string; danger?: boolean }) {
  return (
    <div className="crm-ov-kpi" style={{ cursor: "default" }}>
      <span className="crm-ov-kpi-label">{label}</span>
      <span className="crm-ov-kpi-value" style={danger ? { color: "#fda4af" } : undefined}>{value}</span>
      {sub && <span className="crm-ov-kpi-sub">{sub}</span>}
    </div>
  );
}

function Bars({ rows, max, empty }: { rows: { label: string; count: number }[]; max: number; empty: string }) {
  if (rows.length === 0) return <div className="crm-draw-empty" style={{ padding: "18px 10px" }}>{empty}</div>;
  return (
    <div className="crm-funnel">
      {rows.map((r) => (
        <div key={r.label} className="crm-sa-bar">
          <span className="crm-sa-bar-label">{r.label}</span>
          <span className="crm-funnel-track"><span className="crm-funnel-bar" style={{ width: `${Math.round((r.count / max) * 100)}%`, background: "var(--cyan)" }} /></span>
          <span className="crm-funnel-count">{r.count}</span>
        </div>
      ))}
    </div>
  );
}

const SA_CSS = `
.crm-sa-waitlist{display:flex;flex-direction:column;gap:7px;}
.crm-sa-waititem{display:flex;align-items:center;gap:10px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:8px 11px;}
.crm-sa-waitmain{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;}
.crm-sa-waitmain b{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-sa-waitmain span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-sa-bar{display:grid;grid-template-columns:96px 1fr 34px;gap:8px;align-items:center;font-size:12.5px;}
.crm-sa-bar-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
`;
