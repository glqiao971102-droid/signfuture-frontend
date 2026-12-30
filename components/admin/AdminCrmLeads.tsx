"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { api, ApiError, type CrmLead, type CrmLeadList, type CrmLeadDetail, type CrmLeadOptions, type CrmDuplicateList } from "@/lib/api";
import { canOperate } from "@/lib/adminPerms";
import { LinkedOrders } from "./AdminCrmLinkedOrders";
import { LostReasonModal, LOST_REASONS, lostReasonLabel } from "./AdminCrmLostReason";

const STATUS_BADGE: Record<string, string> = {
  new: "cyan", contacted: "blue", quoted: "amber", negotiating: "violet", won: "green", lost: "red", on_hold: "muted",
};
const STATUS_DOT: Record<string, string> = {
  new: "#38bdf8", contacted: "#3b82f6", quoted: "#f59e0b", negotiating: "#a855f7", won: "#22c55e", lost: "#ef4444", on_hold: "#94a3b8",
};
const rm = (v: number | null | undefined) => (v == null ? "—" : `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
// A date-only value ("YYYY-MM-DD") → "30 Dec 2026". Parse as LOCAL midnight (no 'Z') so it never shifts a day; fall back to the raw string if unparseable.
const fmtDay = (d: string | null) => { if (!d) return "—"; const dt = new Date(`${d}T00:00`); return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" }); };
// When a lead came in (createdAt; for a WhatsApp lead that is the time of the first message).
// Made once, not per row: building a formatter is slow, and every letter typed in the search box redraws the whole list.
const DAY = new Intl.DateTimeFormat("en-MY", { day: "numeric", month: "short", year: "numeric" });
const DAY_NO_YEAR = new Intl.DateTimeFormat("en-MY", { day: "numeric", month: "short" });
const TIME = new Intl.DateTimeFormat("en-MY", { hour: "2-digit", minute: "2-digit" });
/** In the list: "28 Dec 2026", and under it "04:09 pm". */
function CameIn({ iso }: { iso: string | null | undefined }) {
  const d = new Date(iso ?? NaN);
  return isNaN(d.getTime()) ? <>—</> : <>{DAY.format(d)}<div className="crm-muted sm">{TIME.format(d)}</div></>;
}
/** On a board card: "28 Dec" (with the year when it is not this year); the full date and time on hover. */
function CameInShort({ iso }: { iso: string | null | undefined }) {
  const d = new Date(iso ?? NaN);
  if (isNaN(d.getTime())) return null;
  const day = (d.getFullYear() === new Date().getFullYear() ? DAY_NO_YEAR : DAY).format(d);
  return <span className="crm-muted" style={{ fontSize: 10.5, whiteSpace: "nowrap" }} title={`Came in ${DAY.format(d)}, ${TIME.format(d)}`}>{day}</span>;
}
/** The customer's number, or a note when WhatsApp hides it (they use a WhatsApp username): "@name · no phone number". */
const contactOf = (l: CrmLead & { contactNote?: string | null }) => l.customerPhone || l.contactNote || null;
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// Lead source (keys = the BE source list). WhatsApp leads are auto-attributed: a Facebook / Instagram ad or post
// click → Facebook, the Google ad's pre-filled message → Google, anything else → Unknown until the salesperson asks.
const SOURCE_LABEL: Record<string, string> = {
  unknown: "Unknown", facebook: "Facebook", google: "Google", xiaohongshu: "小红书", referral: "Referral", walk_in: "Walk-in",
  web: "Website", phone: "Phone", whatsapp: "WhatsApp", other: "Other",
};
const SOURCE_COLOR: Record<string, string> = {
  facebook: "#1877f2", google: "#ea4335", xiaohongshu: "#ec4899", referral: "#a855f7", walk_in: "#f59e0b", web: "#38bdf8", phone: "#94a3b8", whatsapp: "#25d366", other: "#94a3b8", // #64748b is reserved for Unknown
};
/** The answers a salesperson records after asking an Unknown customer how they found us. */
const CONFIRM_SOURCES = ["referral", "facebook", "google", "xiaohongshu", "walk_in", "other"];
const isUnknownSource = (s: string | null | undefined) => !s || s === "unknown";
const sourceLabel = (s: string | null | undefined) => (!s || s === "unknown" ? "Unknown" : SOURCE_LABEL[s] ?? titleCase(s));
/** Only ever link out to http(s). */
const httpUrl = (u: string | null | undefined) => {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.href : null; } catch { return null; }
};
/** Asked before a lead is taken out of Leads, here and in the Inbox. A Won lead takes its sale out of the lead reports with it. */
export const removeLeadConfirm = (name: string, won: boolean, amount?: number | null) =>
  `Remove ${name} from Leads?\n\nThe chat stays in the Inbox and new messages from this number won't create a lead. You can put them back any time.` +
  (won ? `\n\nThis lead is Won${amount != null ? ` (${rm(amount)})` : ""} — that sale also leaves the lead reports.` : "");
/**
 * Other leads with the same number leave together with it: the server names them first and waits for a second yes.
 * That yes is only good for what was read: when the answer has changed meanwhile (a deal closed, one more lead), it asks again.
 */
export async function removeAsking<T>(remove: (together: boolean) => Promise<T>): Promise<T> {
  for (let agreed = ""; ; ) {
    try { return await remove(false); }
    catch (e) {
      if (!(e instanceof ApiError) || e.code !== "OTHER_LEADS") throw e;
      if (e.message === agreed) return remove(true);
      if (!confirm(`${e.message}\n\nRemove them all?`)) throw e;
      agreed = e.message;
    }
  }
}
const LS_CSS = `
.crm-ls-src{display:inline-flex;align-items:center;gap:6px;}
.crm-ls-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;}
.crm-ls-detail{max-width:210px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px;}
.crm-ls-dtl{word-break:break-word;overflow-wrap:anywhere;}
.crm-ls-chip.crm-chip{border-color:rgba(251,191,36,.45);color:#fcd34d;background:rgba(251,191,36,.08);}
.crm-ls-chip.crm-chip.is-active{background:#fbbf24;border-color:#fbbf24;color:#3b2a03;}
.crm-ls-link{color:var(--cyan);text-decoration:none;font-weight:600;white-space:nowrap;}
.crm-ls-link:hover{text-decoration:underline;}
.crm-ls-ask{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;}
.crm-ls-ask .crm-chip:disabled{opacity:.55;cursor:default;}
.crm-ls-unk{color:#fcd34d;}
.crm-btn.crm-ls-quiet{color:var(--muted);}
.crm-ls-out{scroll-margin:74px 0 16px;}
.crm-ls-out .crm-btn{margin-top:8px;}
.crm-ls-out .crm-err{margin-top:8px;}
.crm-ls-nw{white-space:nowrap;}
@media(max-width:1535px){
.crm-table.crm-ls-tbl th,.crm-table.crm-ls-tbl td{padding-left:7px;padding-right:7px;}
.crm-ls-tbl .crm-ls-nw{white-space:normal;}
.crm-ls-tbl .crm-ls-detail{max-width:140px;}
}
@media(max-width:1365px){
.crm-table.crm-ls-tbl th,.crm-table.crm-ls-tbl td{padding-left:5px;padding-right:5px;}
.crm-ls-tbl .crm-avatar{display:none;}
}
.crm-ls-jump{background:none;border:none;padding:0;font:inherit;font-weight:700;color:inherit;text-decoration:underline;cursor:pointer;}
`;

export default function LeadsPanel() {
  // View-only (crm-leads "view") users never see write controls; the BE refuses their writes anyway.
  const { user } = useAuth();
  const canEditLeads = canOperate(user, "crm-leads");
  const [list, setList] = useState<CrmLeadList | null>(null);
  const [tab, setTab] = useState("");
  const [owner, setOwner] = useState(0);
  const [number, setNumber] = useState(0);
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [removed, setRemoved] = useState(false); // list the people taken out of Leads as existing contacts, not the leads
  const [listRemoved, setListRemoved] = useState(false); // which of the two `list` holds
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<CrmLeadDetail | null>(null);
  const [mode, setMode] = useState<"list" | "board">("list");
  const [modal, setModal] = useState<"create" | "edit" | "reassign" | "convert" | "duplicates" | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [simming, setSimming] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Demo / OMS-only controls (Seed, Simulate, Convert-to-OMS) show on localhost
  // only — in production the lead-capture-core deploy doesn't expose those routes.
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  // Always load with the filters now on screen (an action may finish after they changed) and keep only the newest answer,
  // so removed people and leads can never show up in each other's list.
  const filters = { status: tab || undefined, owner: owner || undefined, number: number || undefined, search: search || undefined, source: source || undefined, removed: removed || undefined };
  const filtersRef = useRef(filters);
  useEffect(() => { filtersRef.current = filters; });
  const listReq = useRef(0);
  const load = useCallback(() => {
    const f = filtersRef.current;
    const n = ++listReq.current;
    return api.adminCrmLeads(f)
      .then((r) => { if (n === listReq.current) { setErr(null); setList(r); setListRemoved(Boolean(f.removed)); } })
      .catch((e) => { if (n === listReq.current) setErr(e instanceof ApiError ? e.message : "Could not load."); });
  }, []);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load, tab, owner, number, search, source, removed]);

  const [detailNonce, setDetailNonce] = useState(0);
  const openDetail = useCallback((id: number) => { setSelected(id); setDetailNonce((n) => n + 1); }, []);
  // Fetch the selected lead's detail OFF `selected` (not inline in openDetail) so a deep-link that sets
  // the selection during mount still loads the drawer even when the mount-time fetch result is lost to a
  // StrictMode remount or the router.replace that clears the ?lead= param. `selected` is the source of truth.
  const quietId = useRef<number | null>(null); // this lead's next re-read must not blank the drawer (see onMoved)
  useEffect(() => {
    if (selected == null) { setDetail(null); return; }
    let alive = true;
    if (quietId.current !== selected) setDetail(null);
    quietId.current = null;
    api.adminCrmLead(selected).then((d) => { if (alive) setDetail(d); }).catch(() => {});
    return () => { alive = false; };
  }, [selected, detailNonce]);
  const refresh = () => { load(); if (selected != null) setDetailNonce((n) => n + 1); };
  const selectedRef = useRef<number | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  // A lead left Leads or came back: the drawer stays open and shows it, so undoing it is one click. The list goes first,
  // so both change together: on a phone it sits above the drawer and would push the banner out of view again.
  const onMoved = async (row: CrmLead) => {
    await load();
    if (selectedRef.current !== row.id) return; // another lead was opened meanwhile
    setDetail((d) => (d?.data.id === row.id ? { ...d, data: row } : d));
    quietId.current = row.id;
    setDetailNonce((n) => n + 1);
  };
  /** Re-read the list and the open lead without blanking the drawer (a form opened on it would lose what was typed). */
  const reread = () => { quietId.current = selectedRef.current; refresh(); };
  /** Refused because a colleague took the lead out of Leads meanwhile → show it as it is now. */
  const onRefused = (e: unknown) => { if (e instanceof ApiError && e.code === "NOT_IN_LEADS") reread(); };
  const logContact = async (id: number) => {
    try { await api.adminCrmUpdateLead(id, { lastContact: true }); reread(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Could not log the contact."); onRefused(e); }
  };

  // Deep-link: Overview funnel pushes ?status=<key>, Inbox / Risk push ?lead=<id>.
  // Runs once on mount (the panel remounts when switching into the Leads view), then clears the params.
  const router = useRouter();
  const sp = useSearchParams();
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current) return;
    deepLinked.current = true;
    const st = sp.get("status"); const lid = Number(sp.get("lead"));
    if (st) setTab(st);
    if (lid) openDetail(lid);
    if (st || lid) router.replace("/admin/crm?view=leads");
  }, [sp, openDetail, router]);

  const seed = async () => { setSeeding(true); try { await api.adminCrmSeedLeads(); load(); } catch { /* ignore */ } finally { setSeeding(false); } };
  // #6 Dragging a card onto "Lost" first asks WHY (feeds the lost-reason chart); other moves save at once.
  const [lostAsk, setLostAsk] = useState<{ id: number; label: string } | null>(null);
  const moveLead = async (id: number, status: string, lost?: { reason: string; note: string }) => {
    if (status === "lost" && !lost) {
      const row = list?.data.find((r) => r.id === id);
      setLostAsk({ id, label: row ? `${row.leadNo} · ${row.customerName}` : "" });
      return;
    }
    try { await api.adminCrmUpdateLead(id, lost ? { status, lostReason: lost.reason, lostNote: lost.note || null } : { status }); reread(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); onRefused(e); }
  };
  const autoAssign = async () => {
    if (!confirm("Round-robin all unassigned leads across the sales team?")) return;
    setAssigning(true);
    try { const r = await api.adminCrmAutoAssign(); const dist = Object.entries(r.distribution).map(([n, c]) => `${n}: ${c}`).join(", "); alert(`Assigned ${r.assigned} lead(s).${dist ? `\n${dist}` : ""}`); load(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setAssigning(false); }
  };
  const exportCsv = () => { api.adminCrmExportLeads({ status: tab || undefined, owner: owner || undefined, search: search || undefined, source: source || undefined }).catch((e) => alert(e instanceof ApiError ? e.message : "Export failed.")); };
  const simWhatsapp = async () => {
    // Localhost demo of the live inbound-WhatsApp flow: fakes a customer messaging in.
    const phone = prompt("Simulate an incoming WhatsApp — customer number:", "0165558822");
    if (!phone) return;
    // The default is the Google ad's pre-filled text (→ Google); any other first message → Unknown source.
    const text = prompt("Their first message (the Google ad's pre-filled text → Google; anything else → Unknown):", "Hi, I'd like to ask about 3D signboards") ?? "";
    setSimming(true);
    try {
      const r = await api.adminCrmSimulateWhatsapp({ phone, text });
      alert(
        r.created ? `New lead ${r.leadNo} created from ${phone}.`
        : r.leadNo ? `${phone} already existed — logged a new incoming message on ${r.leadNo}.`
        : `No lead created — ${phone} is not a new number${r.known ? ` (${titleCase(r.known)})` : ""}. The message is in the Inbox.`
      );
      load();
    } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setSimming(false); }
  };
  const onImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    setImporting(true);
    try { const r = await api.adminCrmImportLeads(f); alert(`Imported ${r.created} of ${r.rows} row(s).${r.errors.length ? `\n\nSkipped:\n${r.errors.join("\n")}` : ""}`); load(); }
    catch (err) { alert(err instanceof ApiError ? err.message : "Import failed."); }
    finally { setImporting(false); if (fileRef.current) fileRef.current.value = ""; }
  };

  // Once the list is up, a refresh that fails only shows its error on top: the open lead and a half-filled form stay.
  if (err && !list) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  const opt = list.options;
  const count = (k: string) => (k === "" ? list.summary.total : list.summary.byStatus[k] ?? 0);
  const unknownCount = list.unknownSourceCount ?? 0;
  const removedCount = list.removedCount ?? 0;
  const rows = removed === listRemoved ? list.data : null; // null while switching between the two lists
  const noLeads = removedCount > 0 && !source // that number ignores the source filter
    ? `No leads match, but ${removedCount} existing contact${removedCount === 1 ? " does" : "s do"} — tap “Existing contacts” above.`
    : search ? "No leads match. If this person wrote before, look for the chat in the Inbox first: existing contacts, and people who haven't said what they want yet, are only there."
    : "No leads here.";
  // The chip's number ignores the source filter, so that one is cleared: the list then shows exactly that many people.
  const toggleRemoved = () => { setSource(""); setRemoved(!removed); };

  return (
    <div>
      <style>{LS_CSS}</style>
      {err && <div className="crm-err" style={{ margin: "0 0 12px" }}>{err}</div>}
      <div className="crm-tabs" style={{ marginBottom: 12 }}>
        <button type="button" className={`crm-tab${tab === "" ? " is-active" : ""}`} style={{ padding: "6px 13px" }} onClick={() => setTab("")}>All {!removed && <b style={{ marginLeft: 4 }}>{count("")}</b>}</button>
        {opt.statuses.map((st) => (
          <button key={st.key} type="button" className={`crm-tab${tab === st.key ? " is-active" : ""}`} style={{ padding: "6px 13px" }} onClick={() => setTab(tab === st.key ? "" : st.key)}>
            <span className="crm-dot" style={{ background: STATUS_DOT[st.key], display: "inline-block", marginRight: 6, verticalAlign: "middle" }} />{st.label} {!removed && <b style={{ marginLeft: 2 }}>{count(st.key)}</b>}
          </button>
        ))}
      </div>

      <div className="crm-filters">
        <input className="crm-search" placeholder="Search lead no., customer, phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="crm-select" value={owner} onChange={(e) => setOwner(Number(e.target.value))}>
          <option value={0}>All Owners</option>
          {opt.employees.filter((e) => e.id != null).map((e) => <option key={e.id} value={e.id!}>{e.name}</option>)}
        </select>
        <select className="crm-select" value={number} onChange={(e) => setNumber(Number(e.target.value))}>
          <option value={0}>All Numbers</option>
          {opt.numbers.map((n) => <option key={n.id} value={n.id}>{n.phoneNumber}</option>)}
        </select>
        <select className="crm-select" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">All Sources</option>
          {opt.sources.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}
        </select>
        {!removed && (unknownCount > 0 || source === "unknown") && (
          <button
            type="button"
            className={`crm-chip crm-ls-chip${source === "unknown" ? " is-active" : ""}`}
            onClick={() => setSource(source === "unknown" ? "" : "unknown")}
            title={source === "unknown" ? "Show every source again" : "Show only leads whose source is still unknown — ask these customers how they found us"}
          >
            ⚠ {unknownCount} lead{unknownCount === 1 ? "" : "s"} with unknown source{source === "unknown" ? " ✕" : ""}
          </button>
        )}
        {(removedCount > 0 || removed) && (
          <button
            type="button"
            className={`crm-chip${removed ? " is-active" : ""}`}
            onClick={toggleRemoved}
            title={removed ? "Back to the leads" : "Show the people who were taken out of Leads as existing contacts"}
          >
            👥 Existing contacts ({removedCount}){removed ? " ✕" : ""}
          </button>
        )}
        <span style={{ flex: 1 }} />
        {/* The board, export, auto-assign, import… all work on the leads, so they would mislead beside the removed people. */}
        {removed ? (
          <button type="button" className="crm-btn ghost sm" onClick={toggleRemoved}>← Back to Leads</button>
        ) : (
          <>
            <div className="crm-modeswitch" style={{ marginRight: 2 }}>
              <button type="button" className={`crm-modeswitch-btn${mode === "list" ? " is-active" : ""}`} onClick={() => setMode("list")}>List</button>
              <button type="button" className={`crm-modeswitch-btn${mode === "board" ? " is-active" : ""}`} onClick={() => setMode("board")}>Board</button>
            </div>
            {isLocal && canEditLeads && list.data.length === 0 && count("") === 0 && <button type="button" className="crm-btn ghost sm" onClick={seed} disabled={seeding}>{seeding ? "Seeding…" : "Seed Demo Leads"}</button>}
            {canEditLeads && <button type="button" className="crm-btn ghost sm" onClick={autoAssign} disabled={assigning}>{assigning ? "Assigning…" : "⚖ Auto-assign"}</button>}
            <button type="button" className="crm-btn ghost sm" onClick={() => setModal("duplicates")}>⧉ Duplicates</button>
            {isLocal && canEditLeads && <button type="button" className="crm-btn ghost sm" onClick={simWhatsapp} disabled={simming} title="Localhost test: simulate a customer messaging your WhatsApp">{simming ? "…" : "📲 Simulate WhatsApp"}</button>}
            {canEditLeads && <input ref={fileRef} type="file" hidden accept=".csv,text/csv" onChange={onImport} />}
            {canEditLeads && <button type="button" className="crm-btn ghost sm" onClick={() => fileRef.current?.click()} disabled={importing}>{importing ? "Importing…" : "⤓ Import CSV"}</button>}
            <button type="button" className="crm-btn ghost sm" onClick={exportCsv}>⤒ Export CSV</button>
            {canEditLeads && <button type="button" className="crm-btn primary sm" onClick={() => setModal("create")}>+ New Lead</button>}
          </>
        )}
      </div>

      {removed && <div className="crm-note"><span>👥</span><span><b>Not in Leads.</b> These people were taken out of Leads as existing contacts. Their chats are still in the Inbox — open a row to see the history or put the person back.</span></div>}

      <div className="crm-grid">
        {mode === "board" && !removed ? (
          <KanbanBoard rows={rows ?? []} statuses={opt.statuses} selected={selected} onSelect={openDetail} onMove={moveLead} canMove={canEditLeads} />
        ) : (
          <div className="crm-table-wrap">
            <table className="crm-table crm-ls-tbl">
              <thead>
                <tr><th>Lead No.</th><th>Customer</th><th title="When this lead came in">Date</th><th>Owner</th><th>Source</th><th>Status</th><th>Est. Value</th></tr>
              </thead>
              <tbody>
                {!rows ? (
                  <tr><td colSpan={7} className="crm-muted" style={{ padding: 16 }}>Loading…</td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={7} className="crm-muted" style={{ padding: 16 }}>{removed ? "No existing contacts match." : noLeads}</td></tr>
                ) : (
                  rows.map((l) => (
                    <tr key={l.id} className={`crm-row${selected === l.id ? " is-active" : ""}`} onClick={() => openDetail(l.id)}>
                      <td className="crm-mono crm-ls-nw">{l.leadNo}</td>
                      <td>{l.customerName}{contactOf(l) && <div className="crm-muted sm">{contactOf(l)}</div>}</td>
                      <td style={{ whiteSpace: "nowrap" }}><CameIn iso={l.createdAt} /></td>
                      <td><span className="crm-pill"><span className="crm-avatar" style={{ width: 24, height: 24, fontSize: 9 }}>{initials(l.currentOwnerName || "?")}</span>{l.currentOwnerName || "—"}</span></td>
                      <td className="sm">
                        {isUnknownSource(l.source) && removed ? (
                          <span className="crm-muted">Unknown</span>
                        ) : isUnknownSource(l.source) ? (
                          <span className="crm-badge crm-badge-amber" title="Nobody has confirmed how this customer found us yet — ask them">Unknown — ask customer</span>
                        ) : (
                          <span className="crm-ls-src"><span className="crm-ls-dot" style={{ background: SOURCE_COLOR[l.source!] ?? "#64748b" }} />{sourceLabel(l.source)}</span>
                        )}
                        {l.sourceDetail && <div className="crm-muted crm-ls-detail" title={l.sourceDetail}>{l.sourceDetail}</div>}
                      </td>
                      <td><Badge status={l.status} label={titleCase(l.status)} /></td>
                      <td className="crm-mono crm-ls-nw">{rm(l.estValue)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="crm-draw">
          {selected == null ? (
            <div className="crm-draw-empty">Select a lead to see its ownership history, handover trail and linked deals.</div>
          ) : !detail ? (
            <p className="crm-muted">Loading…</p>
          ) : (
            <LeadDetail detail={detail} onEdit={() => setModal("edit")} onReassign={() => setModal("reassign")} onConvert={() => setModal("convert")} onRefresh={reread} onRefused={onRefused} onMoved={onMoved} onOpen={openDetail} onContacted={() => logContact(detail.data.id)} isLocal={isLocal} />
          )}
        </div>
      </div>

      {modal === "create" && <LeadFormModal options={opt} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); load(); openDetail(id); }} />}
      {modal === "edit" && detail && <EditLeadModal detail={detail} options={opt} onClose={() => setModal(null)} onRefused={onRefused} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "reassign" && detail && <ReassignModal detail={detail} options={opt} onClose={() => setModal(null)} onRefused={onRefused} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "convert" && detail && <ConvertModal detail={detail} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "duplicates" && <DuplicatesModal canMerge={canEditLeads} onClose={() => setModal(null)} onMerged={refresh} />}
      {lostAsk && (
        <LostReasonModal
          leadLabel={lostAsk.label}
          onCancel={() => setLostAsk(null)}
          onConfirm={async (reason, note) => { const id = lostAsk.id; setLostAsk(null); await moveLead(id, "lost", { reason, note }); }}
        />
      )}
    </div>
  );
}

function Badge({ status, label }: { status: string; label: string }) {
  return <span className={`crm-badge crm-badge-${STATUS_BADGE[status] ?? "muted"}`}>{label}</span>;
}

function LeadDetail({ detail, onEdit, onReassign, onConvert, onRefresh, onRefused, onMoved, onOpen, onContacted, isLocal }: { detail: CrmLeadDetail; onEdit: () => void; onReassign: () => void; onConvert: () => void; onRefresh: () => void; onRefused: (e: unknown) => void; onMoved: (row: CrmLead) => Promise<void>; onOpen: (id: number) => void; onContacted: () => void; isLocal: boolean }) {
  const l = detail.data;
  // Deep-link to this lead's live Inbox conversation (completes the Leads↔Inbox round-trip), gated on
  // the viewer's Inbox grant so it isn't a dead link for leads-only admins.
  const router = useRouter();
  const { user } = useAuth();
  const canInbox = Boolean(user?.isSuperAdmin) || Boolean(((user?.adminPermissions ?? {}) as Record<string, string>)["crm-inbox"]);
  // Out of Leads (existing contact, or merged away) → everything here is read-only except putting it back.
  const inactive = l.active === false;
  const canOperateLeads = canOperate(user, "crm-leads");
  const canEditLeads = canOperateLeads && !inactive;
  const [moving, setMoving] = useState(false);
  const [moveErr, setMoveErr] = useState<{ text: string; leadId?: number; leadNo?: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const outRef = useRef<HTMLDivElement>(null);
  const justMoved = useRef(false);
  // The button sits far below the banner (most of all on a phone): bring the banner with its undo into view.
  useEffect(() => { if (inactive && justMoved.current) outRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); justMoved.current = false; }, [inactive]);
  const move = async () => {
    if (moving || (!inactive && !confirm(removeLeadConfirm(l.customerName, l.status === "won", l.wonAmount)))) return;
    setMoving(true); setMoveErr(null);
    try {
      const r = await (inactive ? api.adminCrmMoveLead(l.id, "restore") : removeAsking((together) => api.adminCrmMoveLead(l.id, "existing", together)));
      justMoved.current = true;
      await onMoved(r.data); // still busy until the list and this drawer show the result
    } catch (e) {
      const text = e instanceof ApiError ? e.message : inactive ? "Could not put this lead back." : "Could not remove this lead.";
      const { leadId, leadNo } = e as { leadId?: number; leadNo?: string }; // another lead with the number is in the way → which one
      if (alive.current) setMoveErr({ text, leadId, leadNo });
      else alert(`${l.customerName}: ${text}`);
    } finally { setMoving(false); }
  };
  const moveErrBox = moveErr && (
    <div className="crm-err">
      {moveErr.text}
      {moveErr.leadId != null && <> <button type="button" className="crm-ls-jump" onClick={() => onOpen(moveErr.leadId!)}>Open {moveErr.leadNo ?? "that lead"}</button></>}
    </div>
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    setUploading(true);
    try { await api.adminCrmUploadLeadFile(l.id, f); onRefresh(); }
    catch (err) { alert(err instanceof ApiError ? err.message : "Upload failed."); }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ""; }
  };
  const delFile = async (fid: number) => { try { await api.adminCrmDeleteLeadFile(l.id, fid); onRefresh(); } catch { /* ignore */ } };
  return (
    <>
      <div className="crm-draw-head">
        <div><h3>{l.customerName}</h3><span className="crm-mono sm crm-muted">{l.leadNo}</span></div>
        <Badge status={l.status} label={titleCase(l.status)} />
      </div>

      {inactive && (
        <div className="crm-note crm-ls-out" ref={outRef}>
          <span>👥</span>
          <div>
            <b>{l.inactiveReason === "merged" ? "Merged into another lead" : l.inactiveReason === "existing" ? "Not in Leads — existing contact" : "Not in Leads"}</b>
            <div>{l.inactiveReason === "merged" ? "Its chats, tasks and history moved there." : "The chat stays in the Inbox. New messages from this number don't create a lead, and this one is not counted in the lead reports."}</div>
            {l.inactiveReason === "existing" && canOperateLeads && <button type="button" className="crm-btn primary sm" onClick={move} disabled={moving}>{moving ? "Putting back…" : "↩ Put back in Leads"}</button>}
            {moveErrBox}
          </div>
        </div>
      )}

      <div className="crm-draw-body">
        <Kv label="Current Owner" value={l.currentOwnerName || "Unassigned"} />
        <Kv label="Original Owner" value={l.originalOwnerName || l.currentOwnerName || "—"} />
        <Kv label="Assigned WhatsApp Number" value={detail.number ? detail.number.phoneNumber : "—"} />
        <Kv label="Contact" value={contactOf(l) || "—"} />
        {l.company && <Kv label="Company" value={l.company} />}
        <SourceRow lead={l} canEdit={canEditLeads} onChanged={onRefresh} onRefused={onRefused} />
        <Kv label="Est. Value" value={rm(l.estValue)} />
        {l.grade && <Kv label="Grade (档次)" value={titleCase(l.grade)} />}
        <div className="crm-kv"><span className="crm-kv-l">Marketing Consent (PDPA)</span><span className="crm-kv-v">
          <span className={`crm-badge crm-badge-${l.marketingConsent === "given" ? "green" : l.marketingConsent === "withdrawn" ? "red" : "muted"}`}>{titleCase(l.marketingConsent || "unknown")}</span>
          {l.consentSource ? <span className="crm-muted sm"> · {l.consentSource}</span> : null}
        </span></div>
        <Kv label="Assigned At" value={fmtDate(l.assignedAt)} />
        <Kv label="Last Contact" value={fmtDate(l.lastContactAt)} />
        <Kv label="Next Follow-up" value={fmtDay(l.nextFollowupAt)} />
        {l.status === "won" && l.wonAt && <Kv label="Won" value={`${fmtDay(l.wonAt)}${l.wonAmount != null ? ` · ${rm(l.wonAmount)}` : ""}`} />}
        {l.status === "lost" && <Kv label="Lost Reason" value={`${lostReasonLabel(l.lostReason)}${l.lostNote ? ` — ${l.lostNote}` : ""}`} />}
        {l.notes && <Kv label="Notes" value={l.notes} />}
      </div>

      <div className="crm-draw-actions">
        {detail.conversationId && canInbox && <button type="button" className="crm-btn ghost sm" onClick={() => router.push(`/admin/crm?view=inbox&conversation=${detail.conversationId}`)}>💬 Open Conversation</button>}
        {l.customerPhone && <a className="crm-btn ghost sm" href={`https://wa.me/${l.customerPhone.replace(/[^\d]/g, "")}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        {l.customerPhone && <a className="crm-btn ghost sm" href={`tel:${l.customerPhone}`}>📞 Call</a>}
        {canEditLeads && <button type="button" className="crm-btn ghost sm" onClick={onContacted}>✓ Log Contact</button>}
      </div>
      {canEditLeads && (
        <div className="crm-draw-actions">
          <button type="button" className="crm-btn ghost sm" onClick={onEdit}>✎ Edit</button>
          <button type="button" className="crm-btn primary sm" onClick={onReassign}>⇄ Reassign / Handover</button>
          {/* `active` is missing on a server without the feature → no button that would only fail. */}
          {l.active != null && <button type="button" className="crm-btn ghost sm crm-ls-quiet" onClick={move} disabled={moving} title="Not a new enquiry? Take this person out of Leads — the chat stays in the Inbox">{moving ? "Removing…" : "Existing contact — remove from Leads"}</button>}
        </div>
      )}
      {!inactive && moveErrBox && <div style={{ marginBottom: 10 }}>{moveErrBox}</div>}
      {l.linkedOmsNo ? (
        <div className="crm-note" style={{ marginBottom: 10 }}><span>🔗</span><span>Converted to OMS <b>{l.linkedOmsNo}</b>.</span></div>
      ) : isLocal && canEditLeads ? (
        <button type="button" className="crm-btn primary sm" style={{ width: "100%", justifyContent: "center", marginBottom: 10 }} onClick={onConvert}>⇅ Convert to OMS Job (Won)</button>
      ) : null}

      {detail.jobs.length > 0 && (
        <>
          <div className="crm-sec-title">Linked Deals &amp; OMS Jobs</div>
          <div className="crm-devices">
            {detail.jobs.map((j, i) => (
              <div key={i} className="crm-device">
                <span className="crm-mono">{j.omsNo}<span className="crm-muted sm"> · {titleCase(j.status)}</span></span>
                <span className="crm-mono">{rm(j.sales)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* #4 Storefront orders this lead turned into (auto-matched by phone, or linked by hand). */}
      <LinkedOrders key={`${l.id}-${l.status}`} leadId={l.id} canEdit={canEditLeads} onChanged={onRefresh} />

      <div className="crm-sec-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Files &amp; Attachments</span>
        {canEditLeads && <input ref={fileRef} type="file" hidden accept="image/*,.pdf,.ai,.eps,.doc,.docx,.xls,.xlsx" onChange={onFile} />}
        {canEditLeads && <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 9px", fontSize: 11 }} onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? "…" : "📎 Upload"}</button>}
      </div>
      {!detail.files || detail.files.length === 0 ? <span className="crm-muted sm">No files.</span> : (
        <div className="crm-devices">
          {detail.files.map((fl) => (
            <div key={fl.id} className="crm-device">
              <a href={fl.url} target="_blank" rel="noreferrer" style={{ color: "var(--cyan)", textDecoration: "none", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fl.kind === "photo" ? "🖼" : fl.kind === "quotation" ? "🧾" : fl.kind === "artwork" ? "🎨" : "📄"} {fl.name}<span className="crm-muted sm"> · {titleCase(fl.kind)}</span></a>
              {canEditLeads && <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 7px" }} onClick={() => delFile(fl.id)}>✕</button>}
            </div>
          ))}
        </div>
      )}

      {detail.tasks && detail.tasks.length > 0 && (
        <>
          <div className="crm-sec-title">Follow-up Tasks</div>
          <div className="crm-devices">
            {detail.tasks.map((t) => (
              <div key={t.id} className="crm-device">
                <span style={t.status === "done" ? { textDecoration: "line-through", opacity: 0.7 } : {}}>{t.title}{t.dueDate ? <span className="crm-muted sm"> · due {t.dueDate}</span> : ""}{t.assignedEmployeeName ? <span className="crm-muted sm"> · {t.assignedEmployeeName}</span> : ""}</span>
                <span className={`crm-badge crm-badge-${t.status === "done" ? "green" : t.status === "open" ? "cyan" : "muted"}`}>{titleCase(t.status)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="crm-sec-title">Ownership &amp; Handover History</div>
      {detail.events.length === 0 ? <span className="crm-muted sm">No history.</span> : (
        <div className="crm-timeline">
          {detail.events.map((e) => (
            <div key={e.id} className="crm-tl">
              <span className="crm-tl-dot" style={{ background: e.type === "owner_changed" ? "#f59e0b" : e.type === "status_changed" ? "#a855f7" : e.type === "created" || e.type === "restored" ? "#22c55e" : e.type === "order_linked" ? "#38bdf8" : e.type === "source_changed" ? "#14b8a6" : "#64748b" }} />
              <div className="crm-tl-body">
                <b>{eventLabel(e)}</b>
                <div className="crm-tl-meta">{fmtDate(e.at)}{e.actorName ? ` · by ${e.actorName}` : ""}{e.authorizedByName && e.authorizedByName !== e.actorName ? ` · auth ${e.authorizedByName}` : ""}</div>
                {e.reason && <div className="crm-tl-note"><b>Reason:</b> {e.reason}</div>}
                {e.handoverNotes && <div className="crm-tl-note"><b>Handover:</b> {e.handoverNotes}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function eventLabel(e: { type: string; from: string | null; to: string | null; previousOwnerName: string | null; newOwnerName: string | null }) {
  // The owner is newOwnerName; a WhatsApp-ingested lead stores "Inbound WhatsApp from …" in `to`, which is not an owner.
  if (e.type === "created") return e.newOwnerName ? `Lead created — owner ${e.newOwnerName}` : `Lead created${e.to ? ` — ${e.to}` : ""}`;
  if (e.type === "owner_changed") return `Ownership: ${e.previousOwnerName || "—"} → ${e.newOwnerName || "—"}`;
  if (e.type === "status_changed") return `Status: ${titleCase(e.from)} → ${titleCase(e.to)}`;
  if (e.type === "contacted") return "Contact logged";
  if (e.type === "marked_existing") return "Removed from Leads — existing contact";
  if (e.type === "restored") return "Put back in Leads";
  if (e.type === "number_assigned") return "WhatsApp number assigned";
  if (e.type === "order_linked") return `Storefront order linked${e.to ? ` — ${e.to}` : ""}`;
  if (e.type === "order_unlinked") return `Storefront order unlinked${e.from ? ` — ${e.from}` : ""}`;
  if (e.type === "source_changed") {
    // from = null → first attribution; from == to → re-checked and kept (e.g. Google confirmed).
    if (!e.from) return `Source: ${sourceLabel(e.to)}`;
    if (sourceLabel(e.from) === sourceLabel(e.to)) return `Source confirmed: ${sourceLabel(e.to)}`;
    return `Source: ${sourceLabel(e.from)} → ${sourceLabel(e.to)}`;
  }
  return titleCase(e.type);
}

function Kv({ label, value }: { label: string; value: string }) {
  return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{value}</span></div>;
}

/**
 * Lead source in the drawer: how it was detected (+ the Facebook ad / post it came from), and — while it is still
 * Unknown — one-tap answers for the salesperson once they've asked the customer how they found us.
 */
function SourceRow({ lead, canEdit, onChanged, onRefused }: { lead: CrmLead; canEdit: boolean; onChanged: () => void; onRefused: (e: unknown) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (lead.active !== false) setErr(null); }, [lead.active]); // back in Leads → "put it back first" is done
  const unknown = isUnknownSource(lead.source);
  const ask = unknown && lead.active !== false; // nothing to find out about someone who is not a lead any more
  const url = httpUrl(lead.sourceUrl);
  const isPost = /^(facebook|instagram) post\b/i.test(lead.sourceDetail || "");
  const pick = async (s: string) => {
    setBusy(s); setErr(null);
    try { await api.adminCrmUpdateLead(lead.id, { source: s }); onChanged(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "Could not save the source."); onRefused(e); }
    finally { setBusy(null); }
  };
  return (
    <div className="crm-kv">
      <span className="crm-kv-l">Source</span>
      <span className="crm-kv-v">
        {ask ? (
          <span className="crm-badge crm-badge-amber">Unknown — ask customer</span>
        ) : unknown ? "Unknown" : (
          <span className="crm-ls-src"><span className="crm-ls-dot" style={{ background: SOURCE_COLOR[lead.source!] ?? "#64748b" }} />{sourceLabel(lead.source)}</span>
        )}
      </span>
      {(lead.sourceDetail || url) && (
        <span className="crm-muted sm crm-ls-dtl">
          {lead.sourceDetail}
          {url && <>{lead.sourceDetail ? " · " : ""}<a className="crm-ls-link" href={url} target="_blank" rel="noreferrer noopener">{isPost ? "View post ↗" : "View ad ↗"}</a></>}
        </span>
      )}
      {ask && (canEdit ? (
        <div className="crm-ls-ask">
          <span className="crm-muted sm">Customer says:</span>
          {CONFIRM_SOURCES.map((s) => (
            <button key={s} type="button" className="crm-chip" disabled={busy !== null} onClick={() => pick(s)}>{busy === s ? "Saving…" : SOURCE_LABEL[s]}</button>
          ))}
        </div>
      ) : (
        <span className="crm-muted sm">Ask the customer how they found us (Facebook, Google, a referral…).</span>
      ))}
      {err && <div className="crm-err" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}

/** #6 Inline lost-reason fields for the New / Edit lead forms (shown when Status = Lost). */
function LostReasonFields({ reason, note, onReason, onNote }: { reason: string; note: string; onReason: (v: string) => void; onNote: (v: string) => void }) {
  return (
    <>
      <label className="crm-field"><span>Lost Reason *</span>
        <select value={reason} onChange={(e) => onReason(e.target.value)}>
          <option value="">— Why was it lost? —</option>
          {LOST_REASONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
      </label>
      <label className="crm-field"><span>Lost Note</span><input value={note} maxLength={255} onChange={(e) => onNote(e.target.value)} placeholder="optional detail" /></label>
    </>
  );
}

function LeadFormModal({ options, onClose, onSaved }: { options: CrmLeadOptions; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ customerName: "", customerPhone: "", company: "", source: "unknown", status: "new", owner: "", number: 0, estValue: "", nextFollowupAt: "", linkedOmsNo: "", notes: "", lostReason: "", lostNote: "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const needsLostReason = f.status === "lost" && !f.lostReason;

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const e = options.employees.find((x) => x.name === f.owner);
      const r = await api.adminCrmCreateLead({
        customerName: f.customerName, customerPhone: f.customerPhone || null, company: f.company || null,
        source: f.source, status: f.status, whatsappNumberId: f.number || null,
        currentOwnerId: e?.id ?? null, currentOwnerName: f.owner || null,
        estValue: f.estValue ? Number(f.estValue) : null, nextFollowupAt: f.nextFollowupAt || null,
        linkedOmsNo: f.linkedOmsNo || null, notes: f.notes || null,
        ...(f.status === "lost" ? { lostReason: f.lostReason || null, lostNote: f.lostNote || null } : {}),
      });
      onSaved(r.data.id);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <Modal title="New Lead" onClose={onClose}>
      <div className="crm-form-grid">
        <label className="crm-field"><span>Customer Name *</span><input value={f.customerName} onChange={(e) => set("customerName", e.target.value)} /></label>
        <label className="crm-field"><span>Phone</span><input value={f.customerPhone} onChange={(e) => set("customerPhone", e.target.value)} /></label>
        <label className="crm-field"><span>Company</span><input value={f.company} onChange={(e) => set("company", e.target.value)} /></label>
        <label className="crm-field"><span>Source</span>
          <select value={f.source} onChange={(e) => set("source", e.target.value)}>{options.sources.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}</select>
        </label>
        <label className="crm-field"><span>Status</span>
          <select value={f.status} onChange={(e) => set("status", e.target.value)}>{options.statuses.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
        </label>
        <label className="crm-field"><span>Owner</span>
          <select value={f.owner} onChange={(e) => set("owner", e.target.value)}>
            <option value="">— Unassigned —</option>{options.employees.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
          </select>
        </label>
        <label className="crm-field"><span>WhatsApp Number</span>
          <select value={f.number} onChange={(e) => set("number", Number(e.target.value))}>
            <option value={0}>— None —</option>{options.numbers.map((n) => <option key={n.id} value={n.id}>{n.phoneNumber}</option>)}
          </select>
        </label>
        <label className="crm-field"><span>Est. Value (RM)</span><input type="number" value={f.estValue} onChange={(e) => set("estValue", e.target.value)} /></label>
        <label className="crm-field"><span>Next Follow-up</span><input type="date" value={f.nextFollowupAt} onChange={(e) => set("nextFollowupAt", e.target.value)} /></label>
        <label className="crm-field"><span>Linked OMS No.</span><input value={f.linkedOmsNo} onChange={(e) => set("linkedOmsNo", e.target.value)} /></label>
        {f.status === "lost" && <LostReasonFields reason={f.lostReason} note={f.lostNote} onReason={(v) => set("lostReason", v)} onNote={(v) => set("lostNote", v)} />}
        <label className="crm-field crm-span2"><span>Notes</span><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span className="crm-muted sm">{needsLostReason ? "Pick why it was lost to save." : ""}</span><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !f.customerName.trim() || needsLostReason}>{saving ? "Saving…" : "Create Lead"}</button></div>
    </Modal>
  );
}

function EditLeadModal({ detail, options, onClose, onSaved, onRefused }: { detail: CrmLeadDetail; options: CrmLeadOptions; onClose: () => void; onSaved: () => void; onRefused: (e: unknown) => void }) {
  const l = detail.data;
  // As they were when the form opened: the drawer behind it may be re-read meanwhile.
  const [opened] = useState({ source: l.source || "unknown", status: l.status });
  const [f, setF] = useState({ customerName: l.customerName, customerPhone: l.customerPhone || "", company: l.company || "", ...opened, number: l.whatsappNumberId || 0, estValue: l.estValue != null ? String(l.estValue) : "", nextFollowupAt: l.nextFollowupAt || "", linkedOmsNo: l.linkedOmsNo || "", notes: l.notes || "", grade: l.grade || "", marketingConsent: l.marketingConsent || "unknown", consentSource: l.consentSource || "", lostReason: l.lostReason || "", lostNote: l.lostNote || "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  // Newly moving to Lost requires a reason; an already-lost lead may keep "Unspecified" (legacy data).
  const needsLostReason = f.status === "lost" && opened.status !== "lost" && !f.lostReason;

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      await api.adminCrmUpdateLead(l.id, {
        customerName: f.customerName, customerPhone: f.customerPhone || null, company: f.company || null,
        whatsappNumberId: f.number || null,
        estValue: f.estValue === "" ? null : Number(f.estValue), nextFollowupAt: f.nextFollowupAt || null,
        linkedOmsNo: f.linkedOmsNo || null, notes: f.notes || null,
        grade: f.grade || null, marketingConsent: f.marketingConsent, consentSource: f.consentSource || null,
        // Source and status only when changed HERE: the form's copy may be stale (a later ad click, a colleague
        // confirming the source in the Inbox or closing the deal). Re-sending it would undo that, and wipe the
        // detected ad / post detail or the won amount.
        ...(f.source !== opened.source ? { source: f.source } : {}),
        ...(f.status !== opened.status ? { status: f.status } : {}),
        ...(f.status === "lost" ? { lostReason: f.lostReason || null, lostNote: f.lostNote || null } : {}),
      });
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); onRefused(e); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Edit — ${l.leadNo}`} onClose={onClose}>
      <div className="crm-form-grid">
        <label className="crm-field"><span>Customer Name</span><input value={f.customerName} onChange={(e) => set("customerName", e.target.value)} /></label>
        <label className="crm-field"><span>Phone</span><input value={f.customerPhone} onChange={(e) => set("customerPhone", e.target.value)} /></label>
        <label className="crm-field"><span>Company</span><input value={f.company} onChange={(e) => set("company", e.target.value)} /></label>
        <label className="crm-field"><span>Source</span>
          <select value={f.source} onChange={(e) => set("source", e.target.value)}>{options.sources.map((s) => <option key={s} value={s}>{sourceLabel(s)}</option>)}</select>
        </label>
        <label className="crm-field"><span>Status</span>
          <select value={f.status} onChange={(e) => set("status", e.target.value)}>{options.statuses.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
        </label>
        <label className="crm-field"><span>WhatsApp Number</span>
          <select value={f.number} onChange={(e) => set("number", Number(e.target.value))}>
            <option value={0}>— None —</option>{options.numbers.map((n) => <option key={n.id} value={n.id}>{n.phoneNumber}</option>)}
          </select>
        </label>
        <label className="crm-field"><span>Est. Value (RM)</span><input type="number" value={f.estValue} onChange={(e) => set("estValue", e.target.value)} /></label>
        <label className="crm-field"><span>Grade (档次)</span>
          <select value={f.grade} onChange={(e) => set("grade", e.target.value)}><option value="">—</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option></select>
        </label>
        <label className="crm-field"><span>Next Follow-up</span><input type="date" value={f.nextFollowupAt} onChange={(e) => set("nextFollowupAt", e.target.value)} /></label>
        <label className="crm-field"><span>Linked OMS No.</span><input value={f.linkedOmsNo} onChange={(e) => set("linkedOmsNo", e.target.value)} /></label>
        <label className="crm-field"><span>Marketing Consent (PDPA)</span>
          <select value={f.marketingConsent} onChange={(e) => set("marketingConsent", e.target.value)}><option value="unknown">Unknown</option><option value="given">Given</option><option value="withdrawn">Withdrawn</option></select>
        </label>
        <label className="crm-field"><span>Consent Source</span><input value={f.consentSource} onChange={(e) => set("consentSource", e.target.value)} placeholder="Facebook lead form / verbal…" /></label>
        {f.status === "lost" && <LostReasonFields reason={f.lostReason} note={f.lostNote} onReason={(v) => set("lostReason", v)} onNote={(v) => set("lostNote", v)} />}
        <label className="crm-field crm-span2"><span>Notes</span><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span className="crm-muted sm">{needsLostReason ? "Pick why it was lost to save." : "Changing status is recorded in the lead history."}</span><button type="button" className="crm-btn primary" onClick={save} disabled={saving || needsLostReason}>{saving ? "Saving…" : "Save"}</button></div>
    </Modal>
  );
}

function ReassignModal({ detail, options, onClose, onSaved, onRefused }: { detail: CrmLeadDetail; options: CrmLeadOptions; onClose: () => void; onSaved: () => void; onRefused: (e: unknown) => void }) {
  const l = detail.data;
  const [owner, setOwner] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const e = options.employees.find((x) => x.name === owner);
      await api.adminCrmReassignLead(l.id, { newOwnerId: e?.id ?? null, newOwnerName: owner, reason, handoverNotes: notes || null });
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Reassign failed."); onRefused(e); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Reassign — ${l.leadNo}`} onClose={onClose}>
      <p className="crm-muted sm" style={{ margin: "0 0 12px" }}>
        Current owner: <b>{l.currentOwnerName || "Unassigned"}</b>. Customer history is never deleted on handover — the change is recorded with the reason and authorising admin.
      </p>
      <div className="crm-form-grid">
        <label className="crm-field crm-span2"><span>New Owner *</span>
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">— Select employee —</option>
            {options.employees.filter((e) => e.name !== l.currentOwnerName).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
          </select>
        </label>
        <label className="crm-field crm-span2"><span>Reassignment Reason *</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Resignation, role change, leave coverage" /></label>
        <label className="crm-field crm-span2"><span>Handover Notes</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Outstanding follow-ups, pending quotations, context for the new owner…" /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !owner || !reason.trim()}>{saving ? "Saving…" : "Confirm Handover"}</button></div>
    </Modal>
  );
}

function KanbanBoard({ rows, statuses, selected, onSelect, onMove, canMove }: { rows: CrmLead[]; statuses: { key: string; label: string }[]; selected: number | null; onSelect: (id: number) => void; onMove: (id: number, status: string) => void; canMove: boolean }) {
  const [over, setOver] = useState<string | null>(null);
  // The dragged lead id travels in dataTransfer (not React state), so the drop
  // handler never reads a stale value and it works even without a re-render.
  const drop = (status: string, e: React.DragEvent) => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData("text/plain"));
    setOver(null);
    if (!canMove) return; // view-only: cards are not draggable, and a stray drop changes nothing
    if (id && rows.find((r) => r.id === id)?.status !== status) onMove(id, status);
  };
  return (
    <div className="crm-kanban">
      {statuses.map((st) => {
        const cards = rows.filter((r) => r.status === st.key);
        return (
          <div
            key={st.key}
            className={`crm-kan-col${over === st.key ? " is-over" : ""}`}
            onDragOver={(e) => { if (!canMove) return; e.preventDefault(); setOver(st.key); }}
            onDragLeave={() => setOver((o) => (o === st.key ? null : o))}
            onDrop={(e) => drop(st.key, e)}
          >
            <div className="crm-kan-h"><span className="crm-dot" style={{ background: STATUS_DOT[st.key] }} /> {st.label} <b>{cards.length}</b></div>
            <div className="crm-kan-body">
              {cards.map((c) => (
                <div
                  key={c.id}
                  className={`crm-kan-card${selected === c.id ? " is-active" : ""}`}
                  draggable={canMove}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(c.id)); e.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => setOver(null)}
                  onClick={() => onSelect(c.id)}
                >
                  <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                    <div className="crm-kan-cust" style={{ flex: 1, minWidth: 0 }}>{c.customerName}</div>
                    <CameInShort iso={c.createdAt} />
                  </div>
                  <div className="crm-kan-meta">{c.leadNo}{isUnknownSource(c.source) ? <span className="crm-ls-unk" title="Source unknown — ask the customer"> · ⚠ Unknown</span> : ` · ${sourceLabel(c.source)}`}</div>
                  <div className="crm-kan-foot">
                    <span className="crm-pill"><span className="crm-avatar" style={{ width: 20, height: 20, fontSize: 8 }}>{initials(c.currentOwnerName || "?")}</span></span>
                    <span className="crm-mono sm">{rm(c.estValue)}</span>
                    {c.grade && <span className="crm-dot" style={{ background: c.grade === "hot" ? "#ef4444" : c.grade === "warm" ? "#f59e0b" : "#3b82f6" }} title={c.grade} />}
                  </div>
                </div>
              ))}
              {cards.length === 0 && <div className="crm-kan-empty">—</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ConvertModal({ detail, onClose, onSaved }: { detail: CrmLeadDetail; onClose: () => void; onSaved: () => void }) {
  const l = detail.data;
  const [omsNo, setOmsNo] = useState(l.linkedOmsNo || "");
  const [fulfilment, setFulfilment] = useState("installation");
  const [amount, setAmount] = useState(l.wonAmount != null ? String(l.wonAmount) : l.estValue != null ? String(l.estValue) : "");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const r = await api.adminCrmConvertToOms(l.id, { omsNo, fulfilmentType: fulfilment, salesAmount: amount ? Number(amount) : null, installAddress: address || null });
      alert(`OMS job ${r.omsNo} created and linked. Lead marked Won.`);
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Convert failed."); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Convert to OMS — ${l.leadNo}`} onClose={onClose}>
      <p className="crm-muted sm" style={{ margin: "0 0 12px" }}>Creates an OMS job for <b>{l.customerName}</b>, links it to this lead and marks the lead <b>Won</b>. (Needs OMS edit access.)</p>
      <div className="crm-form-grid">
        <label className="crm-field"><span>Invoice / OMS No. *</span><input value={omsNo} onChange={(e) => setOmsNo(e.target.value)} placeholder="e.g. IV2611-050" /></label>
        <label className="crm-field"><span>Fulfilment</span>
          <select value={fulfilment} onChange={(e) => setFulfilment(e.target.value)}>
            <option value="installation">Installation</option><option value="delivery">Delivery</option><option value="collection">Collection</option>
          </select>
        </label>
        <label className="crm-field"><span>Sales Amount (RM)</span><input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="crm-field crm-span2"><span>Installation Address</span><input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={l.customerName} /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !omsNo.trim()}>{saving ? "Converting…" : "Create OMS Job"}</button></div>
    </Modal>
  );
}

function DuplicatesModal({ onClose, onMerged, canMerge }: { onClose: () => void; onMerged: () => void; canMerge: boolean }) {
  const [data, setData] = useState<CrmDuplicateList | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api.adminCrmDuplicates().then(setData).catch(() => {}); }, []);
  useEffect(() => load(), [load]);

  const merge = async (keepId: number, dropId: number, dropNo: string, keepNo: string) => {
    if (!confirm(`Merge ${dropNo} into ${keepNo}? ${dropNo}'s chats, tasks and history move onto ${keepNo} and ${dropNo} is retired. This cannot be undone.`)) return;
    setBusy(true);
    try { await api.adminCrmMergeLead(dropId, keepId); load(); onMerged(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Merge failed."); } finally { setBusy(false); }
  };

  return (
    <Modal title="Possible Duplicate Leads" onClose={onClose}>
      {!data ? <p className="crm-muted">Scanning…</p> : data.data.length === 0 ? (
        <p className="crm-muted sm">No duplicate leads found. 🎉</p>
      ) : (
        <>
          <p className="crm-muted sm" style={{ margin: "0 0 10px" }}>Leads sharing a phone number or exact name. Pick the record to <b>keep</b> — the others merge into it.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, maxHeight: 440, overflowY: "auto" }}>
            {data.data.map((cl) => {
              const keep = cl.leads[0];
              return (
                <div key={cl.key} className="crm-ov-card" style={{ padding: 11 }}>
                  <div className="crm-ov-card-h" style={{ marginBottom: 8 }}><span>{cl.by === "phone" ? "📞" : "👤"} {cl.value}</span><span className="crm-muted sm">{cl.leads.length} leads</span></div>
                  <div className="crm-devices">
                    {cl.leads.map((l, i) => (
                      <div key={l.id} className="crm-device">
                        <span className="crm-mono sm">{l.leadNo}<span className="crm-muted"> · {l.customer} · {titleCase(l.status)} · {l.owner || "—"}</span>{i === 0 && <span className="crm-verified"> · keep</span>}</span>
                        {i > 0 && canMerge && <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 9px" }} disabled={busy} onClick={() => merge(keep.id, l.id, l.leadNo, keep.leadNo)}>Merge → {keep.leadNo}</button>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Modal>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>{title}</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}
