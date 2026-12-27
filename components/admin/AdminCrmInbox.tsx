"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, API_BASE, type CrmInboxList, type CrmThread, type CrmChatMessage, type CrmNotifications } from "@/lib/api";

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
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");

export default function InboxPanel() {
  const [list, setList] = useState<CrmInboxList | null>(null);
  const [notif, setNotif] = useState<CrmNotifications | null>(null);
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState(""); // "" = All salespeople, "unassigned", or an employee id
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [thread, setThread] = useState<CrmThread | null>(null);
  const [mobileCtx, setMobileCtx] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  // Demo seed shows on localhost only (its endpoint isn't exposed in production).
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  const loadList = useCallback(() => {
    api.adminCrmConversations({ status: status || undefined, search: search || undefined, owner: owner || undefined })
      .then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [status, owner, search]);
  const loadNotif = useCallback(() => { api.adminCrmNotifications().then(setNotif).catch(() => {}); }, []);
  useEffect(() => { const t = setTimeout(loadList, 150); return () => clearTimeout(t); }, [loadList]);
  useEffect(() => loadNotif(), [loadNotif]);

  const openThread = useCallback((id: number) => {
    setSelected(id); setThread(null);
    api.adminCrmThread(id).then((t) => {
      setThread(t);
      if (t.data.unreadCount > 0) api.adminCrmMarkRead(id).then(() => { loadList(); loadNotif(); }).catch(() => {});
    }).catch(() => {});
  }, [loadList, loadNotif]);

  // Quietly refresh the open thread in place (no "Loading…" flash, no scroll jump):
  // only swap state when a new message actually arrived, and mark-as-read if the
  // customer messaged while we're looking at it.
  const selectedRef = useRef<number | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  const pollThread = useCallback((id: number) => {
    api.adminCrmThread(id).then((t) => {
      setThread((prev) => {
        if (prev && prev.data.id === t.data.id && prev.messages.length === t.messages.length &&
            prev.messages[prev.messages.length - 1]?.id === t.messages[t.messages.length - 1]?.id) return prev;
        return t;
      });
      if (t.data.unreadCount > 0) api.adminCrmMarkRead(id).then(() => { loadList(); loadNotif(); }).catch(() => {});
    }).catch(() => {});
  }, [loadList, loadNotif]);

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

  if (err) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  const s = list.summary;

  return (
    <div className="crm-inbox-wrap">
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
              <div className="crm-draw-empty">No conversations yet.{isLocal && <><br /><button type="button" className="crm-btn ghost sm" style={{ marginTop: 10 }} onClick={seed} disabled={seeding}>{seeding ? "Seeding…" : "Seed Demo Conversations"}</button></>}</div>
            ) : list.data.map((c) => (
              <button key={c.id} type="button" className={`crm-convo${selected === c.id ? " is-active" : ""}`} onClick={() => openThread(c.id)}>
                <span className="crm-avatar">{initials(c.customerName)}</span>
                <span className="crm-convo-main">
                  <span className="crm-convo-top"><b>{c.customerName}</b><span className="crm-convo-time">{c.lastMessageAt ? dayOf(c.lastMessageAt) : ""}</span></span>
                  <span className="crm-convo-prev">{c.lastMessageDirection === "outbound" ? "↩ " : ""}{c.lastMessagePreview || "No messages"}</span>
                  <span style={{ fontSize: 10, color: c.ownerName ? "#60a5fa" : "#64748b", marginTop: 2 }}>👤 {c.ownerName || "未分配 Unassigned"}</span>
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
            <ThreadView thread={thread} onBack={() => { setSelected(null); setThread(null); }} onDetails={() => setMobileCtx(true)} onRefresh={() => openThread(selected)} loadNotif={loadNotif} />
          )}
        </div>

        {/* CONTEXT */}
        <div className="crm-inbox-ctx">
          {thread && <ContextPanel thread={thread} onBack={() => setMobileCtx(false)} onRefresh={() => openThread(selected!)} loadNotif={loadNotif} loadList={loadList} />}
        </div>
      </div>
    </div>
  );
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
          <b>{c.customerName}</b>
          <span className="crm-muted sm">{c.customerPhone || "No phone"}{thread.number ? ` · ${thread.number.phoneNumber}` : ""}</span>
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
  return (
    <div className={`crm-msg ${out ? "out" : "in"}`}>
      <div className="crm-bubble">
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

function ContextPanel({ thread, onBack, onRefresh, loadNotif, loadList }: { thread: CrmThread; onBack: () => void; onRefresh: () => void; loadNotif: () => void; loadList: () => void }) {
  const c = thread.data;
  const lead = thread.lead;
  const [convStatus, setConvStatus] = useState(c.status);
  const [leadStatus, setLeadStatus] = useState(lead?.status ?? "");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { setConvStatus(thread.data.status); setLeadStatus(thread.lead?.status ?? ""); }, [thread]);

  const changeConvStatus = async (v: string) => { setConvStatus(v); try { await api.adminCrmUpdateConversation(c.id, { status: v }); loadList(); } catch { /* ignore */ } };
  const changeLeadStatus = async (v: string) => { setLeadStatus(v); try { await api.adminCrmSetConvLeadStatus(c.id, v); loadList(); } catch { /* ignore */ } };
  const addTask = async () => {
    if (!taskTitle.trim() || busy) return;
    setBusy(true);
    try {
      await api.adminCrmCreateTask({ title: taskTitle, dueDate: taskDue || null, leadId: lead?.id ?? null, conversationId: c.id, assignedEmployeeId: c.assignedEmployeeId, assignedEmployeeName: c.assignedEmployeeName });
      setTaskTitle(""); setTaskDue(""); onRefresh(); loadNotif();
    } catch { /* ignore */ } finally { setBusy(false); }
  };
  const toggleTask = async (id: number, done: boolean) => { try { await api.adminCrmUpdateTask(id, { status: done ? "done" : "open" }); onRefresh(); loadNotif(); } catch { /* ignore */ } };

  return (
    <div className="crm-ctx">
      <button type="button" className="crm-inbox-ctxback crm-btn ghost sm" onClick={onBack}>← Back to chat</button>
      <div className="crm-ctx-head"><span className="crm-avatar">{initials(c.customerName)}</span><div><b>{c.customerName}</b><div className="crm-muted sm">{c.customerPhone || "No phone"}</div></div></div>
      <div className="crm-draw-actions">
        {c.customerPhone && <a className="crm-btn ghost sm" href={`https://wa.me/${digits(c.customerPhone)}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        {c.customerPhone && <a className="crm-btn ghost sm" href={`tel:${c.customerPhone}`}>📞 Call</a>}
      </div>

      <label className="crm-field"><span>Conversation Status</span>
        <select value={convStatus} onChange={(e) => changeConvStatus(e.target.value)}>
          <option value="open">Open</option><option value="pending">Pending</option><option value="closed">Closed</option>
        </select>
      </label>

      {lead && (
        <>
          <div className="crm-sec-title">Lead · {lead.leadNo}</div>
          <label className="crm-field"><span>Lead Status</span>
            <select value={leadStatus} onChange={(e) => changeLeadStatus(e.target.value)}>
              {LEAD_STATUS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <div className="crm-ctx-kv"><span>Owner</span><b>{lead.currentOwnerName || "—"}</b></div>
          <div className="crm-ctx-kv"><span>Est. Value</span><b>{rm(lead.estValue)}</b></div>
          {lead.nextFollowupAt && <div className="crm-ctx-kv"><span>Next Follow-up</span><b>{lead.nextFollowupAt}</b></div>}
        </>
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
            <input type="checkbox" checked={t.status === "done"} onChange={(e) => toggleTask(t.id, e.target.checked)} />
            <span className="crm-task-main"><b>{t.title}</b>{t.dueDate && <span className="crm-muted sm"> · due {t.dueDate}</span>}</span>
          </label>
        ))}
      </div>
      <div className="crm-task-add">
        <input className="crm-search" style={{ flex: 1, minWidth: 0 }} placeholder="New follow-up task…" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
        <input type="date" className="crm-select" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
        <button type="button" className="crm-btn primary sm" onClick={addTask} disabled={busy || !taskTitle.trim()}>Add</button>
      </div>
    </div>
  );
}

export { STATUS_DOT };
