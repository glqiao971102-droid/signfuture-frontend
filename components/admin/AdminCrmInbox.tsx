"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { api, ApiError, API_BASE, type CrmInboxList, type CrmThread, type CrmChatMessage, type CrmKnown, type CrmNotifications, type CrmGupshupBalance, type CrmWaReferral } from "@/lib/api";
import { canOperate } from "@/lib/adminPerms";
import { AiSummaryCard } from "./AdminCrmAiSummary";
import { removeAsking, removeLeadConfirm } from "./AdminCrmLeads";
import { LostReasonModal } from "./AdminCrmLostReason";

// Link-styled button (globals.css is parked → inline). Used for cross-tab deep-links.
const LINK_BTN: React.CSSProperties = { background: "none", border: "none", padding: 0, margin: 0, font: "inherit", color: "#38bdf8", cursor: "pointer", textDecoration: "underline" };

const LEAD_STATUS = [
  { key: "new", label: "New" }, { key: "contacted", label: "Contacted" }, { key: "quoted", label: "Quoted" },
  { key: "negotiating", label: "Negotiating" }, { key: "won", label: "Won" }, { key: "lost", label: "Lost" }, { key: "on_hold", label: "On Hold" },
];
const CHANNEL_LABEL: Record<string, string> = { crm_app: "via CRM", whatsapp_app: "via WhatsApp App", linked_device: "via Linked Device", system: "system" };
const STATUS_DOT: Record<string, string> = { new: "#38bdf8", contacted: "#3b82f6", quoted: "#f59e0b", negotiating: "#a855f7", won: "#22c55e", lost: "#ef4444", on_hold: "#94a3b8" };
// Live auto-refresh interval (ms): the Inbox re-polls the conversation list, the unread
// counts, and the open thread on its own so new WhatsApp messages (and phone-app replies
// synced via Meta echoes) appear without a manual refresh. Paused while the tab is hidden.
const POLL_MS = 6000;

const rm = (v: number | null | undefined) => (v == null ? "—" : `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const digits = (p: string | null) => (p || "").replace(/[^\d]/g, "");
const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" }) : "");
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short" }) : "");
// A date-only value ("YYYY-MM-DD") → "30 Dec 2026". Parse as LOCAL midnight (no 'Z') so it never shifts a day; fall back to the raw string if unparseable.
const fmtDay = (d: string | null) => { if (!d) return "—"; const dt = new Date(`${d}T00:00`); return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }); };
const isoDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }) : "");
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");

// Lead source (keys = the BE source list). Unknown = nobody has confirmed how the customer found us yet.
const SOURCE_OPTIONS: { key: string; label: string }[] = [
  { key: "unknown", label: "Unknown" }, { key: "facebook", label: "Facebook" }, { key: "google", label: "Google" },
  { key: "xiaohongshu", label: "小红书" }, { key: "referral", label: "Referral" }, { key: "walk_in", label: "Walk-in" }, { key: "web", label: "Website" },
  { key: "phone", label: "Phone" }, { key: "whatsapp", label: "WhatsApp" }, { key: "other", label: "Other" },
];
const sourceKey = (s: string | null | undefined) => (!s || s === "unknown" ? "unknown" : s);
const sourceLabel = (s: string | null | undefined) => SOURCE_OPTIONS.find((o) => o.key === sourceKey(s))?.label ?? titleCase(s ?? null);
// New enquiry or someone we already know: the server puts only new enquiries in Leads, the other chats show here only.
const TYPE_OPTIONS: { key: string; label: string }[] = [
  { key: "", label: "All chats · 全部" }, { key: "leads", label: "Leads · 新客户" },
  { key: "existing", label: "Existing contacts · 旧客户" }, { key: "check", label: "To check · 待确认" },
];
const TYPE_EMPTY: Record<string, string> = { leads: "No leads here.", existing: "No existing contacts here.", check: "Nothing to check." };
/** What "Add to Leads" did — the server may find a lead for the number instead of making a new one. */
const ADDED_TEXT: Record<string, (leadNo: string) => string> = {
  created: (no) => `Added to Leads as ${no}.`,
  restored: (no) => `${no} is back in Leads, with its history.`,
  linked: (no) => `This number already has a lead (${no}) — the chat is now linked to it.`,
  already: (no) => `Already in Leads (${no}).`,
};
/** Only ever link out to / load images from http(s). */
const httpUrl = (u: string | null | undefined) => {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.href : null; } catch { return null; }
};
const isInstagramUrl = (u: string | null) => {
  if (!u) return false;
  try { const h = new URL(u).hostname.toLowerCase(); return h === "instagram.com" || h.endsWith(".instagram.com"); } catch { return false; }
};
const IXS_CSS = `
.crm-ixs-ref{display:flex;gap:9px;align-items:flex-start;background:rgba(24,119,242,.1);border:1px solid rgba(24,119,242,.38);border-radius:9px;padding:7px 9px;margin-bottom:6px;max-width:340px;}
.crm-ixs-ref-img{width:56px;height:56px;max-width:64px;max-height:64px;object-fit:cover;border-radius:6px;flex:0 0 auto;background:rgba(15,23,42,.5);}
.crm-ixs-ref-main{min-width:0;display:flex;flex-direction:column;gap:2px;font-size:12px;}
.crm-ixs-ref-k{font-size:10.5px;font-weight:800;letter-spacing:.3px;color:#93c5fd;text-transform:uppercase;}
.crm-ixs-ref-h{font-size:12.5px;word-break:break-word;}
.crm-ixs-ref-b{color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}
.crm-ixs-link{color:var(--cyan);text-decoration:none;font-weight:600;font-size:11.5px;white-space:nowrap;}
.crm-ixs-link:hover{text-decoration:underline;}
.crm-ixs-hint{font-size:12px;color:#fcd34d;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.35);border-radius:8px;padding:6px 9px;margin:-4px 0 8px;line-height:1.45;}
.crm-ixs-detail{font-size:11.5px;color:var(--muted);margin:-4px 0 8px;word-break:break-word;}
.crm-ixs-who{display:flex;align-items:center;gap:1px 6px;min-width:0;overflow:hidden;}
.crm-ixs-who b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.crm-convo-top>b{flex:1;}
.crm-ixs-meta{display:flex;flex-wrap:wrap;align-items:center;gap:3px 8px;margin-top:2px;font-size:10px;color:#64748b;}
.crm-thread-who .crm-ixs-who{flex-wrap:wrap;}
.crm-badge.crm-ixs-kchip{flex:0 0 auto;font-size:10px;padding:1px 7px;}
.crm-ixs-types{display:flex;flex-wrap:wrap;align-items:center;gap:6px;}
.crm-ixs-types .crm-select{flex:1 1 130px;min-width:0;}
.crm-chip.crm-ixs-check{border-color:rgba(251,191,36,.45);color:#fcd34d;background:rgba(251,191,36,.08);}
.crm-chip.crm-ixs-check.is-active{background:#fbbf24;border-color:#fbbf24;color:#3b2a03;}
.crm-ixs-known{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:12px;padding:10px 12px;margin:0 0 12px;font-size:12.5px;line-height:1.5;overflow-wrap:anywhere;}
.crm-ixs-known.is-check{background:rgba(251,191,36,.08);border-color:rgba(251,191,36,.45);}
.crm-ixs-known-h{font-size:13px;font-weight:800;margin-bottom:4px;}
.crm-ixs-known.is-check .crm-ixs-known-h{color:#fcd34d;}
.crm-ixs-known-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:9px;}
.crm-ixs-ok{font-size:12px;font-weight:600;color:#6ee7b7;margin:0 0 8px;}
.crm-btn.crm-ixs-quiet{width:100%;margin-top:10px;color:var(--muted);}
@media(max-width:860px){.crm-inbox-wrap .crm-inbox{grid-template-columns:minmax(0,1fr);}}
@media(max-width:600px){
  .crm-inbox-wrap .crm-thread-head,.crm-inbox-wrap .crm-convo-top{flex-wrap:wrap;gap:4px 8px;}
  .crm-inbox-wrap .crm-thread-who{order:1;flex:1 1 100%;}
  .crm-inbox-wrap .crm-convo-top>b{order:-1;flex:1 1 100%;}
}
`;

// Gupshup wallet: every WhatsApp message is billed from a prepaid USD wallet (1 credit = 1 USD).
// Refresh cadence is slow on purpose — the BE caches 60s and Gupshup rate-limits.
const BALANCE_POLL_MS = 60_000;
const BALANCE_LOW = 10; // amber at/below
const BALANCE_CRITICAL = 5; // red at/below (Gupshup's own low-balance email fires at $5)

function GupshupBalanceChip() {
  const [b, setB] = useState<CrmGupshupBalance | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback((force = false) => {
    if (force) setBusy(true);
    api.adminCrmGupshupBalance(force)
      .then((r) => setB(r.data))
      .catch(() => setB({ configured: true, ok: false, balance: null, currency: null, overDraftLimit: null, fetchedAt: null, error: "Could not load balance" }))
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    load();
    const h = setInterval(() => { if (typeof document === "undefined" || !document.hidden) load(); }, BALANCE_POLL_MS);
    return () => clearInterval(h);
  }, [load]);

  const box: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 12px", marginBottom: 10, borderRadius: 10, border: "1px solid rgba(148,163,184,.25)", background: "rgba(15,23,42,.55)", fontSize: 13 };
  const refreshBtn = (
    <button type="button" className="crm-btn ghost sm" onClick={() => load(true)} disabled={busy} title="Refresh balance · 刷新余额" style={{ marginLeft: "auto" }}>
      {busy ? "…" : "↻"}
    </button>
  );

  if (!b) return <div style={box}><span>💳 Gupshup 余额</span><span className="crm-muted">读取中…</span></div>;

  if (!b.configured) {
    return (
      <div style={box}>
        <span>💳 Gupshup 余额</span>
        <span className="crm-muted" style={{ fontSize: 12 }}>未设置 · 需在后端 .env 填 GUPSHUP_APP_ID + GUPSHUP_WALLET_TOKEN</span>
      </div>
    );
  }

  if (!b.ok || b.balance == null) {
    return (
      <div style={{ ...box, borderColor: "rgba(245,158,11,.5)" }}>
        <span>💳 Gupshup 余额</span>
        <span style={{ color: "#f59e0b", fontSize: 12 }}>读取失败 · {b.error || "unknown error"}</span>
        {refreshBtn}
      </div>
    );
  }

  const bal = b.balance;
  const color = bal <= BALANCE_CRITICAL ? "#ef4444" : bal <= BALANCE_LOW ? "#f59e0b" : "#22c55e";
  const fmt = bal.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const at = b.fetchedAt ? new Date(b.fetchedAt).toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <div style={{ ...box, borderColor: color }}>
      <span>💳 Gupshup 剩余</span>
      <b style={{ color, fontSize: 16 }}>{fmt}</b>
      <span className="crm-muted" style={{ fontSize: 12 }}>credits (≈ {b.currency || "USD"} {fmt})</span>
      {bal <= BALANCE_CRITICAL && <span style={{ color: "#ef4444", fontSize: 12, fontWeight: 600 }}>⚠ 余额偏低,请尽快充值</span>}
      {bal > BALANCE_CRITICAL && bal <= BALANCE_LOW && <span style={{ color: "#f59e0b", fontSize: 12 }}>余额不多了</span>}
      {b.overDraftLimit != null && b.overDraftLimit !== 0 && <span className="crm-muted" style={{ fontSize: 11 }}>透支额度 {b.overDraftLimit}</span>}
      {at && <span className="crm-muted" style={{ fontSize: 11 }}>更新于 {at}</span>}
      {refreshBtn}
    </div>
  );
}

export default function InboxPanel() {
  const [list, setList] = useState<CrmInboxList | null>(null);
  const [notif, setNotif] = useState<CrmNotifications | null>(null);
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState(""); // "" = All salespeople, "unassigned", or an employee id
  const [type, setType] = useState(""); // "" = all chats, or a TYPE_OPTIONS key
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [thread, setThread] = useState<CrmThread | null>(null);
  const [mobileCtx, setMobileCtx] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  // Demo seed shows on localhost only (its endpoint isn't exposed in production).
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  // Always load with the filters now on screen (an action may finish after they changed), and drop an answer older than
  // the list already shown: a slow poll must not undo what "Add to Leads" / "Existing contact" just changed.
  const filters = { status: status || undefined, search: search || undefined, owner: owner || undefined, type: type || undefined };
  const filtersRef = useRef(filters);
  useEffect(() => { filtersRef.current = filters; });
  const listReq = useRef({ sent: 0, shown: 0 });
  const loadList = useCallback(() => {
    const n = ++listReq.current.sent;
    api.adminCrmConversations(filtersRef.current)
      .then((r) => { if (n < listReq.current.shown) return; listReq.current.shown = n; setErr(null); setList(r); })
      .catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, []);
  const loadNotif = useCallback(() => { api.adminCrmNotifications().then(setNotif).catch(() => {}); }, []);
  useEffect(() => { const t = setTimeout(loadList, 150); return () => clearTimeout(t); }, [loadList, status, owner, type, search]);
  useEffect(() => loadNotif(), [loadNotif]);

  // Guard against out-of-order thread loads: a slow fetch for a previously-clicked conversation must not
  // overwrite the thread (or mark-as-read) for the one now open — openSeq moves on with every open / close.
  // Within the open one, an answer older than what is on screen is dropped as well (threadReq): a poll that left
  // just before "Remove from Leads" would otherwise bring the lead back for a few seconds.
  const openSeq = useRef(0);
  const threadReq = useRef({ sent: 0, shown: 0 });
  const fetchThread = useCallback((id: number, show: (t: CrmThread) => void) => {
    const seq = openSeq.current;
    const n = ++threadReq.current.sent;
    return api.adminCrmThread(id).then((t) => {
      if (seq !== openSeq.current || n < threadReq.current.shown) return;
      threadReq.current.shown = n;
      show(t);
      if (t.data.unreadCount > 0) api.adminCrmMarkRead(id).then(() => { loadList(); loadNotif(); }).catch(() => {});
    }).catch(() => {});
  }, [loadList, loadNotif]);
  const openThread = useCallback((id: number) => {
    openSeq.current++;
    setSelected(id); setThread(null);
    void fetchThread(id, setThread);
  }, [fetchThread]);
  const closeThread = () => { openSeq.current++; setSelected(null); setThread(null); };

  // Deep-link: Leads / Risk Monitor / Sales Audit / the CRM search push ?conversation=<id> to open a specific thread here —
  // the search also while the Inbox is open already. The param is cleared right after.
  const router = useRouter();
  const sp = useSearchParams();
  useEffect(() => {
    const cid = Number(sp.get("conversation"));
    if (cid) { setMobileCtx(false); openThread(cid); router.replace("/admin/crm?view=inbox"); }
  }, [sp, openThread, router]);

  // Quietly refresh the open thread in place (no "Loading…" flash, no scroll jump):
  // only swap state when a new message actually arrived or the chat's lead / label changed on
  // the server, and mark-as-read if the customer messaged while we're looking at it.
  const selectedRef = useRef<number | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  const pollThread = useCallback((id: number) => fetchThread(id, (t) => {
    setThread((prev) => {
      if (!prev || prev.data.id !== t.data.id || prev.messages.length !== t.messages.length ||
          prev.messages[prev.messages.length - 1]?.id !== t.messages[t.messages.length - 1]?.id) return t;
      // No new message: keep the ones on screen. Every answer signs new media links, so swapping them in would
      // reload each photo and stop a voice note that is playing.
      return detailsKey(prev) === detailsKey(t) ? prev : { ...t, messages: prev.messages };
    });
  }), [fetchThread]);
  // After a change made in the details panel (in / out of Leads, a task, the chat's status): refresh the list and the open
  // chat in place, so a half-typed task survives. (Another conversation opened meanwhile → only the list.)
  const reread = useCallback(async (id: number) => {
    loadList();
    if (selectedRef.current === id) await pollThread(id);
  }, [loadList, pollThread]);

  // The live heartbeat: every POLL_MS, refresh the list + unread counts + the open
  // thread, unless the browser tab is hidden (don't poll a backgrounded tab).
  useEffect(() => {
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      loadList(); loadNotif();
      const id = selectedRef.current;
      if (id != null) pollThread(id);
    };
    const h = setInterval(tick, POLL_MS);
    return () => clearInterval(h);
  }, [loadList, loadNotif, pollThread]);

  const seed = async () => { setSeeding(true); try { await api.adminCrmSeedInbox(); loadList(); loadNotif(); } catch { /* ignore */ } finally { setSeeding(false); } };

  // Once the Inbox is up, a poll that fails only shows its error on top: the open chat and a half-typed task stay.
  if (err && !list) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  const s = list.summary;
  const filtered = Boolean(status || owner || search);
  // The count covers every chat, so the chip clears the other filters: the list then shows exactly that many.
  const toggleCheck = () => {
    if (type === "check") { setType(""); return; }
    setType("check"); setStatus(""); setOwner(""); setSearch("");
  };

  return (
    <div className="crm-inbox-wrap">
      <style>{IXS_CSS}</style>
      {err && <div className="crm-err" style={{ margin: 0 }}>{err}</div>}
      <GupshupBalanceChip />
      {notif && (notif.summary.unreadConversations > 0 || notif.summary.overdueTasks > 0 || notif.summary.dueToday > 0) && (
        <div className="crm-inbox-notif">
          🔔 <b>{notif.summary.unreadConversations}</b> unread · <b>{notif.summary.openTasks}</b> open tasks
          {notif.summary.overdueTasks > 0 && <span className="crm-notif-hot"> · {notif.summary.overdueTasks} overdue</span>}
          {notif.summary.dueToday > 0 && <span> · {notif.summary.dueToday} due today</span>}
        </div>
      )}

      <div className={`crm-inbox${selected != null ? " has-sel" : ""}${mobileCtx ? " show-ctx" : ""}`}>
        {/* LIST */}
        <div className="crm-inbox-list">
          <div className="crm-inbox-listhead">
            <input className="crm-search" style={{ width: "100%" }} placeholder="Search customer or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="crm-inbox-statusrow">
              {["", "open", "pending", "closed"].map((st) => (
                <button key={st || "all"} type="button" className={`crm-chip${status === st ? " is-active" : ""}`} onClick={() => setStatus(st)}>{st ? titleCase(st) : `All ${s.total}`}</button>
              ))}
            </div>
            {/* Missing count = a server that can't tell new from existing yet → no filter that would do nothing. */}
            {s.toCheck != null && (
              <div className="crm-ixs-types">
                <select className="crm-select" value={type} onChange={(e) => setType(e.target.value)} title="新客户 / 旧客户 · New enquiries or existing contacts">
                  {TYPE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
                {(s.toCheck > 0 || type === "check") && (
                  <button
                    type="button"
                    className={`crm-chip crm-ixs-check${type === "check" ? " is-active" : ""}`}
                    onClick={toggleCheck}
                    title={type === "check" ? "Show all chats again" : "Not in Leads yet: we may already know these people, or they haven't said what they want. New or existing?"}
                  >
                    ⚠ {s.toCheck} to check · 待确认{type === "check" ? " ✕" : ""}
                  </button>
                )}
              </div>
            )}
            <select
              className="crm-select"
              style={{ width: "100%", marginTop: 6 }}
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              title="按业务员筛选 · Filter by salesperson"
            >
              <option value="">👥 All Salespeople · 全部业务员</option>
              {list.employees.filter((e) => e.id != null).map((e) => (
                <option key={e.id} value={String(e.id)}>{e.name}</option>
              ))}
              <option value="unassigned">— Unassigned · 未分配 —</option>
            </select>
            <div className="crm-muted sm" style={{ marginTop: 6, fontSize: 11, display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22c55e", display: "inline-block", boxShadow: "0 0 6px rgba(34,197,94,.9)" }} />
              实时更新中 · 新消息会自动出现,不用刷新
            </div>
          </div>
          <div className="crm-inbox-convos">
            {list.data.length === 0 ? (
              <div className="crm-draw-empty">{filtered ? "No chats match the search / filters above." : TYPE_EMPTY[type] ?? "No conversations yet."}{isLocal && !type && !filtered && <><br /><button type="button" className="crm-btn ghost sm" style={{ marginTop: 10 }} onClick={seed} disabled={seeding}>{seeding ? "Seeding…" : "Seed Demo Conversations"}</button></>}</div>
            ) : list.data.map((c) => (
              <button key={c.id} type="button" className={`crm-convo${selected === c.id ? " is-active" : ""}`} onClick={() => openThread(c.id)}>
                <span className="crm-avatar">{initials(c.customerName)}</span>
                <span className="crm-convo-main">
                  <span className="crm-convo-top">{c.leadStatus && <span className="crm-dot" style={{ background: STATUS_DOT[c.leadStatus] ?? "#64748b", marginRight: 5 }} title={c.leadStatus} />}<b>{c.customerName}</b><span className="crm-convo-time">{c.lastMessageAt ? dayOf(c.lastMessageAt) : ""}</span></span>
                  <span className="crm-convo-prev">{c.lastMessageDirection === "outbound" ? "↩ " : ""}{c.lastMessagePreview || "No messages"}</span>
                  <span className="crm-ixs-meta">
                    {(c.ownerName || !c.known) && <span style={c.ownerName ? { color: "#60a5fa" } : undefined}>👤 {c.ownerName || "未分配 Unassigned"}</span>}
                    <KnownChip known={c.known} />
                  </span>
                </span>
                {c.unreadCount > 0 && <span className="crm-unread">{c.unreadCount}</span>}
              </button>
            ))}
          </div>
        </div>

        {/* THREAD */}
        <div className="crm-inbox-thread">
          {selected == null ? (
            <div className="crm-draw-empty" style={{ margin: "auto" }}>Select a conversation to view the chat.</div>
          ) : !thread ? (
            <p className="crm-muted" style={{ padding: 16 }}>Loading…</p>
          ) : (
            <ThreadView thread={thread} onBack={closeThread} onDetails={() => setMobileCtx(true)} onRefresh={() => openThread(selected)} loadNotif={loadNotif} />
          )}
        </div>

        {/* CONTEXT */}
        <div className="crm-inbox-ctx">
          {thread && <ContextPanel thread={thread} onBack={() => setMobileCtx(false)} reread={() => reread(thread.data.id)} loadNotif={loadNotif} loadList={loadList} />}
        </div>
      </div>
    </div>
  );
}

/** What can change on the server without a new message: the chat's status, its lead (added, removed, edited), its label and its tasks. */
const detailsKey = (t: CrmThread) => JSON.stringify([t.data.status, t.lead, t.data.known ?? null, t.removedLead ?? null, t.tasks]);

/** Shown when the chat is not in Leads because we (may) already know the number. */
function KnownChip({ known }: { known?: CrmKnown | null }) {
  if (!known) return null;
  return <span className={`crm-badge crm-badge-${known.needsCheck ? "amber" : "muted"} crm-ixs-kchip`} title={[known.label, known.detail].filter(Boolean).join(" — ")}>{known.needsCheck ? "To check" : "Existing"}</span>;
}

function ThreadView({ thread, onBack, onDetails, onRefresh, loadNotif }: { thread: CrmThread; onBack: () => void; onDetails: () => void; onRefresh: () => void; loadNotif: () => void }) {
  const c = thread.data;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  // Track whether the user is parked at the bottom. New live messages scroll into view
  // only when they already were — if they scrolled up to read history, don't yank them.
  const atBottomRef = useRef(true);
  const onScroll = () => {
    const el = scrollRef.current; if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  // Switching to a different conversation always lands at the newest message.
  useEffect(() => { atBottomRef.current = true; const el = scrollRef.current; if (el) el.scrollTo(0, el.scrollHeight); }, [thread.data.id]);
  useEffect(() => { if (atBottomRef.current) scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight); }, [thread.messages.length]);

  // CRM is READ-ONLY: agents reply on the phone's WhatsApp app (free; synced back here
  // via Meta coexistence echoes). The CRM never sends, so it can never trigger a Meta
  // charge. "Simulate incoming" is a localhost-only demo helper (records an inbound row).
  const simulate = async () => { try { await api.adminCrmSimulateInbound(c.id); onRefresh(); loadNotif(); } catch { /* ignore */ } };

  return (
    <>
      <div className="crm-thread-head">
        <button type="button" className="crm-inbox-back crm-btn ghost sm" onClick={onBack}>←</button>
        <span className="crm-avatar">{initials(c.customerName)}</span>
        <div className="crm-thread-who">
          {c.known ? <span className="crm-ixs-who"><b>{c.customerName}</b><KnownChip known={c.known} /></span> : <b>{c.customerName}</b>}
          <span className="crm-muted sm">{c.customerPhone || (c as { contactNote?: string | null }).contactNote || "No phone"}{thread.number ? ` · ${thread.number.phoneNumber}` : ""}</span>
        </div>
        {isLocal && <button type="button" className="crm-btn ghost sm" onClick={simulate} title="Demo: simulate an incoming customer message">⤵ Simulate incoming</button>}
        <button type="button" className="crm-inbox-detailsbtn crm-btn ghost sm" onClick={onDetails} title="Customer details">ⓘ</button>
      </div>

      <div className="crm-thread-msgs" ref={scrollRef} onScroll={onScroll}>
        {thread.messages.map((m) => <Bubble key={m.id} m={m} />)}
      </div>

      <div className="crm-composer" style={{ justifyContent: "center" }}>
        <span className="crm-muted sm" style={{ textAlign: "center", lineHeight: 1.5 }}>🔒 只读模式 · 请用手机 WhatsApp 回复客户,会自动同步到这里(不产生讯息费 / no messaging charge)</span>
      </div>
    </>
  );
}

/** WhatsApp media is served by the BE as a relative /api/... path → prefix the API host. */
function mediaSrc(url: string): string {
  if (!url) return url;
  return url.startsWith("http") ? url : `${API_BASE}${url}`;
}

function Bubble({ m }: { m: CrmChatMessage }) {
  const out = m.direction === "outbound";
  const del = !!m.isDeleted;
  // The ⚑ risk flags become click-throughs to the Risk Monitor (filtered by category) — but only
  // for viewers who can open Risk (matches AdminCrm's allow.risk); otherwise they stay informational.
  const router = useRouter();
  const { user } = useAuth();
  const canRisk = Boolean(user?.isSuperAdmin) || Boolean(((user?.adminPermissions ?? {}) as Record<string, string>)["crm-risk"]);
  return (
    <div className={`crm-msg ${out ? "out" : "in"}`}>
      <div className="crm-bubble" style={del ? { opacity: 0.85, borderLeft: "3px solid rgba(239,68,68,.55)" } : undefined}>
        {del && (
          <div style={{ marginBottom: 5 }}>
            <span
              title="此讯息已在 WhatsApp 被删除,CRM 仍保留内容 / Deleted on WhatsApp — kept in CRM"
              style={{
                fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 999, whiteSpace: "nowrap",
                color: "#fecaca", background: "rgba(239,68,68,.16)", border: "1px solid rgba(239,68,68,.45)",
              }}
            >
              🚫 已在 WhatsApp 删除 / Deleted{m.deletedSource === "business" ? " · 员工" : m.deletedSource === "customer" ? " · 客户" : ""}
            </span>
          </div>
        )}
        {m.riskFlags && m.riskFlags.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 5 }}>
            {m.riskFlags.map((f, i) => {
              const hot = f.severity === "critical" || f.severity === "high";
              const med = f.severity === "medium";
              const chipStyle: React.CSSProperties = {
                fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 999, whiteSpace: "nowrap",
                color: hot ? "#fecaca" : med ? "#fde68a" : "#e2e8f0",
                background: hot ? "rgba(239,68,68,.18)" : med ? "rgba(245,158,11,.18)" : "rgba(148,163,184,.18)",
                border: `1px solid ${hot ? "rgba(239,68,68,.5)" : med ? "rgba(245,158,11,.5)" : "rgba(148,163,184,.4)"}`,
              };
              return canRisk ? (
                <button
                  key={i}
                  type="button"
                  title={`管理层风险标记 / Risk flag: ${f.label} — 点击在 Risk Monitor 复核`}
                  style={{ ...chipStyle, cursor: "pointer" }}
                  onClick={() => router.push(`/admin/crm?view=risk&category=${f.category}`)}
                >
                  ⚑ {f.label}
                </button>
              ) : (
                <span key={i} title={`管理层风险标记 / Risk flag: ${f.label} — 在 Risk Monitor 复核`} style={chipStyle}>
                  ⚑ {f.label}
                </span>
              );
            })}
          </div>
        )}
        {!out && m.referral && <ReferralCard r={m.referral} />}
        {m.attachments.map((a, i) => {
          const src = mediaSrc(a.url);
          if (a.type === "image")
            return <a key={i} href={src} target="_blank" rel="noreferrer"><img src={src} alt={a.name} className="crm-attach-img" /></a>;
          if (a.type === "audio")
            return <audio key={i} controls preload="metadata" src={src} className="crm-attach-audio" style={{ display: "block", maxWidth: "100%", margin: "3px 0" }} />;
          if (a.type === "video")
            return <video key={i} controls preload="metadata" src={src} className="crm-attach-video" style={{ display: "block", maxWidth: "100%", borderRadius: 8, margin: "3px 0" }} />;
          return <a key={i} href={src} target="_blank" rel="noreferrer" className="crm-attach-doc">📄 {a.name}</a>;
        })}
        {m.attachments.some((a) => a.type === "audio") && m.transcriptStatus === "done" && m.transcript && (
          <p style={{ fontSize: 12, fontStyle: "italic", opacity: 0.85, margin: "4px 0 0", whiteSpace: "pre-wrap", lineHeight: 1.4 }}>
            📝 {m.transcript}
            <span style={{ opacity: 0.7 }}> · 自动转写 beta{m.transcriptLang ? ` · ${m.transcriptLang}` : ""}</span>
          </p>
        )}
        {m.attachments.some((a) => a.type === "audio") && (m.transcriptStatus === "pending" || m.transcriptStatus === "processing") && (
          <p style={{ fontSize: 12, fontStyle: "italic", opacity: 0.6, margin: "4px 0 0" }}>📝 转写中… / Transcribing…</p>
        )}
        {m.body && <p>{m.body}</p>}
        <span className="crm-bubble-time">{timeOf(m.at)}</span>
      </div>
      <div className="crm-msg-sender">
        {m.senderVerified ? (
          <span className="crm-verified">✓ {m.senderName} <span className="crm-muted">· {CHANNEL_LABEL[m.channel]}</span></span>
        ) : (
          <span className="crm-unverified" title="This message was not sent through an authenticated CRM session, so the individual sender cannot be verified.">⚠ Sender Not Verified <span className="crm-muted">· {CHANNEL_LABEL[m.channel] || m.channel}</span></span>
        )}
      </div>
    </div>
  );
}

/**
 * The Facebook / Instagram ad or post the customer tapped to start this chat (Meta Click-to-WhatsApp referral).
 * The link is http(s)-only; the creative thumbnail is https-only (the server also keeps it only on a Meta CDN),
 * loaded without a referrer and hidden if it fails.
 */
function ReferralCard({ r }: { r: CrmWaReferral }) {
  const [thumbOk, setThumbOk] = useState(true);
  const url = httpUrl(r.sourceUrl);
  const httpsOnly = (u: string | null | undefined) => { const h = httpUrl(u); return h && h.startsWith("https:") ? h : null; };
  const thumb = httpsOnly(r.thumbnailUrl) || httpsOnly(r.imageUrl);
  const kind = (r.sourceType || "").toLowerCase() === "post" ? "post" : "ad";
  const where = isInstagramUrl(url) ? "an Instagram" : "a Facebook";
  return (
    <div className="crm-ixs-ref">
      {thumb && thumbOk && <img className="crm-ixs-ref-img" src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setThumbOk(false)} />}
      <div className="crm-ixs-ref-main">
        <span className="crm-ixs-ref-k">📣 From {where} {kind}</span>
        {r.headline && <b className="crm-ixs-ref-h">{r.headline}</b>}
        {r.body && <span className="crm-ixs-ref-b" title={r.body}>{r.body}</span>}
        {url && <a className="crm-ixs-link" href={url} target="_blank" rel="noreferrer noopener">Open {kind} ↗</a>}
      </div>
    </div>
  );
}

function ContextPanel({ thread, onBack, reread, loadNotif, loadList }: { thread: CrmThread; onBack: () => void; reread: () => Promise<void>; loadNotif: () => void; loadList: () => void }) {
  const router = useRouter();
  // Only link to the Leads panel when this viewer can actually open it (matches AdminCrm's allow.leads),
  // else show the lead no. as plain text so there's no dead link for partial-grant admins.
  const { user } = useAuth();
  const canLeads = Boolean(user?.isSuperAdmin) || Boolean(((user?.adminPermissions ?? {}) as Record<string, string>)["crm-leads"]);
  // Generating an AI summary costs money → needs Inbox operate (edit) access; the BE enforces the same (POST).
  const canInboxEdit = canOperate(user, "crm-inbox");
  const c = thread.data;
  const lead = thread.lead;
  const [convStatus, setConvStatus] = useState(c.status);
  const [leadStatus, setLeadStatus] = useState(lead?.status ?? "");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [askLost, setAskLost] = useState(false);
  // Lead source (how the customer found us): the salesperson records it here once they've asked an Unknown lead.
  const [leadSource, setLeadSource] = useState(sourceKey(lead?.source));
  const [srcDetail, setSrcDetail] = useState<string | null>(lead?.sourceDetail ?? null);
  const [srcUrl, setSrcUrl] = useState<string | null>(httpUrl(lead?.sourceUrl));
  const [savingSource, setSavingSource] = useState(false);
  // The panel is reused across conversations: a save that resolves after switching threads must not paint the new one.
  const convIdRef = useRef(c.id);
  // In / out of Leads. Both fields are missing on a server without the feature → none of it shows.
  const known = c.known ?? null;
  const canMove = c.known !== undefined || thread.removedLead !== undefined;
  const [moving, setMoving] = useState<"add" | "existing" | null>(null);
  const [moveErr, setMoveErr] = useState<string | null>(null);
  const [added, setAdded] = useState<{ leadId: number; text: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // The chat can gain, lose or change its lead while it is open. Each copy follows its own value on the server, so a
  // poll never undoes another choice that is still being saved; layout effects, so the previous lead's status or
  // source is never painted on the new one.
  useLayoutEffect(() => { convIdRef.current = c.id; setConvStatus(c.status); }, [c.id, c.status]);
  useLayoutEffect(() => { setLeadStatus(lead?.status ?? ""); }, [c.id, lead?.id, lead?.status]);
  useLayoutEffect(() => {
    setLeadSource(sourceKey(lead?.source)); setSrcDetail(lead?.sourceDetail ?? null); setSrcUrl(httpUrl(lead?.sourceUrl));
  }, [c.id, lead?.id, lead?.source, lead?.sourceDetail, lead?.sourceUrl]);
  useLayoutEffect(() => { setAskLost(false); setMoveErr(null); }, [c.id, lead?.id]);

  const changeConvStatus = async (v: string) => {
    const prev = convStatus;
    setConvStatus(v);
    try { await api.adminCrmUpdateConversation(c.id, { status: v }); void reread(); }
    catch (e) {
      if (convIdRef.current === c.id) setConvStatus(prev);
      alert(e instanceof ApiError ? e.message : "Could not change the conversation status.");
    }
  };
  /** 404 = a colleague took the lead out of Leads meanwhile → show the chat as it is now. */
  const leadGone = (e: unknown) => { if (e instanceof ApiError && e.status === 404) void reread(); };
  // #6 Moving the lead to Lost asks WHY first (same reasons as the Leads panel); other statuses save at once.
  const changeLeadStatus = async (v: string, lost?: { reason: string; note: string }) => {
    if (v === "lost" && !lost) { setAskLost(true); return; }
    const prevStatus = leadStatus;
    setLeadStatus(v);
    try { await api.adminCrmSetConvLeadStatus(c.id, v, lost ? { lostReason: lost.reason, lostNote: lost.note || null } : undefined); loadList(); }
    catch (e) { setLeadStatus(prevStatus); alert(e instanceof ApiError ? e.message : "Could not change the lead status."); leadGone(e); }
  };
  const changeLeadSource = async (v: string) => {
    const convId = c.id;
    const prev = { source: leadSource, detail: srcDetail, url: srcUrl };
    setLeadSource(v); setSavingSource(true);
    try {
      const r = await api.adminCrmSetConvLeadSource(convId, v);
      if (convIdRef.current !== convId) return;
      setLeadSource(sourceKey(r.source)); setSrcDetail(r.sourceDetail ?? null); setSrcUrl(httpUrl(r.sourceUrl));
    } catch (e) {
      if (convIdRef.current !== convId) return;
      setLeadSource(prev.source); setSrcDetail(prev.detail); setSrcUrl(prev.url);
      alert(e instanceof ApiError ? e.message : "Could not change the lead source.");
      leadGone(e);
    } finally { setSavingSource(false); }
  };
  const move = async (what: "add" | "existing") => {
    if (moving) return;
    if (what === "existing" && lead && !confirm(removeLeadConfirm(c.customerName, leadStatus === "won"))) return;
    setMoving(what); setMoveErr(null); setAdded(null);
    try {
      if (what === "add") {
        const r = await api.adminCrmAddConvToLeads(c.id);
        setAdded({ leadId: r.leadId, text: (ADDED_TEXT[r.action] ?? ADDED_TEXT.created)(r.leadNo) });
      } else await removeAsking((together) => api.adminCrmMarkConvExisting(c.id, together));
      await reread(); // still busy until the panel shows the result
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : what === "add" ? "Could not add this chat to Leads." : "Could not mark this as an existing contact.";
      // Another chat was opened meanwhile → this panel is gone, but the person still has to know it did not work.
      if (alive.current) setMoveErr(msg); else alert(`${c.customerName}: ${msg}`);
    } finally { setMoving(null); }
  };
  const srcIsPost = /^(facebook|instagram) post\b/i.test(srcDetail || "");
  const addTask = async () => {
    if (!taskTitle.trim() || busy) return;
    setBusy(true);
    try {
      // A lead that is out of Leads keeps its follow-ups: they are there when it is put back.
      await api.adminCrmCreateTask({ title: taskTitle, dueDate: taskDue || null, leadId: lead?.id ?? thread.removedLead?.id ?? null, conversationId: c.id, assignedEmployeeId: c.assignedEmployeeId, assignedEmployeeName: c.assignedEmployeeName });
      setTaskTitle(""); setTaskDue(""); void reread(); loadNotif();
    } catch (e) { alert(e instanceof ApiError ? e.message : "Could not save the task."); } finally { setBusy(false); }
  };
  const toggleTask = async (id: number, done: boolean) => { try { await api.adminCrmUpdateTask(id, { status: done ? "done" : "open" }); void reread(); loadNotif(); } catch (e) { alert(e instanceof ApiError ? e.message : "Could not save the task."); } };

  return (
    <div className="crm-ctx">
      <button type="button" className="crm-inbox-ctxback crm-btn ghost sm" onClick={onBack}>← Back to chat</button>
      <div className="crm-ctx-head"><span className="crm-avatar">{initials(c.customerName)}</span><div><b>{c.customerName}</b><div className="crm-muted sm">{c.customerPhone || (c as { contactNote?: string | null }).contactNote || "No phone"}</div></div></div>
      <div className="crm-draw-actions">
        {c.customerPhone && <a className="crm-btn ghost sm" href={`https://wa.me/${digits(c.customerPhone)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        {c.customerPhone && <a className="crm-btn ghost sm" href={`tel:${c.customerPhone}`}>📞 Call</a>}
      </div>

      {/* #5 One-click Claude summary of this conversation (cached per conversation; regenerate on demand). */}
      <AiSummaryCard conversationId={c.id} canGenerate={canInboxEdit} canForce={Boolean(user?.isSuperAdmin)} />

      <label className="crm-field"><span>Conversation Status</span>
        <select value={convStatus} disabled={!canInboxEdit} title={canInboxEdit ? undefined : "View-only access"} onChange={(e) => changeConvStatus(e.target.value)}>
          <option value="open">Open</option><option value="pending">Pending</option><option value="closed">Closed</option>
        </select>
      </label>

      {lead && (
        <>
          <div className="crm-sec-title">Lead · {canLeads ? <button type="button" style={LINK_BTN} title="Open full lead" onClick={() => router.push(`/admin/crm?view=leads&lead=${lead.id}`)}>{lead.leadNo}</button> : lead.leadNo}</div>
          {added?.leadId === lead.id && <div className="crm-ixs-ok">✓ {added.text}</div>}
          <label className="crm-field"><span>Lead Status</span>
            <select value={leadStatus} disabled={!canInboxEdit} title={canInboxEdit ? undefined : "View-only access"} onChange={(e) => changeLeadStatus(e.target.value)}>
              {LEAD_STATUS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          {canInboxEdit ? (
            <label className="crm-field"><span>Source</span>
              <select value={leadSource} disabled={savingSource} onChange={(e) => changeLeadSource(e.target.value)}>
                {SOURCE_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                {!SOURCE_OPTIONS.some((s) => s.key === leadSource) && <option value={leadSource}>{titleCase(leadSource)}</option>}
              </select>
            </label>
          ) : (
            <div className="crm-ctx-kv"><span>Source</span><b>{sourceLabel(leadSource)}</b></div>
          )}
          {leadSource === "unknown" && <div className="crm-ixs-hint">⚠ Ask how they found us (Facebook / Google / referral…){canInboxEdit ? ", then set the source above." : "."}</div>}
          {(srcDetail || srcUrl) && (
            <div className="crm-ixs-detail">
              {srcDetail}
              {srcUrl && <>{srcDetail ? " · " : ""}<a className="crm-ixs-link" href={srcUrl} target="_blank" rel="noreferrer noopener">{srcIsPost ? "Open post ↗" : "Open ad ↗"}</a></>}
            </div>
          )}
          <div className="crm-ctx-kv"><span>Owner</span><b>{lead.currentOwnerName || "—"}</b></div>
          <div className="crm-ctx-kv"><span>Est. Value</span><b>{rm(lead.estValue)}</b></div>
          {lead.nextFollowupAt && <div className="crm-ctx-kv"><span>Next Follow-up</span><b>{fmtDay(lead.nextFollowupAt)}</b></div>}
          {canMove && canInboxEdit && (
            <button type="button" className="crm-btn ghost sm crm-ixs-quiet" onClick={() => move("existing")} disabled={moving !== null} title="Not a new enquiry? Take this person out of Leads — the chat stays here">
              {moving === "existing" ? "Removing…" : "Existing contact? Remove from Leads"}
            </button>
          )}
          {moveErr && <div className="crm-err">{moveErr}</div>}
        </>
      )}

      {!lead && canMove && (
        <div className={`crm-ixs-known${known?.needsCheck ? " is-check" : ""}`}>
          <div className="crm-ixs-known-h">{!known ? "Not in Leads" : known.needsCheck && c.status === "closed" ? "Not in Leads · chat closed" : known.needsCheck ? "New or existing? Please check · 待确认" : "Existing contact · 旧客户 — not in Leads"}</div>
          {known && (
            <>
              <div><b>{known.label}</b>{known.detail ? ` · ${known.detail}` : ""}</div>
              <div className="crm-muted sm">
                {known.at && `${known.reason === "marked" ? "Marked" : "Kept out of Leads"} on ${isoDay(known.at)}. `}
                {known.needsCheck && (known.reason === "unclear"
                  ? "If one of their first 5 messages asks for something new within a week, this chat moves to Leads by itself. "
                  : "Is this a new enquiry, or someone you already know? ")}
                {known.needsCheck && c.status !== "closed" && "Not a customer? Set the conversation to Closed."}
              </div>
            </>
          )}
          {thread.removedLead && (
            <div className="crm-muted sm">
              Was lead {canLeads ? <button type="button" style={LINK_BTN} title="Open the removed lead" onClick={() => router.push(`/admin/crm?view=leads&lead=${thread.removedLead!.id}`)}>{thread.removedLead.leadNo}</button> : thread.removedLead.leadNo}{canInboxEdit ? " — adding brings it back with its history." : "."}
            </div>
          )}
          {canInboxEdit && (
            <div className="crm-ixs-known-btns">
              <button type="button" className={`crm-btn ${known?.needsCheck ? "primary" : "ghost"} sm`} onClick={() => move("add")} disabled={moving !== null}>{moving === "add" ? "Adding…" : "＋ Add to Leads"}</button>
              {known?.needsCheck && <button type="button" className="crm-btn ghost sm" onClick={() => move("existing")} disabled={moving !== null}>{moving === "existing" ? "Saving…" : "✓ Existing contact"}</button>}
            </div>
          )}
          {moveErr && <div className="crm-err">{moveErr}</div>}
        </div>
      )}

      {thread.jobs.length > 0 && (
        <>
          <div className="crm-sec-title">Linked OMS Jobs</div>
          <div className="crm-devices">
            {thread.jobs.map((j, i) => <div key={i} className="crm-device"><span className="crm-mono">{j.omsNo}<span className="crm-muted sm"> · {titleCase(j.status)}</span></span><span className="crm-mono">{rm(j.sales)}</span></div>)}
          </div>
        </>
      )}

      {thread.quotations.length > 0 && (
        <>
          <div className="crm-sec-title">Approved Quotations</div>
          <div className="crm-devices">
            {thread.quotations.map((q) => <div key={q.id} className="crm-device"><span>{q.title}<span className="crm-muted sm"> · {titleCase(q.status)}</span></span><span className="crm-mono">{q.price != null ? rm(q.price) : "—"}</span></div>)}
          </div>
        </>
      )}

      <div className="crm-sec-title">Follow-up Tasks</div>
      <div className="crm-tasklist">
        {thread.tasks.length === 0 ? <span className="crm-muted sm">No tasks.</span> : thread.tasks.map((t) => (
          <label key={t.id} className={`crm-task${t.status === "done" ? " is-done" : ""}`}>
            <input type="checkbox" checked={t.status === "done"} disabled={!canInboxEdit} onChange={(e) => toggleTask(t.id, e.target.checked)} />
            <span className="crm-task-main"><b>{t.title}</b>{t.dueDate && <span className="crm-muted sm"> · due {t.dueDate}</span>}</span>
          </label>
        ))}
      </div>
      {canInboxEdit && (
        <div className="crm-task-add">
          <input className="crm-search" style={{ flex: 1, minWidth: 0 }} placeholder="New follow-up task…" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
          <input type="date" className="crm-select" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
          <button type="button" className="crm-btn primary sm" onClick={addTask} disabled={busy || !taskTitle.trim()}>Add</button>
        </div>
      )}
      {askLost && lead && (
        <LostReasonModal
          leadLabel={`${lead.leadNo} · ${c.customerName}`}
          onCancel={() => setAskLost(false)}
          onConfirm={async (reason, note) => { setAskLost(false); await changeLeadStatus("lost", { reason, note }); }}
        />
      )}
    </div>
  );
}

export { STATUS_DOT };
