"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, type CrmOverview, type CrmOverviewDeals } from "@/lib/api";

const PIPELINE = [
  { key: "new", label: "New", color: "#38bdf8" },
  { key: "contacted", label: "Contacted", color: "#3b82f6" },
  { key: "quoted", label: "Quoted", color: "#f59e0b" },
  { key: "negotiating", label: "Negotiating", color: "#a855f7" },
  { key: "won", label: "Won", color: "#22c55e" },
  { key: "lost", label: "Lost", color: "#ef4444" },
  { key: "on_hold", label: "On Hold", color: "#94a3b8" },
];
const SEV_COLOR: Record<string, string> = { critical: "#ef4444", high: "#f59e0b", medium: "#3b82f6", low: "#94a3b8" };
const SEV_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const rm = (v: number | null | undefined) => `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function OverviewPanel() {
  const router = useRouter();
  const [data, setData] = useState<CrmOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { api.adminCrmOverview().then(setData).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load.")); }, []);

  if (err) return <div className="crm-err">{err}</div>;
  if (!data) return <p className="crm-muted">Loading…</p>;

  const go = (v: string) => router.push(`/admin/crm?view=${v}`);
  const goLeadsStatus = (s: string) => router.push(`/admin/crm?view=leads&status=${s}`);
  const maxCount = data.pipeline ? Math.max(1, ...PIPELINE.map((p) => data.pipeline!.byStatus[p.key]?.count ?? 0)) : 1;

  return (
    <div>
      {/* KPI tiles */}
      <div className="crm-ov-kpis">
        {data.pipeline && <Kpi label="Open leads (est. value)" value={rm(data.pipeline.openValue)} sub={`${data.pipeline.openLeads ?? 0} open of ${data.pipeline.totalLeads} leads · all estimates`} onClick={() => go("leads")} />}
        {data.pipeline && <Kpi label="Won Value" value={rm(data.pipeline.wonValue)} sub={`${data.pipeline.byStatus.won?.count ?? 0} won`} accent="#22c55e" onClick={() => goLeadsStatus("won")} />}
        {data.inbox && <Kpi label="Unread Chats" value={String(data.inbox.unread)} sub={`${data.inbox.open} open`} accent="#38bdf8" onClick={() => go("inbox")} />}
        {data.inbox && <Kpi label="Overdue Tasks" value={String(data.inbox.overdueTasks)} sub={`${data.inbox.openTasks} open`} accent={data.inbox.overdueTasks ? "#ef4444" : undefined} onClick={() => go("tasks")} />}
        {data.risk && <Kpi label="Pending Risk" value={String(data.risk.pending)} sub={`${data.risk.total} total`} accent={data.risk.pending ? "#f59e0b" : undefined} onClick={() => go("risk")} />}
        {/* Numbers & Offboarding tabs are hidden (①) — keep the at-a-glance figure but no dead navigation. */}
        {data.numbers && <Kpi label="WhatsApp Lines" value={`${data.numbers.connected}/${data.numbers.total}`} sub="connected" />}
        {data.devices && <Kpi label="Offboardings" value={String(data.devices.offboardingsInProgress)} sub="in progress" />}
      </div>

      {/* #4 This month's deals — actual (order / OMS) revenue + real conversion */}
      {data.deals && <DealsCard deals={data.deals} onOpenLeads={() => go("leads")} />}

      <div className="crm-ov-grid">
        {/* Sales pipeline */}
        {data.pipeline && (
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Sales Pipeline</span><button type="button" className="crm-btn ghost sm" onClick={() => go("leads")}>Open Leads →</button></div>
            <div className="crm-funnel">
              {PIPELINE.map((p) => {
                const row = data.pipeline!.byStatus[p.key] ?? { count: 0, value: 0 };
                return (
                  <div key={p.key} className="crm-funnel-row" style={{ cursor: "pointer" }} onClick={() => goLeadsStatus(p.key)}>
                    <span className="crm-funnel-label"><span className="crm-dot" style={{ background: p.color }} /> {p.label}</span>
                    <div className="crm-funnel-track"><div className="crm-funnel-bar" style={{ width: `${(row.count / maxCount) * 100}%`, background: p.color }} /></div>
                    <span className="crm-funnel-count">{row.count}</span>
                    <span className="crm-funnel-value">{rm(row.value)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ERP integration */}
        {data.integration && (
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>ERP Integration</span></div>
            <p className="crm-muted sm" style={{ margin: "0 0 10px" }}>Leads linked to OMS jobs — revenue flows into Financial.</p>
            <div className="crm-metrics">
              <div className="crm-metric"><b>{data.integration.linkedOmsJobs}</b><span>Linked OMS Jobs</span></div>
              <div className="crm-metric"><b>{rm(data.integration.linkedRevenue)}</b><span>Linked Revenue</span></div>
              <div className="crm-metric"><b>{rm(data.integration.monthRevenue)}</b><span>This Month</span></div>
              {data.numbers && <div className="crm-metric"><b>{data.numbers.unanswered}</b><span>Unanswered</span></div>}
            </div>
            <div className="crm-ov-links">
              <button type="button" className="crm-btn ghost sm" onClick={() => router.push("/admin/oms")}>OMS →</button>
              <button type="button" className="crm-btn ghost sm" onClick={() => router.push("/admin/financial")}>Financial →</button>
            </div>
          </div>
        )}

        {/* Risk (management-only) */}
        {data.risk && (
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Risk Monitor</span><button type="button" className="crm-btn ghost sm" onClick={() => go("risk")}>Review →</button></div>
            <div className="crm-ov-sevrow">
              {Object.entries(data.risk.bySeverity).sort((a, b) => (SEV_ORDER[a[0]] ?? 9) - (SEV_ORDER[b[0]] ?? 9)).map(([sv, n]) => (
                <span key={sv} className="crm-ov-sev"><span className="crm-dot" style={{ background: SEV_COLOR[sv] ?? "#94a3b8" }} /> {titleCase(sv)} <b>{n}</b></span>
              ))}
            </div>
            {data.risk.recent.length === 0 ? <span className="crm-muted sm">No alerts.</span> : (
              <div className="crm-devices" style={{ marginTop: 8 }}>
                {data.risk.recent.map((a) => (
                  <button key={a.id} type="button" className="crm-device" style={{ cursor: "pointer", textAlign: "left", width: "100%" }} onClick={() => router.push(`/admin/crm?view=risk&category=${a.category}`)}>
                    <span><b style={{ color: SEV_COLOR[a.severity] }}>●</b> {titleCase(a.category)}<span className="crm-muted sm"> · {a.customerName || "—"}{a.employee ? ` · ${a.employee}` : ""}</span></span>
                    <span className="crm-muted sm">{titleCase(a.reviewStatus)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Inbox + tasks */}
        {data.inbox && (
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Inbox &amp; Follow-ups</span><button type="button" className="crm-btn ghost sm" onClick={() => go("inbox")}>Open →</button></div>
            <div className="crm-metrics">
              <div className="crm-metric"><b>{data.inbox.unread}</b><span>Unread</span></div>
              <div className="crm-metric"><b>{data.inbox.open}</b><span>Open Chats</span></div>
              <div className="crm-metric"><b>{data.inbox.overdueTasks}</b><span>Overdue</span></div>
              <div className="crm-metric"><b>{data.inbox.dueToday}</b><span>Due Today</span></div>
            </div>
          </div>
        )}

        {/* Devices */}
        {data.devices && (
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Company Devices</span><button type="button" className="crm-btn ghost sm" onClick={() => go("devices")}>Open →</button></div>
            <div className="crm-metrics">
              <div className="crm-metric"><b>{data.devices.total}</b><span>Devices</span></div>
              <div className="crm-metric"><b>{data.devices.inUse}</b><span>In Use</span></div>
              <div className="crm-metric"><b>{data.devices.revoked}</b><span>Access Revoked</span></div>
              <div className="crm-metric"><b>{data.devices.offboardingsInProgress}</b><span>Offboarding</span></div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** "2026-12" → "December 2026" (falls back to the raw value). */
function monthLabel(ym: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(ym || "");
  if (!m) return ym || "";
  return new Date(Number(m[1]), Number(m[2]) - 1, 1).toLocaleDateString("en-MY", { month: "long", year: "numeric" });
}

/**
 * #4 Deal-closure loop: this Malaysia month's ACTUAL revenue (confirmed storefront orders linked
 * to leads + OMS jobs), orders still awaiting confirmation, and real lead → customer conversion.
 */
function DealsCard({ deals, onOpenLeads }: { deals: CrmOverviewDeals; onOpenLeads: () => void }) {
  const owners = (deals.byOwner ?? []).slice(0, 5);
  const maxRevenue = Math.max(0, ...owners.map((o) => Number(o.revenue) || 0));
  const maxOrders = Math.max(0, ...owners.map((o) => Number(o.orders) || 0));
  // Bars scale by revenue; when nobody has confirmed revenue yet, by order count instead.
  const barPct = (o: CrmOverviewDeals["byOwner"][number]) =>
    maxRevenue > 0 ? ((Number(o.revenue) || 0) / maxRevenue) * 100 : maxOrders > 0 ? ((Number(o.orders) || 0) / maxOrders) * 100 : 0;
  const pct = deals.conversionPct;

  return (
    <div className="crm-ov-card crm-ovd">
      <div className="crm-ov-card-h">
        <span>This month&apos;s deals <span className="crm-muted sm crm-ovd-month">· {monthLabel(deals.month)}</span></span>
        <button type="button" className="crm-btn ghost sm" onClick={onOpenLeads}>Open Leads →</button>
      </div>
      <div className="crm-ovd-body">
        <div className="crm-metrics crm-ovd-metrics">
          <div className="crm-metric" title="Confirmed storefront orders linked to leads + OMS job revenue, this month">
            <b className="crm-ovd-green">{rm(deals.revenue)}</b>
            <span>Actual revenue</span>
            <div className="crm-ovd-sub">orders + OMS</div>
          </div>
          <div className="crm-metric" title="Linked orders not yet confirmed by sales — not counted as revenue yet">
            <b className={deals.pending > 0 ? "crm-ovd-amber" : undefined}>{rm(deals.pending)}</b>
            <span>Awaiting confirmation</span>
            <div className="crm-ovd-sub">not counted yet</div>
          </div>
          <div className="crm-metric" title="Storefront orders linked to a lead this month (cancelled / refunded excluded)">
            <b>{deals.orders}</b>
            <span>Linked orders</span>
            <div className="crm-ovd-sub">this month</div>
          </div>
          <div className="crm-metric" title="Leads created this month that are won or already have a confirmed linked order">
            <b>{typeof pct === "number" ? `${pct}%` : "—"}</b>
            <span>Conversion</span>
            <div className="crm-ovd-sub">
              {deals.newLeads > 0 ? `${deals.convertedLeads} / ${deals.newLeads} new leads` : "no new leads yet"}
            </div>
          </div>
        </div>

        <div className="crm-ovd-owners">
          <div className="crm-ovd-h">Top salespeople by actual revenue</div>
          {owners.length === 0 ? (
            <span className="crm-muted sm">No linked orders or OMS revenue this month yet.</span>
          ) : (
            owners.map((o, i) => (
              <div key={`${o.ownerName}-${i}`} className="crm-ovd-owner">
                <span className="crm-ovd-name" title={o.ownerName}>{o.ownerName}</span>
                <div className="crm-funnel-track"><div className="crm-funnel-bar" style={{ width: `${barPct(o)}%`, background: "#22c55e" }} /></div>
                <span className="crm-ovd-val">
                  {rm(o.revenue)}<span className="crm-muted"> · {o.orders} {o.orders === 1 ? "order" : "orders"}</span>
                </span>
              </div>
            ))
          )}
        </div>
      </div>
      {deals.declared > 0 && (
        <p className="crm-muted sm crm-ovd-foot">Declared won amounts without an order: {rm(deals.declared)} (not included in actual revenue).</p>
      )}
      <style>{OVD_CSS}</style>
    </div>
  );
}

const OVD_CSS = `
.crm-ov-card.crm-ovd{margin-bottom:14px;}
.crm-ovd-month{font-weight:600;}
.crm-ovd-body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start;}
@media(max-width:900px){.crm-ovd-body{grid-template-columns:minmax(0,1fr);}}
.crm-metrics.crm-ovd-metrics{grid-template-columns:minmax(0,1fr) minmax(0,1fr);}
@media(max-width:560px){.crm-metrics.crm-ovd-metrics{grid-template-columns:minmax(0,1fr);}}
.crm-metrics.crm-ovd-metrics{margin-bottom:0;}
.crm-ovd-sub{font-size:11px;color:var(--muted);margin-top:2px;}
.crm-ovd-green{color:#6ee7b7;}
.crm-ovd-amber{color:#fcd34d;}
.crm-ovd-owners{display:flex;flex-direction:column;gap:8px;min-width:0;}
.crm-ovd-h{font-size:10.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;}
.crm-ovd-owner{display:grid;grid-template-columns:minmax(0,110px) minmax(40px,1fr) auto;gap:8px;align-items:center;font-size:12.5px;}
.crm-ovd-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.crm-ovd-val{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:700;}
.crm-ovd-val .crm-muted{font-weight:500;}
/* after the base .crm-ovd-val rule (same specificity → the later rule wins) */
@media(max-width:560px){.crm-ovd-val{white-space:normal;overflow-wrap:anywhere;}}
.crm-ovd-foot{margin:12px 0 0;}
@media(max-width:420px){.crm-ovd-owner{grid-template-columns:minmax(0,1fr) auto;}.crm-ovd-owner .crm-funnel-track{display:none;}}
`;

function Kpi({ label, value, sub, accent, onClick }: { label: string; value: string; sub?: string; accent?: string; onClick?: () => void }) {
  const accentStyle = accent ? { borderLeft: `3px solid ${accent}` } : undefined;
  const inner = (
    <>
      <span className="crm-ov-kpi-label">{label}</span>
      <b className="crm-ov-kpi-value">{value}</b>
      {sub && <span className="crm-ov-kpi-sub">{sub}</span>}
    </>
  );
  // Informational tile (no destination) → a non-interactive div with a default cursor, not a dead button.
  if (!onClick) return <div className="crm-ov-kpi" style={{ ...accentStyle, cursor: "default" }}>{inner}</div>;
  return <button type="button" className="crm-ov-kpi" onClick={onClick} style={accentStyle}>{inner}</button>;
}
