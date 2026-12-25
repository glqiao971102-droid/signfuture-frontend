"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmInboxList, type CrmThread, type CrmChatMessage, type CrmNotifications } from "@/lib/api";

const LEAD_STATUS = [
  { key: "new", label: "New" }, { key: "contacted", label: "Contacted" }, { key: "quoted", label: "Quoted" },
  { key: "negotiating", label: "Negotiating" }, { key: "won", label: "Won" }, { key: "lost", label: "Lost" }, { key: "on_hold", label: "On Hold" },
];
const CHANNEL_LABEL: Record<string, string> = { crm_app: "via CRM", whatsapp_app: "via WhatsApp App", linked_device: "via Linked Device", system: "system" };
const STATUS_DOT: Record<string, string> = { new: "#38bdf8", contacted: "#3b82f6", quoted: "#f59e0b", negotiating: "#a855f7", won: "#22c55e", lost: "#ef4444", on_hold: "#94a3b8" };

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
    api.adminCrmConversations({ status: status || undefined, search: search || undefined })
      .then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [status, search]);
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

  const afterSend = (t: CrmThread) => { setThread(t); loadList(); };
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
            <ThreadView thread={thread} onBack={() => { setSelected(null); setThread(null); }} onDetails={() => setMobileCtx(true)} onSent={afterSend} onRefresh={() => openThread(selected)} loadNotif={loadNotif} />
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

function ThreadView({ thread, onBack, onDetails, onSent, onRefresh, loadNotif }: { thread: CrmThread; onBack: () => void; onDetails: () => void; onSent: (t: CrmThread) => void; onRefresh: () => void; loadNotif: () => void }) {
  const c = thread.data;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  useEffect(() => { scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight); }, [thread.messages.length]);

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      const r = await api.adminCrmSendMessage(c.id, t);
      setText("");
      onSent({ ...thread, messages: [...thread.messages, r.message], data: r.conversation });
    } catch (e) { alert(e instanceof ApiError ? e.message : "Send failed."); } finally { setSending(false); }
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { const r = await api.adminCrmUploadAttachment(c.id, f); onSent({ ...thread, messages: [...thread.messages, r.message], data: r.conversation }); }
    catch (err) { alert(err instanceof ApiError ? err.message : "Upload failed."); }
    finally { if (fileRef.current) fileRef.current.value = ""; }
  };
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

      <div className="crm-thread-msgs" ref={scrollRef}>
        {thread.messages.map((m) => <Bubble key={m.id} m={m} />)}
      </div>

      <div className="crm-composer">
        <input ref={fileRef} type="file" hidden onChange={onFile} accept="image/*,.pdf,.doc,.docx,.xls,.xlsx" />
        <button type="button" className="crm-btn ghost sm" onClick={() => fileRef.current?.click()} title="Attach image or document">📎</button>
        <input className="crm-composer-input" placeholder="Type a reply… (sent as you, via CRM)" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button type="button" className="crm-btn primary sm" onClick={send} disabled={sending || !text.trim()}>{sending ? "…" : "Send"}</button>
      </div>
    </>
  );
}

function Bubble({ m }: { m: CrmChatMessage }) {
  const out = m.direction === "outbound";
  return (
    <div className={`crm-msg ${out ? "out" : "in"}`}>
      <div className="crm-bubble">
        {m.attachments.map((a, i) => (
          a.type === "image"
            ? <a key={i} href={a.url} target="_blank" rel="noreferrer"><img src={a.url} alt={a.name} className="crm-attach-img" /></a>
            : <a key={i} href={a.url} target="_blank" rel="noreferrer" className="crm-attach-doc">📄 {a.name}</a>
        ))}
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
