"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { api, ApiError, API_BASE, type CrmConversationRow, type CrmEmployee, type CrmInboxList, type CrmLeadEvent, type CrmThread, type CrmChatMessage, type CrmKnown, type CrmNotifications, type CrmGupshupBalance, type CrmWaReferral } from "@/lib/api";
import { canOpen, canOperate } from "@/lib/adminPerms";
import { AiSummaryCard, myDateTime } from "./AdminCrmAiSummary";
import { Icon, type IconName } from "./AdminCrmIcons";
import { eventLabel, removeAsking, removeLeadConfirm } from "./AdminCrmLeads";
import { LostReasonModal } from "./AdminCrmLostReason";
import { VoiceNote } from "./AdminCrmVoiceNote";
import css from "./AdminCrmInbox.module.css";

const LEAD_STATUS = [
  { key: "new", label: "New" }, { key: "contacted", label: "Contacted" }, { key: "quoted", label: "Quoted" },
  { key: "negotiating", label: "Negotiating" }, { key: "won", label: "Won" }, { key: "lost", label: "Lost" }, { key: "on_hold", label: "On Hold" },
];
const CHAT_STATUS = [{ key: "open", label: "Open" }, { key: "pending", label: "Pending" }, { key: "closed", label: "Closed" }];
const CHANNEL_LABEL: Record<string, string> = { crm_app: "via CRM", whatsapp_app: "via WhatsApp", linked_device: "via Linked Device", system: "system" };
const STATUS_DOT: Record<string, string> = { new: "#38bdf8", contacted: "#3b82f6", quoted: "#f59e0b", negotiating: "#a855f7", won: "#22c55e", lost: "#ef4444", on_hold: "#94a3b8" };
// Live auto-refresh interval (ms): the Inbox re-polls the conversation list, the unread
// counts, and the open thread on its own so new WhatsApp messages (and phone-app replies
// synced via Meta echoes) appear without a manual refresh. Paused while the tab is hidden.
const POLL_MS = 6000;


const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");
const rm = (v: number | null | undefined) => (v == null ? "—" : `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const digits = (p: string | null) => (p || "").replace(/[^\d]/g, "");
/** A Malaysian mobile number in groups, "+60 12 345 6789"; any other number as it is. */
const phoneText = (p: string) => { const m = digits(p).match(/^60(1\d)(\d{3,4})(\d{4})$/); return m ? `+60 ${m[1]} ${m[2]} ${m[3]}` : p; };
const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" }) : "");
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short" }) : "");
const dayKey = (iso: string | null | undefined) => (iso ? new Date(iso).toDateString() : "");
/** In the list: the time for today, else the day. */
const whenOf = (iso: string | null) => (dayKey(iso) === new Date().toDateString() ? timeOf(iso) : dayOf(iso));
/** Between the messages: "30 December", with the year when it is not this one. */
const longDay = (iso: string) => { const d = new Date(iso); return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }); };
// A date-only value ("YYYY-MM-DD") → "30 Dec 2026". Parse as LOCAL midnight (no 'Z') so it never shifts a day; fall back to the raw string if unparseable.
const fmtDay = (d: string | null) => { if (!d) return "—"; const dt = new Date(`${d}T00:00`); return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }); };
const isoDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }) : "");
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
/** The number, or what the server says instead of one (a customer whose WhatsApp shows a username only). */
const contactOf = (c: CrmConversationRow) => (c.customerPhone ? phoneText(c.customerPhone) : (c as { contactNote?: string | null }).contactNote || "No phone");

/** How the server writes a message without words → what to show for it. */
const KINDS: Record<string, { icon: IconName; label: string }> = {
  "🎤 Voice message": { icon: "mic", label: "Voice message" }, "📷 Photo": { icon: "image", label: "Photo" },
  "🎞 Video": { icon: "video", label: "Video" }, "📎 File": { icon: "file", label: "File" },
};
/** "[reaction]", "[sticker]", "[location]"… = a kind of WhatsApp message that has no text of its own. */
const otherKind = (s: string | null) => { const m = (s || "").trim().match(/^\[([a-z_]+)\]$/i); return m ? titleCase(m[1]) : null; };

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
  { key: "", label: "All chats" }, { key: "leads", label: "Leads · 新客户" },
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

const FACES = ["#4c6777", "#454f7a", "#5a4f85", "#2c7c86", "#2f6493", "#6a5570", "#3f6f5c"];
function Face({ c, big, stage }: { c: CrmConversationRow; big?: boolean; stage?: boolean }) {
  return (
    <span className={cx(css.face, big && css.big)} style={{ background: FACES[c.id % FACES.length] }}>
      {initials(c.customerName)}
      {stage && c.leadStatus && <span className={css.stage} style={{ background: STATUS_DOT[c.leadStatus] ?? "#64748b" }} title={`Lead: ${titleCase(c.leadStatus)}`} />}
    </span>
  );
}

function Pick({ children, className, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <span className={cx(css.pick, className)}><select {...rest}>{children}</select><Icon name="chevron" size={16} /></span>;
}

/** A square button that opens a small menu; closes on a choice, a click elsewhere, or Esc. */
function Pop({ icon, label, isSet, children }: { icon: IconName; label: string; isSet?: boolean; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className={css.pop} ref={box}>
      <button type="button" className={cx(css.square, isSet && css.isSet)} aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}><Icon name={icon} /></button>
      {open && <div className={css.menu}>{children(() => setOpen(false))}</div>}
    </div>
  );
}
function Tick({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={css.tick} aria-pressed={on} onClick={onClick}>{on && <Icon name="check" size={16} />}{children}</button>;
}

/** WhatsApp counts as connected while messages keep coming in (in or out, the last 24 hours) and this page can reach the server. */
function WhatsAppState({ lastAt, failing }: { lastAt: string | null; failing: boolean }) {
  const live = !failing && lastAt != null && Date.now() - new Date(lastAt).getTime() < 24 * 3600 * 1000;
  return (
    <span className={cx(css.wire, !live && css.isOff)} title={live ? `Last message ${myDateTime(lastAt)}. New messages appear here by themselves · 新消息会自动出现，不用刷新` : undefined}>
      <Icon name="whatsapp" size={19} /><span className={css.lamp} />
      {failing ? "Not updating — trying again" : live ? "WhatsApp Connected" : lastAt ? `No WhatsApp message since ${dayOf(lastAt)}` : "No WhatsApp messages yet"}
    </span>
  );
}

// Gupshup wallet: every WhatsApp message is billed from a prepaid USD wallet (1 credit = 1 USD).
// Refresh cadence is slow on purpose — the BE caches 60s and Gupshup rate-limits.
const BALANCE_POLL_MS = 60_000;
const BALANCE_LOW = 10; // amber at/below
const BALANCE_CRITICAL = 5; // red at/below (Gupshup's own low-balance email fires at $5)

function GupshupBalance() {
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

  const label = <><Icon name="wallet" size={17} />Gupshup 剩余</>;
  if (!b) return <span className={css.stat}>{label}<small>读取中…</small></span>;
  if (!b.configured) return <span className={css.stat} title="需在后端 .env 填 GUPSHUP_APP_ID + GUPSHUP_WALLET_TOKEN">{label}<small>未设置</small></span>;
  const again = <button type="button" className={css.mini} onClick={() => load(true)} disabled={busy} aria-label="Refresh balance" title="Refresh balance · 刷新余额"><Icon name="refresh" size={15} /></button>;
  if (!b.ok || b.balance == null) return <span className={css.stat}>{label}<span className={css.low}>读取失败 · {b.error || "unknown error"}</span>{again}</span>;

  const bal = b.balance;
  const fmt = bal.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const more = [
    `≈ ${b.currency || "USD"} ${fmt}`,
    b.overDraftLimit ? `透支额度 ${b.overDraftLimit}` : "",
    b.fetchedAt ? `更新于 ${timeOf(b.fetchedAt)}` : "",
  ].filter(Boolean).join(" · ");
  return (
    <span className={cx(css.stat, bal <= BALANCE_CRITICAL ? css.isBad : bal <= BALANCE_LOW ? css.isLow : css.isGood)} title={more}>
      {label}<b>{fmt}</b><small>credits</small>
      {bal <= BALANCE_CRITICAL ? <span className={css.bad}>余额偏低，请尽快充值</span> : bal <= BALANCE_LOW ? <span className={css.low}>余额不多了</span> : null}
      {again}
    </span>
  );
}

const SORTS = [{ key: "new", label: "Newest first · 最新" }, { key: "unread", label: "Unread first · 未读先" }, { key: "wait", label: "Waiting longest · 等最久" }];
/** The customer wrote last and the chat is not closed. */
const waitsForUs = (c: CrmConversationRow) => c.lastMessageDirection === "inbound" && c.status !== "closed";

export default function InboxPanel({ search: wordSearch }: { search: React.ReactNode }) {
  const { user } = useAuth();
  const [list, setList] = useState<CrmInboxList | null>(null);
  const [notif, setNotif] = useState<CrmNotifications | null>(null);
  const [status, setStatus] = useState("");
  const [owner, setOwner] = useState(""); // "" = All salespeople, "unassigned", or an employee id
  const [type, setType] = useState(""); // "" = all chats, or a TYPE_OPTIONS key
  const [search, setSearch] = useState("");
  // Applied here, on the chats the server sent.
  const [unread, setUnread] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [stage, setStage] = useState(""); // a lead status
  const [sort, setSort] = useState("new");
  const [selected, setSelected] = useState<number | null>(null);
  const [thread, setThread] = useState<CrmThread | null>(null);
  const [mobileCtx, setMobileCtx] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const isLocal = useIsLocal();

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

  // The newest message of any chat, whatever the filters (a filtered list may leave it out).
  const lastAt = useRef<string | null>(null);
  for (const c of list?.data ?? []) if (c.lastMessageAt && (!lastAt.current || new Date(c.lastMessageAt) > new Date(lastAt.current))) lastAt.current = c.lastMessageAt;

  const rows = useMemo(() => {
    // The open chat stays in "Unread" although opening it has just marked it read.
    const r = (list?.data ?? []).filter((c) => (!unread || c.unreadCount > 0 || c.id === selected) && (!waiting || waitsForUs(c)) && (!stage || c.leadStatus === stage));
    if (sort === "unread") return [...r].sort((a, b) => Number(b.unreadCount > 0) - Number(a.unreadCount > 0));
    if (sort === "wait") return [...r].sort((a, b) => Number(waitsForUs(b)) - Number(waitsForUs(a)) || (waitsForUs(a) ? +new Date(a.lastMessageAt ?? 0) - +new Date(b.lastMessageAt ?? 0) : 0));
    return r;
  }, [list, unread, waiting, stage, sort, selected]);

  // Once the Inbox is up, a poll that fails only shows its error on top: the open chat and a half-typed task stay.
  if (err && !list) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  const s = list.summary;
  const filtered = Boolean(status || owner || search || unread || waiting || stage);
  const showAll = () => { setStatus(""); setUnread(false); if (type === "check") setType(""); };
  const clearAll = () => { setStatus(""); setOwner(""); setType(""); setSearch(""); setUnread(false); setWaiting(false); setStage(""); };
  // The count covers every chat, so the pill clears the other filters: the list then shows exactly that many.
  const toggleCheck = () => { const on = type === "check"; clearAll(); if (!on) setType("check"); };
  const setChatStatus = async (id: number, v: string) => {
    try { await api.adminCrmUpdateConversation(id, { status: v }); void reread(id); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Could not change the conversation status."); }
  };
  const tasks = notif?.summary;

  return (
    <div className={cx(css.root, selected != null && css.inChat)}>
      <header className={css.head}>
        <div><h1>Inbox</h1><p>Manage customer conversations</p></div>
        <div className={css.headInfo}>
          <WhatsAppState lastAt={lastAt.current} failing={err != null} />
          <GupshupBalance />
          {tasks && tasks.openTasks > 0 && (
            <button type="button" className={css.stat} onClick={() => router.push("/admin/crm?view=tasks")} title="Open the follow-up tasks">
              <Icon name="tasks" size={17} /><span><b>{tasks.openTasks}</b> open task{tasks.openTasks === 1 ? "" : "s"}{tasks.overdueTasks > 0 && <span className={css.bad}> · {tasks.overdueTasks} overdue</span>}{tasks.dueToday > 0 && <> · {tasks.dueToday} due today</>}</span>
            </button>
          )}
        </div>
      </header>

      <div className={css.filters}>
        <div className={css.pills}>
          <button type="button" className={cx(css.pill, !status && !unread && type !== "check" && css.isOn)} onClick={showAll}>All conversations <span className={css.count}>{s.total}</span></button>
          <button type="button" className={cx(css.pill, unread && css.isOn)} aria-pressed={unread} onClick={() => setUnread(!unread)}><span className={css.lamp} />Unread <span className={css.count}>{s.unread}</span></button>
          {CHAT_STATUS.map((st) => <button key={st.key} type="button" className={cx(css.pill, status === st.key && css.isOn)} aria-pressed={status === st.key} onClick={() => setStatus(status === st.key ? "" : st.key)}>{st.label}</button>)}
          {s.toCheck != null && (s.toCheck > 0 || type === "check") && (
            <button
              type="button"
              className={cx(css.pill, css.warn, type === "check" && css.isOn)}
              aria-pressed={type === "check"}
              onClick={toggleCheck}
              title={type === "check" ? "Show all chats again" : "Not in Leads yet: we may already know these people, or they haven't said what they want. New or existing?"}
            >
              To check · 待确认 <span className={css.count}>{s.toCheck}</span>
            </button>
          )}
        </div>
        <div className={css.tools}>
          {/* Missing count = a server that can't tell new from existing yet → no filter that would do nothing. */}
          {s.toCheck != null && (
            <Pick value={type} onChange={(e) => setType(e.target.value)} aria-label="New enquiries or existing contacts" title="新客户 / 旧客户 · New enquiries or existing contacts">
              {TYPE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </Pick>
          )}
          <Pick value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Salesperson" title="按业务员筛选 · Filter by salesperson">
            <option value="">All assignees</option>
            {list.employees.filter((e) => e.id != null).map((e) => <option key={e.id} value={String(e.id)}>{e.name}</option>)}
            <option value="unassigned">Unassigned · 未分配</option>
          </Pick>
          <Pop icon="funnel" label="More filters · 更多筛选" isSet={waiting || Boolean(stage)}>
            {(close) => (
              <>
                <Tick on={waiting} onClick={() => setWaiting(!waiting)}>Waiting for our reply · 等我们回复</Tick>
                <hr />
                <div className={css.menuTitle}>Lead status</div>
                <Tick on={!stage} onClick={() => setStage("")}>Any</Tick>
                {LEAD_STATUS.map((o) => <Tick key={o.key} on={stage === o.key} onClick={() => setStage(o.key)}>{o.label}</Tick>)}
                <hr />
                <button type="button" onClick={() => { clearAll(); close(); }}><Icon name="refresh" size={16} />Clear all filters · 全部清除</button>
              </>
            )}
          </Pop>
          <div className={cx(css.search, css.topSearch)}><Icon name="search" />{wordSearch}</div>
        </div>
      </div>

      {err && <div className="crm-err" style={{ margin: 0 }}>{err}</div>}

      <div className={cx(css.panel, selected != null && css.hasChat, mobileCtx && css.showSide)}>
        <section className={css.list} aria-label="Conversations">
          <div className={css.listHead}>
            <div className={css.search}><Icon name="search" /><input placeholder="Search customer or phone…" aria-label="Search customer or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <Pop icon="sliders" label="Sort · 排序" isSet={sort !== "new"}>
              {(close) => <><div className={css.menuTitle}>Sort by · 排序</div>{SORTS.map((o) => <Tick key={o.key} on={sort === o.key} onClick={() => { setSort(o.key); close(); }}>{o.label}</Tick>)}</>}
            </Pop>
          </div>
          <div className={css.scroll}>
            {rows.length === 0 ? (
              <div className={css.empty}>
                {filtered ? "No chats match the search / filters above." : TYPE_EMPTY[type] ?? "No conversations yet."}
                {filtered && <><br /><button type="button" className={css.btn} style={{ marginTop: 12 }} onClick={clearAll}>Clear all filters</button></>}
                {isLocal && !type && !filtered && <><br /><button type="button" className={css.btn} style={{ marginTop: 12 }} onClick={seed} disabled={seeding}>{seeding ? "Seeding…" : "Seed Demo Conversations"}</button></>}
              </div>
            ) : rows.map((c) => <Row key={c.id} c={c} on={selected === c.id} onOpen={() => openThread(c.id)} />)}
          </div>
        </section>

        <section className={css.chat} aria-label="Chat">
          {selected == null ? <div className={css.empty}>Select a conversation to view the chat.</div>
            : !thread ? <div className={css.empty}>Loading…</div>
            : <ThreadView thread={thread} onBack={closeThread} onDetails={() => setMobileCtx(true)} onRefresh={() => openThread(selected)} onStatus={(v) => setChatStatus(thread.data.id, v)} loadNotif={loadNotif} />}
        </section>

        <aside className={css.side} aria-label="Customer">
          {thread ? <ContextPanel thread={thread} employees={list.employees} onBack={() => setMobileCtx(false)} onRefresh={() => openThread(thread.data.id)} onStatus={(v) => setChatStatus(thread.data.id, v)} reread={() => reread(thread.data.id)} loadNotif={loadNotif} loadList={loadList} canEdit={canOperate(user, "crm-inbox")} /> : <div className={css.empty}>The customer&apos;s details show here.</div>}
        </aside>
      </div>
    </div>
  );
}

/** Demo helpers show on localhost only (their endpoints aren't exposed in production). */
function useIsLocal() {
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);
  return isLocal;
}

/** What can change on the server without a new message: the chat's status, its lead (added, removed, edited), its label and its tasks. */
const detailsKey = (t: CrmThread) => JSON.stringify([t.data.status, t.lead, t.data.known ?? null, t.removedLead ?? null, t.tasks]);

/** Shown when the chat is not in Leads because we (may) already know the number. */
function KnownTag({ known }: { known?: CrmKnown | null }) {
  if (!known) return null;
  return <span className={cx(css.tag, known.needsCheck && css.isCheck)} title={[known.label, known.detail].filter(Boolean).join(" — ")}>{known.needsCheck ? "To check" : "Existing"}</span>;
}

function Row({ c, on, onOpen }: { c: CrmConversationRow; on: boolean; onOpen: () => void }) {
  const text = c.lastMessagePreview || "No messages";
  const kind = KINDS[text];
  const other = otherKind(text);
  const ours = c.lastMessageDirection === "outbound" ? "↩ " : "";
  return (
    <button type="button" className={cx(css.row, on && css.isOn, c.unreadCount > 0 && css.isNew)} aria-current={on || undefined} onClick={onOpen}>
      <Face c={c} stage />
      <span className={css.rowMain}>
        <span className={css.rowTop}><b>{c.customerName}</b><time>{c.lastMessageAt ? whenOf(c.lastMessageAt) : ""}</time></span>
        {kind ? <span className={css.kind}>{ours}<Icon name={kind.icon} size={16} />{kind.label}</span>
          : other ? <span className={css.kind}>{ours}<span className={css.tag}>{other}</span></span>
          : <span className={css.rowText}>{ours}{text}</span>}
        <KnownTag known={c.known} />
        <span className={css.rowFoot}>
          <span className={css.rowTags}>
            <span className={css.via}><Icon name="whatsapp" size={16} />WhatsApp</span>
            {(c.ownerName || !c.known) && <span className={css.who} title="Salesperson · 业务员">{c.ownerName || "Unassigned 未分配"}</span>}
          </span>
          {c.unreadCount > 0 && <span className={css.unread} aria-label={`${c.unreadCount} unread`}>{c.unreadCount}</span>}
        </span>
      </span>
    </button>
  );
}

function ContactButtons({ phone }: { phone: string | null }) {
  if (!phone) return null;
  return (
    <>
      <a className={css.btn} href={`tel:${phone}`} aria-label="Call" title="Call"><Icon name="phone" size={17} /><span>Call</span></a>
      <a className={css.btn} href={`https://wa.me/${digits(phone)}`} target="_blank" rel="noreferrer" aria-label="WhatsApp" title="Open in WhatsApp"><Icon name="whatsapp" size={19} className={css.wa} /><span>WhatsApp</span></a>
    </>
  );
}

/** "⋯" of a chat, in the chat's heading and in the customer's. */
function MoreMenu({ thread, onRefresh, onStatus, onSimulate }: { thread: CrmThread; onRefresh: () => void; onStatus: (v: string) => void; onSimulate?: () => void }) {
  const router = useRouter();
  const { user } = useAuth();
  const c = thread.data;
  const lead = thread.lead;
  return (
    <Pop icon="dots" label="More · 更多">
      {(close) => {
        const item = (icon: IconName, label: string, run: () => void) => <button key={label} type="button" onClick={() => { close(); run(); }}><Icon name={icon} size={17} />{label}</button>;
        return (
          <>
            {lead && canOpen(user, "crm-leads") && item("card", `Open lead ${lead.leadNo}`, () => router.push(`/admin/crm?view=leads&lead=${lead.id}`))}
            {c.customerPhone && item("note", "Copy phone number", () => { void navigator.clipboard?.writeText(c.customerPhone!); })}
            {canOperate(user, "crm-inbox") && CHAT_STATUS.filter((o) => o.key !== c.status).map((o) => item("check", `Mark as ${o.label}`, () => onStatus(o.key)))}
            {item("refresh", "Load this chat again", onRefresh)}
            {onSimulate && item("mic", "Simulate incoming (localhost)", onSimulate)}
          </>
        );
      }}
    </Pop>
  );
}

function ThreadView({ thread, onBack, onDetails, onRefresh, onStatus, loadNotif }: { thread: CrmThread; onBack: () => void; onDetails: () => void; onRefresh: () => void; onStatus: (v: string) => void; loadNotif: () => void }) {
  const c = thread.data;
  const scrollRef = useRef<HTMLDivElement>(null);
  const isLocal = useIsLocal();

  // Track whether the user is parked at the bottom. New live messages scroll into view
  // only when they already were — if they scrolled up to read history, don't yank them.
  const atBottomRef = useRef(true);
  const onScroll = () => {
    const el = scrollRef.current; if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };
  const toBottom = useCallback(() => { if (atBottomRef.current) scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight); }, []);
  // Switching to a different conversation always lands at the newest message.
  useEffect(() => { atBottomRef.current = true; toBottom(); }, [thread.data.id, toBottom]);
  useEffect(toBottom, [thread.messages.length, toBottom]);
  // Less room (a longer reply being typed, a smaller window) must not hide the newest message.
  useEffect(() => { const el = scrollRef.current; if (!el) return; const room = new ResizeObserver(toBottom); room.observe(el); return () => room.disconnect(); }, [toBottom]);

  // "Simulate incoming" is a localhost-only demo helper (records an inbound row).
  const simulate = async () => { try { await api.adminCrmSimulateInbound(c.id); onRefresh(); loadNotif(); } catch { /* ignore */ } };

  return (
    <>
      <div className={css.chatHead}>
        <button type="button" className={cx(css.square, css.backBtn)} onClick={onBack} aria-label="Back to the list"><Icon name="back" /></button>
        <Face c={c} big />
        <div className={css.title}>
          <h2>{c.customerName}</h2>
          <div>
            <span>{contactOf(c)}</span>·
            <span className={css.waChip} title={thread.number ? `Our number: ${thread.number.phoneNumber}` : undefined}><Icon name="whatsapp" size={15} />WhatsApp</span>
            <KnownTag known={c.known} />
          </div>
        </div>
        <div className={css.acts}>
          <ContactButtons phone={c.customerPhone} />
          <button type="button" className={cx(css.square, css.infoBtn)} onClick={onDetails} aria-label="Customer details" title="Customer details"><Icon name="info" /></button>
          <MoreMenu thread={thread} onRefresh={onRefresh} onStatus={onStatus} onSimulate={isLocal ? simulate : undefined} />
        </div>
      </div>

      {/* A photo that finishes loading makes the chat longer: stay at the newest message then too. */}
      <div className={css.msgs} ref={scrollRef} onScroll={onScroll} onLoadCapture={toBottom} tabIndex={0} aria-label="Messages">
        {thread.messages.map((m, i) => {
          const prev = thread.messages[i - 1];
          const newDay = dayKey(m.at) !== dayKey(prev?.at);
          const follows = !newDay && prev?.direction === m.direction && prev.senderVerified === m.senderVerified && prev.senderName === m.senderName && prev.channel === m.channel;
          return (
            <Fragment key={m.id}>
              {newDay && m.at && <div className={css.day}><span>{longDay(m.at)}</span></div>}
              <Bubble m={m} follows={follows} />
            </Fragment>
          );
        })}
      </div>

      <ReplyBar key={c.id} thread={thread} />
    </>
  );
}

/** What was typed in a chat and not taken to WhatsApp yet, kept while going through other chats. */
const drafts = new Map<number, string>();

/**
 * The CRM is READ-ONLY: it never sends, so it can never cause a Meta charge. The text is handed to WhatsApp, where the
 * person presses send; the message then comes back here by itself, like every reply made on the phone.
 */
function ReplyBar({ thread }: { thread: CrmThread }) {
  const c = thread.data;
  const [text, setText] = useState(drafts.get(c.id) ?? "");
  const input = useRef<HTMLTextAreaElement>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const write = (v: string) => { setText(v); if (v) drafts.set(c.id, v); else drafts.delete(c.id); };
  useLayoutEffect(() => { const el = input.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; } }, [text]);
  const ours = thread.number ? <b>{phoneText(thread.number.phoneNumber)}</b> : "公司号码";

  if (!c.customerPhone) return (
    <div className={css.reply}>
      <div className={css.replyBox}><Icon name="lock" /><p>对方的 WhatsApp 没有公开号码，这里打不开对话。请用手机 WhatsApp 回复。</p></div>
    </div>
  );
  return (
    <div className={css.reply}>
      <div className={css.replyRow}>
        <div className={css.replyBox}>
          <textarea
            ref={input} rows={1} maxLength={2000} value={text} placeholder="Type a message…" aria-label="Message to continue in WhatsApp"
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && text.trim()) { e.preventDefault(); link.current?.click(); } }}
          />
        </div>
        <a ref={link} className={cx(css.btn, css.solid)} href={`https://wa.me/${digits(c.customerPhone)}${text.trim() ? `?text=${encodeURIComponent(text.trim())}` : ""}`} target="_blank" rel="noreferrer" onClick={() => setTimeout(() => write(""), 0)}>
          <Icon name="send" />Send in WhatsApp
        </a>
      </div>
      <div className={css.replyNote}><Icon name="lock" size={13} /><span>CRM 不会自己发送：按下后在 WhatsApp 打开这个对话并带上文字，请用 {ours} 按发送，回复会自动出现在这里（不产生讯息费）。</span></div>
    </div>
  );
}

/** WhatsApp media is served by the BE as a relative /api/... path → prefix the API host. */
function mediaSrc(url: string): string {
  if (!url) return url;
  return url.startsWith("http") ? url : `${API_BASE}${url}`;
}

/** Keeps the first link it got: a new message signs new links for the whole chat, which would reload every photo. */
function Photo({ src, name }: { src: string; name: string }) {
  const [shown, setShown] = useState(src);
  return <a href={src} target="_blank" rel="noreferrer"><img className={css.photo} src={shown} alt={name} onError={() => { if (shown !== src) setShown(src); }} /></a>;
}

function Bubble({ m, follows }: { m: CrmChatMessage; follows: boolean }) {
  const out = m.direction === "outbound";
  const del = !!m.isDeleted;
  // The ⚑ risk flags become click-throughs to the Risk Monitor (filtered by category) — but only
  // for viewers who can open Risk (matches AdminCrm's allow.risk); otherwise they stay informational.
  const router = useRouter();
  const { user } = useAuth();
  const canRisk = canOpen(user, "crm-risk");
  const voice = m.attachments.some((a) => a.type === "audio");
  const other = otherKind(m.body);
  const channel = CHANNEL_LABEL[m.channel] || m.channel;
  return (
    <div className={cx(css.msg, out && css.out, follows && css.follows)}>
      {/* Named once for messages in a row from the same sender. */}
      {!follows && (m.senderVerified ? (
        <span className={cx(css.sender, css.isKnown)}><Icon name="check" size={15} />{m.senderName}<em>· {channel}</em></span>
      ) : (
        <span className={css.sender} title="This message was not sent through an authenticated CRM session, so the individual sender cannot be verified."><Icon name="alert" size={15} />Sender Not Verified<em>· {channel}</em></span>
      ))}
      <div className={cx(css.bubble, del && css.isDeleted)}>
        {(del || (m.riskFlags?.length ?? 0) > 0) && (
          <div className={css.flags}>
            {del && <span className={cx(css.flag, css.hot)} title="此讯息已在 WhatsApp 被删除,CRM 仍保留内容 / Deleted on WhatsApp — kept in CRM">🚫 已在 WhatsApp 删除 / Deleted{m.deletedSource === "business" ? " · 员工" : m.deletedSource === "customer" ? " · 客户" : ""}</span>}
            {m.riskFlags?.map((f, i) => {
              const look = cx(css.flag, f.severity === "critical" || f.severity === "high" ? css.hot : f.severity === "medium" ? css.medium : undefined);
              const why = `管理层风险标记 / Risk flag: ${f.label} — `;
              return canRisk
                ? <button key={i} type="button" className={look} title={`${why}点击在 Risk Monitor 复核`} onClick={() => router.push(`/admin/crm?view=risk&category=${f.category}`)}>⚑ {f.label}</button>
                : <span key={i} className={look} title={`${why}在 Risk Monitor 复核`}>⚑ {f.label}</span>;
            })}
          </div>
        )}
        {!out && m.referral && <ReferralCard r={m.referral} />}
        {m.attachments.map((a, i) => {
          const src = mediaSrc(a.url);
          if (a.type === "image") return <Photo key={i} src={src} name={a.name} />;
          if (a.type === "audio") return <VoiceNote key={i} id={`${m.id}:${i}`} src={src} />;
          if (a.type === "video") return <video key={i} controls preload="metadata" src={src} className={css.film} />;
          return <a key={i} href={src} target="_blank" rel="noreferrer" className={css.doc}><Icon name="file" />{a.name}</a>;
        })}
        {voice && m.transcriptStatus === "done" && m.transcript && (
          <div className={css.script}>
            <Icon name="note" size={16} />
            <div>Transcription: <i>{m.transcript}</i> <small style={{ whiteSpace: "nowrap" }}>· 自动转写 beta{m.transcriptLang ? ` · ${m.transcriptLang}` : ""}</small></div>
          </div>
        )}
        {voice && (m.transcriptStatus === "pending" || m.transcriptStatus === "processing") && <div className={css.script}><Icon name="note" size={16} /><small>转写中… / Transcribing…</small></div>}
        {other ? <span className={css.tag}>{other}</span> : m.body && <span className={css.words}>{m.body}</span>}
        <span className={css.sent}>{timeOf(m.at)}{out && <Icon name="check" size={15} />}</span>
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
    <div className={css.ad}>
      {thumb && thumbOk && <img src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setThumbOk(false)} />}
      <div>
        <span>📣 From {where} {kind}</span>
        {r.headline && <b>{r.headline}</b>}
        {r.body && <p title={r.body}>{r.body}</p>}
        {url && <a className={css.link} href={url} target="_blank" rel="noreferrer noopener">Open {kind} ↗</a>}
      </div>
    </div>
  );
}

function Card({ icon, title, className, children }: { icon: IconName; title: React.ReactNode; className?: string; children: React.ReactNode }) {
  return <section className={cx(css.card, className)}><h3><Icon name={icon} size={19} />{title}</h3>{children}</section>;
}

function ContextPanel({ thread, employees, onBack, onRefresh, onStatus, reread, loadNotif, loadList, canEdit: canInboxEdit }: { thread: CrmThread; employees: CrmEmployee[]; onBack: () => void; onRefresh: () => void; onStatus: (v: string) => void; reread: () => Promise<void>; loadNotif: () => void; loadList: () => void; canEdit: boolean }) {
  const router = useRouter();
  // Only link to the Leads panel when this viewer can actually open it (matches AdminCrm's allow.leads),
  // else show the lead no. as plain text so there's no dead link for partial-grant admins.
  const { user } = useAuth();
  const canLeads = canOpen(user, "crm-leads");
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

  const viewOnly = canInboxEdit ? undefined : "View-only access";

  return (
    <div className={css.sideBody}>
      <button type="button" className={cx(css.btn, css.sideBack)} onClick={onBack}><Icon name="back" size={17} />Back to chat</button>
      <div className={css.sideHead}>
        <Face c={c} big />
        <div className={css.title}><h2>{c.customerName}</h2><div><span>{contactOf(c)}</span></div></div>
        <span className={css.state} data-state={convStatus}>
          <select value={convStatus} disabled={!canInboxEdit} title={viewOnly ?? "Conversation status"} aria-label="Conversation status" onChange={(e) => changeConvStatus(e.target.value)}>
            {CHAT_STATUS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <Icon name="chevron" size={15} />
        </span>
      </div>
      <div className={css.sideActs}>
        <ContactButtons phone={c.customerPhone} />
        <MoreMenu thread={thread} onRefresh={onRefresh} onStatus={onStatus} />
      </div>

      {/* #5 One-click Claude summary of this conversation (cached per conversation; regenerate on demand).
          Generating costs money → needs Inbox operate (edit) access; the BE enforces the same (POST). */}
      <AiSummaryCard conversationId={c.id} canGenerate={canInboxEdit} canForce={Boolean(user?.isSuperAdmin)} />

      {lead && (
        <Card icon="card" title="Lead Details">
          {added?.leadId === lead.id && <div className={css.ok}>✓ {added.text}</div>}
          <div className={css.fact}><span>Lead ID</span>{canLeads ? <button type="button" className={css.link} title="Open full lead" onClick={() => router.push(`/admin/crm?view=leads&lead=${lead.id}`)}>{lead.leadNo}</button> : <b>{lead.leadNo}</b>}</div>
          <div className={css.fact}><span>Lead Status</span>
            <Pick value={leadStatus} disabled={!canInboxEdit} title={viewOnly} aria-label="Lead Status" onChange={(e) => changeLeadStatus(e.target.value)}>
              {LEAD_STATUS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </Pick>
          </div>
          <div className={css.fact}><span>Source</span>
            {canInboxEdit ? (
              <Pick value={leadSource} disabled={savingSource} aria-label="Source" onChange={(e) => changeLeadSource(e.target.value)}>
                {SOURCE_OPTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                {!SOURCE_OPTIONS.some((s) => s.key === leadSource) && <option value={leadSource}>{titleCase(leadSource)}</option>}
              </Pick>
            ) : <b>{sourceLabel(leadSource)}</b>}
          </div>
          {leadSource === "unknown" && <div className={css.hint}>⚠ Ask how they found us (Facebook / Google / referral…){canInboxEdit ? ", then set the source above." : "."}</div>}
          {(srcDetail || srcUrl) && (
            <div className={css.detail}>
              {srcDetail}
              {srcUrl && <>{srcDetail ? " · " : ""}<a className={css.link} href={srcUrl} target="_blank" rel="noreferrer noopener">{srcIsPost ? "Open post ↗" : "Open ad ↗"}</a></>}
            </div>
          )}
          <Assignee key={lead.id} lead={lead} employees={employees} onSaved={reread} onRefused={leadGone} />
          <div className={css.fact}><span>Est. Value</span><b>{rm(lead.estValue)}</b></div>
          {lead.nextFollowupAt && <div className={css.fact}><span>Next Follow-up</span><b>{fmtDay(lead.nextFollowupAt)}</b></div>}
          {canMove && canInboxEdit && (
            <button type="button" className={cx(css.btn, css.wide)} onClick={() => move("existing")} disabled={moving !== null} title="Not a new enquiry? Take this person out of Leads — the chat stays here">
              {moving === "existing" ? "Removing…" : "Existing contact? Remove from Leads"}
            </button>
          )}
          {moveErr && <div className="crm-err">{moveErr}</div>}
        </Card>
      )}

      {!lead && canMove && (
        <Card icon={known?.needsCheck ? "alert" : "user"} className={known?.needsCheck ? css.isCheck : undefined} title={!known ? "Not in Leads" : known.needsCheck && c.status === "closed" ? "Not in Leads · chat closed" : known.needsCheck ? "New or existing? 待确认" : "Existing contact · 旧客户"}>
          {known && (
            <>
              <p><b>{known.label}</b>{known.detail ? ` · ${known.detail}` : ""}</p>
              <p className={css.quiet}>
                {!known.needsCheck && "Not in Leads. "}
                {known.at && `${known.reason === "marked" ? "Marked" : "Kept out of Leads"} on ${isoDay(known.at)}. `}
                {known.needsCheck && (known.reason === "unclear"
                  ? "If one of their first 5 messages asks for something new within a week, this chat moves to Leads by itself. "
                  : "Is this a new enquiry, or someone you already know? ")}
                {known.needsCheck && c.status !== "closed" && "Not a customer? Set the conversation to Closed."}
              </p>
            </>
          )}
          {thread.removedLead && (
            <p className={css.quiet}>
              Was lead {canLeads ? <button type="button" className={css.link} title="Open the removed lead" onClick={() => router.push(`/admin/crm?view=leads&lead=${thread.removedLead!.id}`)}>{thread.removedLead.leadNo}</button> : thread.removedLead.leadNo}{canInboxEdit ? " — adding brings it back with its history." : "."}
            </p>
          )}
          {canInboxEdit && (
            <div className={css.btns}>
              <button type="button" className={cx(css.btn, known?.needsCheck && css.solid)} onClick={() => move("add")} disabled={moving !== null}>{moving === "add" ? "Adding…" : "＋ Add to Leads"}</button>
              {known?.needsCheck && <button type="button" className={css.btn} onClick={() => move("existing")} disabled={moving !== null}>{moving === "existing" ? "Saving…" : "✓ Existing contact"}</button>}
            </div>
          )}
          {moveErr && <div className="crm-err">{moveErr}</div>}
        </Card>
      )}

      <Activity key={`a${c.id}`} thread={thread} canLeads={canLeads} />

      <Card icon="tasks" title="Follow-up Tasks">
        {thread.tasks.length === 0 ? <span className={css.quiet}>No tasks.</span> : thread.tasks.map((t) => (
          <label key={t.id} className={cx(css.task, t.status === "done" && css.isDone)}>
            <input type="checkbox" checked={t.status === "done"} disabled={!canInboxEdit} onChange={(e) => toggleTask(t.id, e.target.checked)} />
            <span>{t.title}{t.dueDate && <span className={css.quiet}> · due {t.dueDate}</span>}</span>
          </label>
        ))}
        {canInboxEdit && (
          <div className={css.taskAdd}>
            <input placeholder="New follow-up task…" aria-label="New follow-up task" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void addTask(); }} />
            <input type="date" aria-label="Due date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
            <button type="button" className={cx(css.btn, css.solid)} onClick={addTask} disabled={busy || !taskTitle.trim()}>Add</button>
          </div>
        )}
      </Card>

      {thread.jobs.length > 0 && (
        <Card icon="briefcase" title="Linked OMS Jobs">
          {thread.jobs.map((j, i) => <div key={i} className={css.line}><span>{j.omsNo}<span className={css.quiet}> · {titleCase(j.status)}</span></span><span>{rm(j.sales)}</span></div>)}
        </Card>
      )}
      {thread.quotations.length > 0 && (
        <Card icon="file" title="Approved Quotations">
          {thread.quotations.map((q) => <div key={q.id} className={css.line}><span>{q.title}<span className={css.quiet}> · {titleCase(q.status)}</span></span><span>{q.price != null ? rm(q.price) : "—"}</span></div>)}
        </Card>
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

/** "Assigned to". A handover is recorded with its reason, as in Leads, and needs the same right (Leads, edit). */
function Assignee({ lead, employees, onSaved, onRefused }: { lead: NonNullable<CrmThread["lead"]>; employees: CrmEmployee[]; onSaved: () => Promise<void>; onRefused: (e: unknown) => void }) {
  const { user } = useAuth();
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const now = lead.currentOwnerName && lead.currentOwnerName.trim().toLowerCase() !== "unassigned" ? lead.currentOwnerName : "";
  if (!canOperate(user, "crm-leads")) return <div className={css.fact}><span>Assigned to</span><b>{now || "Unassigned"}</b></div>;

  const names = employees.map((e) => e.name).filter((n) => n.toLowerCase() !== "unassigned");
  const pick = (name: string) => { setErr(null); setTo(name && name !== now ? name : null); setReason(now ? "" : "First assignment"); };
  const save = async () => {
    if (!to || !reason.trim() || saving) return;
    setSaving(true); setErr(null);
    try {
      await api.adminCrmReassignLead(lead.id, { newOwnerId: employees.find((e) => e.name === to)?.id ?? null, newOwnerName: to, reason: reason.trim() });
      await onSaved();
      setTo(null);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Could not assign this lead."); onRefused(e); } finally { setSaving(false); }
  };
  return (
    <>
      <div className={css.fact}><span>Assigned to</span>
        <Pick value={to ?? now} disabled={saving} aria-label="Assigned to" onChange={(e) => pick(e.target.value)}>
          {!now && <option value="">Unassigned</option>}
          {now && !names.includes(now) && <option value={now}>{now}</option>}
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </Pick>
      </div>
      {to && (
        <div className={css.handover}>
          {now ? <>Hand over from <b>{now}</b> to <b>{to}</b> — why?</> : <>Assign to <b>{to}</b> — reason</>}
          <input value={reason} maxLength={190} placeholder="e.g. on leave, better fit" aria-label="Reason" onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void save(); }} />
          <div className={css.btns}>
            <button type="button" className={cx(css.btn, css.solid)} onClick={save} disabled={saving || !reason.trim()}>{saving ? "Saving…" : "Save"}</button>
            <button type="button" className={css.btn} onClick={() => setTo(null)} disabled={saving}>Cancel</button>
          </div>
          {err && <div className="crm-err">{err}</div>}
        </div>
      )}
    </>
  );
}

const ACTIVITY_SHORT = 4;
const ACTIVITY_MAX = 40;

/** What happened, newest first: who wrote (messages in a row count as one), finished tasks and, for those who may see Leads, the lead's own history. */
function Activity({ thread, canLeads }: { thread: CrmThread; canLeads: boolean }) {
  const lead = thread.lead;
  const leadId = canLeads ? lead?.id : undefined;
  const [events, setEvents] = useState<CrmLeadEvent[]>([]);
  const [all, setAll] = useState(false);
  // Read again when the lead changes: that is when its history grows.
  const leadKey = JSON.stringify(lead);
  useEffect(() => {
    if (!leadId) { setEvents([]); return; }
    let live = true;
    api.adminCrmLead(leadId).then((d) => { if (live) setEvents(d.events ?? []); }).catch(() => {});
    return () => { live = false; };
  }, [leadId, leadKey]);

  const items = useMemo(() => {
    const out: { key: string; at: string; text: string }[] = [];
    let run: CrmChatMessage[] = [];
    const close = () => {
      const last = run[run.length - 1];
      if (!last?.at) { run = []; return; }
      const who = last.direction === "inbound" ? "Customer replied" : last.senderVerified && last.senderName ? `${last.senderName} replied` : "We replied";
      const types = new Set(run.flatMap((m) => m.attachments.map((a) => a.type)));
      const what = run.length > 1 ? `${run.length} messages` : types.has("audio") ? "voice message" : types.has("image") ? "photo" : types.has("video") ? "video" : types.size ? "file" : "";
      out.push({ key: `m${last.id}`, at: last.at, text: what ? `${who} (${what})` : who });
      run = [];
    };
    for (const m of thread.messages) {
      if (run.length && (run[0].direction !== m.direction || dayKey(run[0].at) !== dayKey(m.at))) close();
      run.push(m);
    }
    close();
    const first = thread.messages[0];
    const opened = first?.at ? [{ key: "opened", at: first.at, text: "Conversation opened" }] : [];
    const done = thread.tasks.flatMap((t) => { return t.completedAt ? [{ key: `t${t.id}`, at: t.completedAt, text: `Task done: ${t.title}` }] : []; });
    const history = events.flatMap((e) => (e.at ? [{ key: `e${e.id}`, at: e.at, text: `${eventLabel(e)}${e.actorName ? ` · ${e.actorName}` : ""}` }] : []));
    return [...opened, ...out, ...done, ...history].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, ACTIVITY_MAX);
  }, [thread.messages, thread.tasks, events]);

  return (
    <Card icon="clock" title="Activity">
      {items.length === 0 ? <span className={css.quiet}>Nothing yet.</span> : (
        <ol className={css.track}>
          {(all ? items : items.slice(0, ACTIVITY_SHORT)).map((i) => <li key={i.key}><span>{i.text}</span><time>{myDateTime(i.at)}</time></li>)}
        </ol>
      )}
      {items.length > ACTIVITY_SHORT && <button type="button" className={cx(css.btn, css.wide)} onClick={() => setAll(!all)}>{all ? "Show less" : `Show ${items.length - ACTIVITY_SHORT} more`}</button>}
    </Card>
  );
}
