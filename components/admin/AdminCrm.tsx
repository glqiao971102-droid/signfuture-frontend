"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { api, type CrmSearchResult } from "@/lib/api";
import NumbersPanel from "./AdminCrmNumbers";
import LeadsPanel from "./AdminCrmLeads";
import InboxPanel from "./AdminCrmInbox";
import TasksPanel from "./AdminCrmTasks";
import RiskPanel from "./AdminCrmRisk";
import DevicesPanel from "./AdminCrmDevices";
import OffboardingPanel from "./AdminCrmOffboarding";
import OverviewPanel from "./AdminCrmOverview";
import SourcePanel from "./AdminCrmSource";
import CustomersPanel from "./AdminCrmCustomers";
import CalendarPanel from "./AdminCrmCalendar";
import AuditPanel from "./AdminCrmAudit";
import SalesAuditPanel from "./AdminCrmSalesAudit";
import PipelinePanel from "./AdminCrmPipeline";
import SettingsPanel from "./AdminCrmSettings";

export type CrmView = "overview" | "numbers" | "leads" | "inbox" | "tasks" | "risk" | "devices" | "offboarding" | "source" | "customers" | "calendar" | "audit" | "saudit" | "pipeline" | "settings";

const HEADERS: Record<CrmView, { title: string; sub: string }> = {
  overview: {
    title: "CRM — Overview",
    sub: "Your CRM at a glance — sales pipeline, inbox, follow-ups, risk and devices, tied into OMS & Financial. Each panel shows only the sections you have access to.",
  },
  numbers: {
    title: "CRM — WhatsApp Number Management",
    sub: "Company-owned WhatsApp Business numbers: assignment, connection & API status, linked devices, and per-number sales performance.",
  },
  leads: {
    title: "CRM — Leads & Ownership",
    sub: "Every lead's ownership history and controlled handover — original owner, current owner, assigned number, reasons and audit trail.",
  },
  inbox: {
    title: "CRM — Inbox",
    sub: "Every WhatsApp chat: new leads, existing contacts that are kept out of Leads, and chats where we can't tell yet (To check). Replies sent through the CRM are recorded against the signed-in employee; messages from the shared WhatsApp App or a Linked Device are marked \"Sender Not Verified\".",
  },
  tasks: {
    title: "CRM — Follow-up Tasks",
    sub: "Follow-up tasks raised from the inbox or a lead handover — with due dates, assignee and status.",
  },
  risk: {
    title: "CRM — Risk Monitor",
    sub: "Management-only. Automated analysis flags potential conversation risks (EN / 中文 / BM) for human review. Alerts are potential risks, not proof of misconduct — a manager must verify before any action.",
  },
  devices: {
    title: "CRM — Company Devices",
    sub: "Asset register of company-owned phones: assignment, model, WhatsApp account, linked devices, handover / return and access-revocation status. (Records only — no remote control or wipe.)",
  },
  offboarding: {
    title: "CRM — Employee Offboarding",
    sub: "Offboarding checklist when an employee leaves — CRM access, linked-device review, phone return, lead reassignment, customer handover, account review and final management sign-off.",
  },
  source: {
    title: "CRM — Lead Source & Marketing ROI",
    sub: "Where every lead comes from — Facebook / Google ad spend vs leads, cost per lead, ROAS, who the lead went to, follow-up health, and monthly cohort revenue (closed this month vs a later month).",
  },
  customers: {
    title: "CRM — Customers (360°)",
    sub: "One unified record per customer — their leads, conversations, OMS jobs and orders in one place, pulled live across the CRM and the ERP.",
  },
  calendar: {
    title: "CRM — Calendar & Reminders",
    sub: "Follow-ups and tasks on a month view, with overdue / due-today / upcoming reminders so nothing slips.",
  },
  audit: {
    title: "CRM — Audit Log",
    sub: "A unified, searchable trail of who did what across the CRM — lead changes, number assignments, risk reviews and offboardings.",
  },
  saudit: {
    title: "CRM — Sales Audit",
    sub: "Read-only salesperson performance analysis, built entirely from stored chat history: first-response time, pending replies, response rate, and each salesperson's conversation volume and closed deals. Nothing is ever sent — no Meta fees.",
  },
  pipeline: {
    title: "CRM — Pipeline & Forecast",
    sub: "Stage-by-stage conversion, days to close, why deals are lost, actual revenue (storefront orders + OMS jobs) per month and per salesperson, and next month's revenue forecast.",
  },
  settings: {
    title: "CRM — Settings",
    sub: "Super-admin only: owner instant alerts (email / Telegram), the Claude AI reviewer & budget, lead-source detection (Facebook / Google phrases), and lead ↔ order matching.",
  },
};

export default function AdminCrm({ view }: { view: CrmView }) {
  const { user } = useAuth();
  const router = useRouter();
  const isSuper = Boolean(user?.isSuperAdmin);
  const perms = (user?.adminPermissions ?? {}) as Record<string, string>;
  const canLeads = isSuper || Boolean(perms["crm-leads"]);
  const canInbox = isSuper || Boolean(perms["crm-inbox"]);
  const canRisk = isSuper || Boolean(perms["crm-risk"]);
  const canDevices = isSuper || Boolean(perms["crm-devices"]);
  const canSource = isSuper || Boolean(perms["crm-source"]);
  const canSaudit = isSuper || Boolean(perms["crm-saudit"]);
  const canOverview = canLeads; // overview endpoint is gated under crm-leads

  // Customers / WhatsApp Numbers / Calendar / Offboarding are hidden from the CRM nav (code, routes, tables + perms all kept, reversible), so force them off here too.
  const allow: Record<CrmView, boolean> = { overview: canOverview, numbers: false, leads: canLeads, inbox: canInbox, tasks: canInbox, risk: canRisk, devices: canDevices, offboarding: false, source: canSource, customers: false, calendar: false, audit: canLeads, saudit: canSaudit, pipeline: canSaudit, settings: isSuper };
  // First view the user can actually open (canOverview === canLeads, so "overview" covers the leads grant);
  // null = no CRM access at all → clean no-access state instead of rendering a panel that will only 403.
  const firstAllowed: CrmView | null = canOverview ? "overview" : canInbox ? "inbox" : canSource ? "source" : canRisk ? "risk" : canDevices ? "devices" : canSaudit ? "saudit" : null;
  const effective: CrmView | null = allow[view] ? view : firstAllowed;
  // Chats waiting for "new or existing?" show on the Inbox tab from every CRM page: some of them are new customers.
  const [toCheck, setToCheck] = useState(0);
  useEffect(() => { if (canInbox) api.adminCrmNotifications().then((n) => setToCheck(n.summary.toCheck ?? 0)).catch(() => {}); }, [canInbox, effective]);
  if (!effective) {
    return (
      <div className="crm-root">
        <div className="crm-head"><div><h1>CRM</h1><p className="crm-sub">You don&apos;t have access to any CRM section. Ask an administrator to grant one.</p></div></div>
        <style>{CRM_CSS}</style>
      </div>
    );
  }
  const h = HEADERS[effective];

  const tabs: { key: CrmView; label: string; show: boolean }[] = [
    { key: "overview", label: "Overview", show: canOverview },
    { key: "inbox", label: "Inbox", show: canInbox },
    { key: "leads", label: "Leads", show: canLeads },
    { key: "source", label: "Lead Source", show: canSource },
    { key: "tasks", label: "Tasks", show: canInbox },
    { key: "risk", label: "Risk Monitor", show: canRisk },
    { key: "audit", label: "Audit Log", show: canLeads },
    { key: "saudit", label: "Sales Audit", show: canSaudit },
    { key: "pipeline", label: "Pipeline & Forecast", show: canSaudit },
    { key: "devices", label: "Devices", show: canDevices },
    { key: "settings", label: "⚙ Settings", show: isSuper },
  ];

  return (
    <div className="crm-root">
      <div className="crm-head">
        <div>
          <h1>{h.title}</h1>
          <p className="crm-sub">{h.sub}</p>
        </div>
        <GlobalSearch />
      </div>

      <div className="crm-tabs">
        {tabs.filter((t) => t.show).map((t) => (
          <button
            key={t.key}
            type="button"
            className={`crm-tab${effective === t.key ? " is-active" : ""}`}
            onClick={() => router.push(`/admin/crm?view=${t.key}`)}
          >
            {t.label}
            {t.key === "inbox" && effective !== "inbox" && toCheck > 0 && <span className="crm-badge crm-badge-amber" style={{ marginLeft: 6 }} title="Chats where someone has to say: new or existing? · 待确认">{toCheck} to check</span>}
          </button>
        ))}
      </div>

      {effective === "overview" ? <OverviewPanel /> : effective === "numbers" ? <NumbersPanel /> : effective === "leads" ? <LeadsPanel /> : effective === "customers" ? <CustomersPanel /> : effective === "source" ? <SourcePanel /> : effective === "tasks" ? <TasksPanel /> : effective === "risk" ? <RiskPanel /> : effective === "devices" ? <DevicesPanel /> : effective === "offboarding" ? <OffboardingPanel /> : effective === "calendar" ? <CalendarPanel /> : effective === "audit" ? <AuditPanel /> : effective === "saudit" ? <SalesAuditPanel /> : effective === "pipeline" ? <PipelinePanel /> : effective === "settings" ? <SettingsPanel /> : <InboxPanel />}

      <style>{CRM_CSS}</style>
    </div>
  );
}

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<CrmSearchResult | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    let live = true; // an answer that comes after more typing, or after a result was picked, is dropped
    const t = setTimeout(() => { api.adminCrmGlobalSearch(q).then((r) => { if (live) { setRes(r); setOpen(true); } }).catch(() => {}); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const go = (view: string, chat?: string | number) => { setOpen(false); setQ(""); router.push(`/admin/crm?view=${view}${chat ? `&conversation=${chat}` : ""}`); };
  return (
    <div className="crm-gsearch">
      <input className="crm-search" style={{ width: 230 }} placeholder="🔍 Search the CRM…" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => res && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)} />
      {open && res && (
        <div className="crm-gsearch-drop">
          {res.groups.length === 0 ? <div className="crm-muted sm" style={{ padding: 10 }}>No matches.</div> : res.groups.map((g) => (
            <div key={g.type}>
              <div className="crm-gsearch-grouph">{g.label}</div>
              {g.items.map((it) => (
                <button key={`${g.type}-${it.id}`} type="button" className="crm-gsearch-item" onMouseDown={() => go(g.view, g.type === "chat" ? it.id : undefined)}>
                  <b>{it.title}</b><span className="crm-muted sm">{it.sub}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const CRM_CSS = `
.crm-root{color:var(--text);}
.crm-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:12px;}
.crm-head h1{font-size:22px;font-weight:800;margin:0;}
.crm-sub{color:var(--muted);font-size:13px;margin:4px 0 0;max-width:820px;line-height:1.5;}
.crm-tabs{display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;}
.crm-tab{background:var(--panel);border:1px solid var(--line-soft);color:var(--muted);padding:8px 16px;border-radius:10px;font-weight:600;font-size:13px;cursor:pointer;}
.crm-tab.is-active{background:var(--cyan);border-color:var(--cyan);color:#06243a;}
.crm-muted{color:var(--muted);}
.crm-muted.sm,.crm-sm{font-size:12px;}
.crm-mono{font-variant-numeric:tabular-nums;font-weight:700;}
.crm-cap{text-transform:capitalize;}
.crm-right{text-align:right;}
.crm-note{display:flex;gap:10px;align-items:flex-start;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.35);color:#fcd34d;border-radius:12px;padding:10px 13px;font-size:12.5px;line-height:1.5;margin-bottom:14px;}
.crm-note b{color:#fde68a;}
.crm-stat-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:14px;}
.crm-stat{background:var(--panel);border:1px solid var(--line-soft);border-radius:12px;padding:11px 14px;display:flex;flex-direction:column;gap:2px;}
.crm-stat b{font-size:21px;font-weight:800;}
.crm-stat span{font-size:11px;color:var(--muted);}
.crm-filters{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;align-items:center;}
.crm-search{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 12px;color:var(--text);width:min(320px,100%);font-size:13px;}
.crm-select{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 11px;color:var(--text);font-size:13px;font-family:inherit;}
.crm-table-wrap{overflow:auto;border:1px solid var(--line-soft);border-radius:12px;}
.crm-table{width:100%;border-collapse:collapse;font-size:13px;}
.crm-table th{text-align:left;padding:10px 12px;color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.4px;border-bottom:1px solid var(--line-soft);background:var(--panel);white-space:nowrap;}
.crm-table th.crm-right{text-align:right;}
.crm-table td{padding:10px 12px;border-bottom:1px solid var(--line-soft);vertical-align:middle;}
.crm-table tr:last-child td{border-bottom:none;}
.crm-row{cursor:pointer;}
.crm-row:hover{background:var(--panel-strong);}
.crm-row.is-active{background:rgba(56,189,248,.08);box-shadow:inset 3px 0 0 var(--cyan);}
.crm-badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap;}
.crm-badge-muted{background:rgba(148,163,184,.16);color:#b4c0d4;}
.crm-badge-cyan{background:rgba(56,189,248,.16);color:#7dd3fc;}
.crm-badge-blue{background:rgba(59,130,246,.16);color:#93c5fd;}
.crm-badge-amber{background:rgba(251,191,36,.16);color:#fcd34d;}
.crm-badge-green{background:rgba(52,211,153,.16);color:#6ee7b7;}
.crm-badge-red{background:rgba(244,63,94,.16);color:#fda4af;}
.crm-badge-violet{background:rgba(168,85,247,.16);color:#d8b4fe;}
.crm-dot{width:9px;height:9px;border-radius:50%;display:inline-block;flex-shrink:0;}
.crm-pill{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;}
.crm-avatar{width:30px;height:30px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#fff;flex-shrink:0;background:#475569;}
.crm-grid{display:grid;grid-template-columns:1fr 360px;gap:16px;align-items:start;}
@media(max-width:1120px){.crm-grid{grid-template-columns:1fr;}}
.crm-btn{border:1px solid var(--line-soft);background:var(--panel);color:var(--text);padding:9px 14px;border-radius:10px;font-weight:600;font-size:13px;cursor:pointer;}
.crm-btn.sm{padding:6px 11px;font-size:12px;}
.crm-btn.primary{background:var(--cyan);border-color:var(--cyan);color:#06243a;}
.crm-btn.ghost{background:transparent;}
.crm-btn.warn{background:rgba(251,191,36,.14);border-color:rgba(251,191,36,.4);color:#fcd34d;}
.crm-btn:disabled{opacity:.55;cursor:default;}
.crm-draw{position:sticky;top:12px;background:var(--panel);border:1px solid var(--line-soft);border-radius:14px;padding:16px;}
.crm-draw-empty{color:var(--muted);font-size:13px;text-align:center;padding:40px 10px;line-height:1.5;}
.crm-draw-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding-bottom:12px;border-bottom:1px solid var(--line-soft);margin-bottom:12px;}
.crm-draw-head h3{font-size:16px;font-weight:800;margin:0 0 2px;}
.crm-draw-body{display:flex;flex-direction:column;gap:9px;margin-bottom:14px;}
.crm-kv{display:flex;flex-direction:column;gap:2px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:8px 10px;}
.crm-kv-l{font-size:10px;text-transform:uppercase;letter-spacing:.4px;color:var(--muted);}
.crm-kv-v{font-size:13px;font-weight:600;word-break:break-word;}
.crm-draw-actions{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;}
.crm-draw-actions a{text-decoration:none;}
.crm-sec-title{font-size:11px;font-weight:800;color:var(--cyan);text-transform:uppercase;letter-spacing:.5px;margin:14px 0 8px;border-bottom:1px solid var(--line-soft);padding-bottom:5px;}
.crm-metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px;}
.crm-metric{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:8px 10px;}
.crm-metric b{font-size:17px;font-weight:800;display:block;}
.crm-metric span{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.3px;}
.crm-devices{display:flex;flex-direction:column;gap:6px;}
.crm-device{display:flex;justify-content:space-between;align-items:center;gap:8px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:9px;padding:7px 10px;font-size:12.5px;}
.crm-timeline{display:flex;flex-direction:column;gap:0;}
.crm-tl{display:flex;gap:10px;padding:0 0 12px;position:relative;}
.crm-tl:not(:last-child)::before{content:"";position:absolute;left:5px;top:14px;bottom:0;width:2px;background:var(--line-soft);}
.crm-tl-dot{width:12px;height:12px;border-radius:50%;flex-shrink:0;margin-top:2px;z-index:1;}
.crm-tl-body{flex:1;font-size:12.5px;min-width:0;}
.crm-tl-body b{font-weight:700;}
.crm-tl-meta{color:var(--muted);font-size:11px;margin-top:2px;}
.crm-tl-note{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:8px;padding:6px 9px;margin-top:5px;font-size:12px;color:var(--text);}
.crm-modal-wrap{position:fixed;inset:0;background:rgba(2,8,20,.6);display:flex;align-items:flex-start;justify-content:center;padding:30px 16px;z-index:60;overflow:auto;}
.crm-modal{background:var(--bg);border:1px solid var(--line-soft);border-radius:16px;padding:20px;width:min(640px,100%);box-shadow:0 20px 60px rgba(0,0,0,.4);}
.crm-modal-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:14px;}
.crm-modal-head h2{font-size:17px;font-weight:800;margin:0;}
.crm-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
@media(max-width:560px){.crm-form-grid{grid-template-columns:1fr;}.crm-metrics{grid-template-columns:1fr 1fr;}}
.crm-field{display:flex;flex-direction:column;gap:5px;margin-bottom:10px;}
.crm-field>span{font-size:12px;color:var(--muted);font-weight:600;}
.crm-field input,.crm-field select,.crm-field textarea{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 11px;color:var(--text);font-size:13px;width:100%;font-family:inherit;}
.crm-field textarea{min-height:70px;resize:vertical;}
.crm-span2{grid-column:1 / -1;}
.crm-actions{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:16px;flex-wrap:wrap;}
.crm-err{background:rgba(244,63,94,.1);border:1px solid rgba(244,63,94,.4);color:#fda4af;border-radius:8px;padding:8px 10px;font-size:12.5px;margin-top:10px;}

/* ===== Inbox (Phase 2) ===== */
.crm-inbox-wrap{display:flex;flex-direction:column;gap:10px;}
.crm-inbox-notif{display:flex;align-items:center;gap:6px;flex-wrap:wrap;background:var(--panel);border:1px solid var(--line-soft);border-radius:10px;padding:8px 12px;font-size:12.5px;color:var(--muted);}
.crm-inbox-notif b{color:var(--text);}
.crm-notif-hot{color:#fda4af;font-weight:700;}
.crm-inbox{display:grid;grid-template-columns:320px minmax(0,1fr) 320px;gap:0;height:calc(100vh - 250px);min-height:480px;border:1px solid var(--line-soft);border-radius:14px;overflow:hidden;background:var(--panel);}
.crm-inbox-list{border-right:1px solid var(--line-soft);display:flex;flex-direction:column;min-height:0;}
.crm-inbox-listhead{padding:10px;border-bottom:1px solid var(--line-soft);display:flex;flex-direction:column;gap:8px;}
.crm-inbox-statusrow{display:flex;gap:6px;flex-wrap:wrap;}
.crm-chip{background:var(--panel-strong);border:1px solid var(--line-soft);color:var(--muted);border-radius:999px;padding:4px 11px;font-size:11.5px;font-weight:600;cursor:pointer;}
.crm-chip.is-active{background:var(--cyan);border-color:var(--cyan);color:#06243a;}
.crm-inbox-convos{overflow-y:auto;flex:1;min-height:0;}
.crm-convo{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:transparent;border:none;border-bottom:1px solid var(--line-soft);padding:10px 12px;cursor:pointer;}
.crm-convo:hover{background:var(--panel-strong);}
.crm-convo.is-active{background:rgba(56,189,248,.1);box-shadow:inset 3px 0 0 var(--cyan);}
.crm-convo-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;}
.crm-convo-top{display:flex;justify-content:space-between;gap:8px;font-size:13px;}
.crm-convo-top b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-convo-time{color:var(--muted);font-size:11px;flex-shrink:0;}
.crm-convo-prev{color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-unread{background:var(--cyan);color:#06243a;font-size:11px;font-weight:800;border-radius:999px;min-width:18px;height:18px;display:flex;align-items:center;justify-content:center;padding:0 5px;}
.crm-inbox-thread{display:flex;flex-direction:column;min-height:0;}
.crm-thread-head{display:flex;align-items:center;gap:10px;padding:10px 12px;border-bottom:1px solid var(--line-soft);}
.crm-thread-who{flex:1;min-width:0;display:flex;flex-direction:column;}
.crm-thread-who b{font-size:14px;}
.crm-inbox-back{display:none;}
.crm-thread-msgs{flex:1;overflow-y:auto;min-height:0;padding:14px;display:flex;flex-direction:column;gap:12px;background:var(--bg);}
.crm-msg{display:flex;flex-direction:column;max-width:78%;}
.crm-msg.out{align-self:flex-end;align-items:flex-end;}
.crm-msg.in{align-self:flex-start;align-items:flex-start;}
.crm-bubble{border-radius:12px;padding:8px 11px;font-size:13px;line-height:1.45;position:relative;}
.crm-msg.in .crm-bubble{background:var(--panel-strong);border:1px solid var(--line-soft);border-bottom-left-radius:3px;}
.crm-msg.out .crm-bubble{background:rgba(56,189,248,.16);border:1px solid rgba(56,189,248,.3);border-bottom-right-radius:3px;}
.crm-bubble p{margin:0;white-space:pre-wrap;word-break:break-word;}
.crm-bubble-time{display:block;font-size:10px;color:var(--muted);margin-top:3px;text-align:right;}
.crm-msg-sender{font-size:10.5px;margin-top:3px;padding:0 3px;}
.crm-verified{color:#6ee7b7;font-weight:600;}
.crm-unverified{color:#fcd34d;font-weight:600;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);border-radius:6px;padding:1px 6px;}
.crm-attach-img{max-width:200px;max-height:180px;border-radius:8px;display:block;margin-bottom:4px;}
.crm-attach-doc{display:inline-block;background:var(--panel);border:1px solid var(--line-soft);border-radius:8px;padding:6px 10px;font-size:12px;color:var(--text);text-decoration:none;margin-bottom:4px;}
.crm-composer{display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid var(--line-soft);}
.crm-composer-input{flex:1;min-width:0;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:999px;padding:10px 14px;color:var(--text);font-size:13px;font-family:inherit;}
.crm-inbox-ctx{border-left:1px solid var(--line-soft);overflow-y:auto;min-height:0;}
.crm-ctx{padding:14px;}
.crm-ctx-head{display:flex;align-items:center;gap:10px;margin-bottom:10px;}
.crm-ctx-head b{font-size:14px;}
.crm-ctx-kv{display:flex;justify-content:space-between;gap:8px;font-size:12.5px;padding:5px 0;border-bottom:1px solid var(--line-soft);}
.crm-ctx-kv span{color:var(--muted);}
.crm-tasklist{display:flex;flex-direction:column;gap:6px;margin-bottom:8px;}
.crm-task{display:flex;align-items:flex-start;gap:8px;font-size:12.5px;cursor:pointer;}
.crm-task.is-done .crm-task-main b{text-decoration:line-through;color:var(--muted);}
.crm-task input{margin-top:2px;}
.crm-task-main{flex:1;}
.crm-task-add{display:flex;gap:6px;align-items:center;margin-top:4px;}
.crm-inbox-detailsbtn,.crm-inbox-ctxback{display:none;}
@media(max-width:1200px){
  .crm-inbox{grid-template-columns:300px minmax(0,1fr);}
  .crm-inbox-ctx{display:none;}
  .crm-inbox-detailsbtn{display:inline-flex;}
  .crm-inbox.show-ctx .crm-inbox-ctx{display:block;position:absolute;inset:0;background:var(--panel);z-index:5;}
  .crm-inbox{position:relative;}
  .crm-inbox-ctxback{display:inline-flex;margin-bottom:10px;}
}
@media(max-width:860px){
  .crm-inbox{grid-template-columns:1fr;height:calc(100vh - 220px);}
  .crm-inbox-back{display:inline-flex;}
  .crm-inbox.has-sel .crm-inbox-list{display:none;}
  .crm-inbox:not(.has-sel) .crm-inbox-thread{display:none;}
}

/* ===== Risk Monitor (Phase 3) ===== */
.crm-risk-disclaimer{display:flex;gap:10px;align-items:flex-start;background:rgba(244,63,94,.08);border:1px solid rgba(244,63,94,.35);color:#fda4af;border-radius:12px;padding:11px 14px;font-size:12.5px;line-height:1.5;margin-bottom:14px;}
.crm-stat.crm-sev-critical{border-left:3px solid #ef4444;}
.crm-stat.crm-sev-high{border-left:3px solid #f59e0b;}
.crm-stat.crm-sev-medium{border-left:3px solid #3b82f6;}
.crm-stat.crm-sev-low{border-left:3px solid #94a3b8;}
.crm-stat.is-active{box-shadow:0 0 0 1px var(--cyan) inset;}
.crm-lang{display:inline-block;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:5px;font-size:9.5px;font-weight:700;padding:1px 5px;margin-left:6px;color:var(--muted);vertical-align:middle;}
.crm-risk-explain{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:10px 12px;font-size:12.5px;line-height:1.5;}
.crm-risk-terms{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;}
.crm-term{background:rgba(244,63,94,.12);border:1px solid rgba(244,63,94,.3);color:#fda4af;border-radius:6px;padding:2px 8px;font-size:11.5px;font-weight:600;}
.crm-evidence{display:flex;flex-direction:column;gap:8px;}
.crm-ev-msg{border:1px solid var(--line-soft);border-radius:10px;padding:8px 10px;background:var(--panel-strong);font-size:12.5px;}
.crm-ev-msg.flagged{border-color:rgba(244,63,94,.5);background:rgba(244,63,94,.06);box-shadow:0 0 0 1px rgba(244,63,94,.25);}
.crm-ev-body{line-height:1.45;word-break:break-word;}
.crm-ev-meta{font-size:10.5px;color:var(--muted);margin-top:4px;display:flex;align-items:center;gap:8px;}
.crm-ev-flag{color:#fda4af;font-weight:700;}
.crm-risk-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;}

/* ===== Devices + Offboarding (Phase 4) ===== */
.crm-progress{height:6px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:999px;overflow:hidden;}
.crm-progress-bar{height:100%;border-radius:999px;transition:width .2s;}
.crm-checklist{display:flex;flex-direction:column;gap:7px;margin-bottom:6px;}
.crm-check-item{display:flex;align-items:flex-start;gap:9px;font-size:13px;cursor:pointer;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 11px;}
.crm-check-item.is-done{border-color:rgba(52,211,153,.4);background:rgba(52,211,153,.06);}
.crm-check-item input{margin-top:2px;width:16px;height:16px;flex-shrink:0;}
.crm-check-main{flex:1;min-width:0;}
.crm-check-item.is-done .crm-check-main b{color:#6ee7b7;}

/* ===== Overview (Phase 5) ===== */
.crm-ov-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px;}
.crm-ov-kpi{background:var(--panel);border:1px solid var(--line-soft);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:2px;cursor:pointer;text-align:left;}
.crm-ov-kpi:hover{border-color:var(--cyan);}
.crm-ov-kpi-label{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.3px;}
.crm-ov-kpi-value{font-size:22px;font-weight:800;}
.crm-ov-kpi-sub{font-size:11px;color:var(--muted);}
.crm-ov-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;align-items:start;}
@media(max-width:900px){.crm-ov-grid{grid-template-columns:minmax(0,1fr);}}
.crm-ov-card{background:var(--panel);border:1px solid var(--line-soft);border-radius:14px;padding:16px;}
.crm-ov-card-h{display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:14px;margin-bottom:12px;}
.crm-funnel{display:flex;flex-direction:column;gap:8px;}
.crm-funnel-row{display:grid;grid-template-columns:110px 1fr 34px 76px;gap:8px;align-items:center;cursor:pointer;font-size:12.5px;}
.crm-funnel-label{display:flex;align-items:center;gap:7px;white-space:nowrap;}
.crm-funnel-track{height:16px;background:var(--panel-strong);border-radius:5px;overflow:hidden;}
.crm-funnel-bar{height:100%;border-radius:5px;min-width:2px;transition:width .2s;}
.crm-funnel-count{font-weight:800;text-align:right;}
.crm-funnel-value{text-align:right;color:var(--muted);font-variant-numeric:tabular-nums;}
.crm-ov-links{display:flex;gap:8px;margin-top:12px;}
.crm-ov-sevrow{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:6px;font-size:12.5px;}
.crm-ov-sev{display:flex;align-items:center;gap:6px;}
.crm-ov-sev b{font-weight:800;}

/* ===== Lead Source (Phase 6) ===== */
.crm-src-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;}
.crm-src-month{display:flex;align-items:center;gap:8px;}
.crm-src-month b{font-size:15px;font-weight:800;min-width:150px;text-align:center;}
.crm-src-channels{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:14px;}
@media(max-width:700px){.crm-src-channels{grid-template-columns:1fr;}}
.crm-src-chan{background:var(--panel);border:1px solid var(--line-soft);border-radius:14px;padding:14px 16px;}
.crm-src-chan-h{display:flex;align-items:center;gap:8px;font-weight:800;font-size:15px;margin-bottom:12px;}
.crm-src-chan-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;}
.crm-src-chan-grid>div{display:flex;flex-direction:column;gap:1px;}
.crm-src-chan-grid b{font-size:18px;font-weight:800;}
.crm-src-chan-grid span{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.3px;}
.crm-src-splist{display:flex;flex-direction:column;gap:10px;}
.crm-src-sp{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 11px;}
.crm-src-sp-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline;font-size:13px;margin-bottom:6px;}
.crm-src-sp-mix{display:flex;flex-wrap:wrap;gap:5px;}
.crm-src-chip{border-radius:5px;padding:1px 7px;font-size:10.5px;font-weight:700;}
.crm-src-table th,.crm-src-table td{padding:7px 9px;font-size:12.5px;}
.crm-inline-sel{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:7px;padding:3px 6px;color:var(--text);font-size:12px;font-family:inherit;max-width:130px;}

/* ===== Lead Pipeline Kanban + mode switch ===== */
.crm-modeswitch{display:inline-flex;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:9px;padding:3px;gap:2px;}
.crm-modeswitch-btn{background:transparent;border:none;color:var(--muted);padding:5px 13px;border-radius:7px;font-weight:700;font-size:12px;cursor:pointer;}
.crm-modeswitch-btn.is-active{background:var(--cyan);color:#06243a;}
.crm-kanban{display:flex;gap:10px;overflow-x:auto;padding-bottom:6px;min-width:0;}
.crm-kan-col{flex:0 0 190px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:12px;display:flex;flex-direction:column;min-height:260px;max-height:calc(100vh - 290px);}
.crm-kan-col.is-over{border-color:var(--cyan);box-shadow:0 0 0 1px var(--cyan) inset;}
.crm-kan-h{display:flex;align-items:center;gap:6px;padding:9px 11px;font-size:12px;font-weight:700;border-bottom:1px solid var(--line-soft);}
.crm-kan-h b{margin-left:auto;background:var(--panel);border-radius:999px;padding:0 7px;font-size:11px;}
.crm-kan-body{padding:8px;overflow-y:auto;display:flex;flex-direction:column;gap:7px;flex:1;}
.crm-kan-card{background:var(--panel);border:1px solid var(--line-soft);border-radius:9px;padding:8px 9px;cursor:grab;}
.crm-kan-card:hover{border-color:var(--cyan);}
.crm-kan-card.is-active{box-shadow:0 0 0 1px var(--cyan) inset;border-color:var(--cyan);}
.crm-kan-card:active{cursor:grabbing;}
.crm-kan-cust{font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-kan-meta{font-size:10.5px;color:var(--muted);margin:2px 0 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-kan-foot{display:flex;align-items:center;gap:7px;}
.crm-kan-empty{color:var(--muted);text-align:center;font-size:12px;padding:10px 0;}

/* ===== CRM Calendar + Audit log ===== */
.crm-calm{display:grid;grid-template-columns:repeat(7,1fr);border:1px solid var(--line-soft);border-radius:14px;overflow:hidden;background:var(--panel);}
.crm-calm-dow{padding:7px 6px;text-align:center;font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;background:var(--panel-strong);border-bottom:1px solid var(--line-soft);}
.crm-calm-cell{min-height:92px;border-left:1px solid var(--line-soft);border-bottom:1px solid var(--line-soft);padding:4px 5px;display:flex;flex-direction:column;gap:3px;}
.crm-calm-cell:nth-child(7n+1){border-left:none;}
.crm-calm-out{background:rgba(148,163,184,.04);}
.crm-calm-today{box-shadow:0 0 0 1px var(--cyan) inset;}
.crm-calm-day{font-size:12px;font-weight:700;color:var(--muted);}
.crm-calm-today .crm-calm-day{color:var(--cyan);}
.crm-calm-chip{border:none;border-radius:6px;padding:2px 6px;font-size:10.5px;font-weight:700;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-audit{display:flex;flex-direction:column;gap:2px;border:1px solid var(--line-soft);border-radius:12px;overflow:hidden;}
.crm-audit-row{display:flex;gap:11px;padding:10px 13px;border-bottom:1px solid var(--line-soft);background:var(--panel);}
.crm-audit-row:last-child{border-bottom:none;}
.crm-audit-row:hover{background:var(--panel-strong);}
.crm-audit-ico{width:30px;height:30px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:14px;flex-shrink:0;}
.crm-audit-main{flex:1;min-width:0;}
.crm-audit-top{display:flex;justify-content:space-between;gap:10px;font-size:13px;}
.crm-audit-top b{font-weight:700;}
.crm-audit-sub{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:2px;}
.crm-audit-actor{display:inline-flex;align-items:center;gap:5px;margin-left:auto;font-size:11.5px;color:var(--muted);}
.crm-audit-detail{font-size:12px;color:var(--text);background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:7px;padding:5px 8px;margin-top:5px;}
.crm-gsearch{position:relative;}
.crm-gsearch-drop{position:absolute;top:calc(100% + 5px);right:0;width:300px;max-height:400px;overflow-y:auto;background:var(--bg);border:1px solid var(--line-soft);border-radius:12px;box-shadow:0 16px 40px rgba(0,0,0,.4);z-index:40;padding:5px;}
.crm-gsearch-grouph{font-size:10px;font-weight:800;color:var(--cyan);text-transform:uppercase;letter-spacing:.5px;padding:7px 9px 3px;}
.crm-gsearch-item{display:flex;flex-direction:column;gap:1px;width:100%;text-align:left;background:transparent;border:none;border-radius:8px;padding:7px 9px;cursor:pointer;}
.crm-gsearch-item:hover{background:var(--panel-strong);}
.crm-gsearch-item b{font-size:12.5px;font-weight:600;}
`;
