"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, type CrmCustomerList, type CrmCustomerDetail } from "@/lib/api";

const STATUS_BADGE: Record<string, string> = { new: "cyan", contacted: "blue", quoted: "amber", negotiating: "violet", won: "green", lost: "red", on_hold: "muted" };
const SRC_COLOR: Record<string, string> = { facebook: "#1877f2", google: "#ea4335", xiaohongshu: "#ec4899", whatsapp: "#25d366", referral: "#a855f7", walk_in: "#f59e0b", web: "#38bdf8", unknown: "#64748b" };
const rm = (v: number | null | undefined) => `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const srcLabel = (s: string) => (s === "xiaohongshu" ? "小红书" : titleCase(s));
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }) : "—");
const fmtDT = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const digits = (p: string | null) => (p || "").replace(/[^\d]/g, "");

export default function CustomersPanel() {
  const router = useRouter();
  const [list, setList] = useState<CrmCustomerList | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CrmCustomerDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api.adminCrmCustomers(search || undefined).then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [search]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  const open = (name: string) => { setSelected(name); setDetail(null); api.adminCrmCustomer(name).then(setDetail).catch(() => {}); };

  if (err) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  return (
    <div>
      <div className="crm-stat-row">
        <div className="crm-stat"><b>{list.summary.customers}</b><span>Customers</span></div>
        <div className="crm-stat"><b>{rm(list.summary.totalRevenue)}</b><span>Total Revenue (OMS + Orders)</span></div>
      </div>

      <div className="crm-filters">
        <input className="crm-search" placeholder="Search customer or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="crm-grid">
        <div className="crm-table-wrap">
          <table className="crm-table">
            <thead><tr><th>Customer</th><th>Leads</th><th>Chats</th><th>OMS</th><th>Revenue</th><th>Sources</th><th>Last Activity</th></tr></thead>
            <tbody>
              {list.data.length === 0 ? (
                <tr><td colSpan={7} className="crm-muted" style={{ padding: 16 }}>No customers.</td></tr>
              ) : list.data.map((c) => (
                <tr key={c.name} className={`crm-row${selected === c.name ? " is-active" : ""}`} onClick={() => open(c.name)}>
                  <td><span className="crm-pill"><span className="crm-avatar" style={{ width: 26, height: 26, fontSize: 10 }}>{initials(c.name)}</span>{c.name}</span>{c.phone && <div className="crm-muted sm" style={{ marginLeft: 34 }}>{c.phone}</div>}</td>
                  <td className="crm-mono">{c.leadCount}{c.openLeads > 0 && <span className="crm-muted sm"> ({c.openLeads} open)</span>}</td>
                  <td className="crm-mono">{c.conversations}{c.unread > 0 && <span className="crm-unread" style={{ marginLeft: 4 }}>{c.unread}</span>}</td>
                  <td className="crm-mono">{c.omsJobs}</td>
                  <td className="crm-mono">{rm(c.revenue)}</td>
                  <td>{c.sources.map((s) => <span key={s} className="crm-dot" style={{ background: SRC_COLOR[s] ?? "#94a3b8", marginRight: 3 }} title={srcLabel(s)} />)}</td>
                  <td className="crm-muted sm">{fmtDate(c.lastActivityAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="crm-draw">
          {selected == null ? (
            <div className="crm-draw-empty">Select a customer to see their full record — leads, chats, jobs and orders.</div>
          ) : !detail ? (
            <p className="crm-muted">Loading…</p>
          ) : (
            <CustomerDetail detail={detail} onGoLeads={() => router.push("/admin/crm?view=leads")} onGoInbox={() => router.push("/admin/crm?view=inbox")} />
          )}
        </div>
      </div>
    </div>
  );
}

function CustomerDetail({ detail, onGoLeads, onGoInbox }: { detail: CrmCustomerDetail; onGoLeads: () => void; onGoInbox: () => void }) {
  const c = detail.customer;
  const t = detail.totals;
  return (
    <>
      <div className="crm-draw-head">
        <div className="crm-pill"><span className="crm-avatar">{initials(c.name)}</span><div><h3 style={{ margin: 0 }}>{c.name}</h3><span className="crm-muted sm">{c.phone || "No phone"}{c.company ? ` · ${c.company}` : ""}</span></div></div>
      </div>

      <div className="crm-metrics" style={{ marginBottom: 12 }}>
        <div className="crm-metric"><b>{t.leads}</b><span>Leads ({t.openLeads} open)</span></div>
        <div className="crm-metric"><b>{t.conversations}</b><span>Conversations</span></div>
        <div className="crm-metric"><b>{rm(t.omsSales)}</b><span>OMS Sales</span></div>
        <div className="crm-metric"><b>{rm(t.wonAmount)}</b><span>Won (CRM)</span></div>
      </div>

      <div className="crm-draw-actions">
        {c.phone && <a className="crm-btn ghost sm" href={`https://wa.me/${digits(c.phone)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        {c.phone && <a className="crm-btn ghost sm" href={`tel:${c.phone}`}>📞 Call</a>}
        <button type="button" className="crm-btn ghost sm" onClick={onGoInbox}>Inbox →</button>
      </div>

      {detail.leads.length > 0 && (
        <>
          <div className="crm-sec-title">Leads ({detail.leads.length})</div>
          <div className="crm-devices">
            {detail.leads.map((l) => (
              <div key={l.id} className="crm-device">
                <span className="crm-mono sm">{l.leadNo}<span className="crm-muted"> · {l.source ? srcLabel(l.source) : "Unknown"}</span></span>
                <span className={`crm-badge crm-badge-${STATUS_BADGE[l.status] ?? "muted"}`}>{titleCase(l.status)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {detail.omsJobs.length > 0 && (
        <>
          <div className="crm-sec-title">OMS Jobs ({detail.omsJobs.length})</div>
          <div className="crm-devices">
            {detail.omsJobs.map((j, i) => (
              <div key={i} className="crm-device"><span className="crm-mono sm">{j.omsNo}<span className="crm-muted"> · {titleCase(j.status)}</span></span><span className="crm-mono">{rm(j.sales)}</span></div>
            ))}
          </div>
        </>
      )}

      {detail.orders.length > 0 && (
        <>
          <div className="crm-sec-title">Orders ({detail.orders.length})</div>
          <div className="crm-devices">
            {detail.orders.map((o, i) => (
              <div key={i} className="crm-device"><span className="crm-mono sm">{o.ref}<span className="crm-muted"> · {titleCase(o.status)}</span></span><span className="crm-mono">{rm(o.total)}</span></div>
            ))}
          </div>
        </>
      )}

      <div className="crm-sec-title">Activity Timeline</div>
      {detail.timeline.length === 0 ? <span className="crm-muted sm">No activity.</span> : (
        <div className="crm-timeline">
          {detail.timeline.map((e, i) => (
            <div key={i} className="crm-tl">
              <span className="crm-tl-dot" style={{ background: e.type === "oms" ? "#22c55e" : e.type === "order" ? "#38bdf8" : "#a855f7" }} />
              <div className="crm-tl-body"><b>{e.label}</b><div className="crm-tl-meta">{fmtDT(e.at)}</div></div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
