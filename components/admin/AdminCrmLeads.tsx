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
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// Lead source (keys = the BE source list). WhatsApp leads are auto-attributed: a Facebook / Instagram ad or post
// click → Facebook, the Google ad's pre-filled message → Google, anything else → Unknown until the salesperson asks.
const SOURCE_LABEL: Record<string, string> = {
  unknown: "Unknown", facebook: "Facebook", google: "Google", referral: "Referral", walk_in: "Walk-in",
  web: "Website", phone: "Phone", whatsapp: "WhatsApp", other: "Other",
};
const SOURCE_COLOR: Record<string, string> = {
  facebook: "#1877f2", google: "#ea4335", referral: "#a855f7", walk_in: "#f59e0b", web: "#38bdf8", phone: "#94a3b8", whatsapp: "#25d366", other: "#94a3b8", // #64748b is reserved for Unknown
};
/** The answers a salesperson records after asking an Unknown customer how they found us. */
const CONFIRM_SOURCES = ["referral", "facebook", "google", "walk_in", "other"];
const isUnknownSource = (s: string | null | undefined) => !s || s === "unknown";
const sourceLabel = (s: string | null | undefined) => (!s || s === "unknown" ? "Unknown" : SOURCE_LABEL[s] ?? titleCase(s));
/** Only ever link out to http(s). */
const httpUrl = (u: string | null | undefined) => {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.href : null; } catch { return null; }
};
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

  const load = useCallback(() => {
    api.adminCrmLeads({ status: tab || undefined, owner: owner || undefined, number: number || undefined, search: search || undefined, source: source || undefined })
      .then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [tab, owner, number, search, source]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);

  const [detailNonce, setDetailNonce] = useState(0);
  const openDetail = useCallback((id: number) => { setSelected(id); setDetailNonce((n) => n + 1); }, []);
  // Fetch the selected lead's detail OFF `selected` (not inline in openDetail) so a deep-link that sets
  // the selection during mount still loads the drawer even when the mount-time fetch result is lost to a
  // StrictMode remount or the router.replace that clears the ?lead= param. `selected` is the source of truth.
  useEffect(() => {
    if (selected == null) { setDetail(null); return; }
    let alive = true;
    setDetail(null);
    api.adminCrmLead(selected).then((d) => { if (alive) setDetail(d); }).catch(() => {});
    return () => { alive = false; };
  }, [selected, detailNonce]);
  const refresh = () => { load(); if (selected != null) setDetailNonce((n) => n + 1); };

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
    try { await api.adminCrmUpdateLead(id, lost ? { status, lostReason: lost.reason, lostNote: lost.note || null } : { status }); refresh(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); }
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
      alert(r.created ? `New lead ${r.leadNo} created from ${phone}.` : `${phone} already existed — logged a new incoming message on ${r.leadNo}.`);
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

  if (err) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  const opt = list.options;
  const count = (k: string) => (k === "" ? list.summary.total : list.summary.byStatus[k] ?? 0);
  const unknownCount = list.unknownSourceCount ?? 0;

  return (
    <div>
      <style>{LS_CSS}</style>
      <div className="crm-tabs" style={{ marginBottom: 12 }}>
        <button type="button" className={`crm-tab${tab === "" ? " is-active" : ""}`} style={{ padding: "6px 13px" }} onClick={() => setTab("")}>All <b style={{ marginLeft: 4 }}>{count("")}</b></button>
        {opt.statuses.map((st) => (
          <button key={st.key} type="button" className={`crm-tab${tab === st.key ? " is-active" : ""}`} style={{ padding: "6px 13px" }} onClick={() => setTab(tab === st.key ? "" : st.key)}>
            <span className="crm-dot" style={{ background: STATUS_DOT[st.key], display: "inline-block", marginRight: 6, verticalAlign: "middle" }} />{st.label} <b style={{ marginLeft: 2 }}>{count(st.key)}</b>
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
        {(unknownCount > 0 || source === "unknown") && (
          <button
            type="button"
            className={`crm-chip crm-ls-chip${source === "unknown" ? " is-active" : ""}`}
            onClick={() => setSource(source === "unknown" ? "" : "unknown")}
            title={source === "unknown" ? "Show every source again" : "Show only leads whose source is still unknown — ask these customers how they found us"}
          >
            ⚠ {unknownCount} lead{unknownCount === 1 ? "" : "s"} with unknown source{source === "unknown" ? " ✕" : ""}
          </button>
        )}
        <span style={{ flex: 1 }} />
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
      </div>

      <div className="crm-grid">
        {mode === "board" ? (
          <KanbanBoard rows={list.data} statuses={opt.statuses} selected={selected} onSelect={openDetail} onMove={moveLead} canMove={canEditLeads} />
        ) : (
          <div className="crm-table-wrap">
            <table className="crm-table">
              <thead>
                <tr><th>Lead No.</th><th>Customer</th><th>Owner</th><th>Source</th><th>Status</th><th>Est. Value</th></tr>
              </thead>
              <tbody>
                {list.data.length === 0 ? (
                  <tr><td colSpan={6} className="crm-muted" style={{ padding: 16 }}>No leads match. Create one or seed demo leads.</td></tr>
                ) : (
                  list.data.map((l) => (
                    <tr key={l.id} className={`crm-row${selected === l.id ? " is-active" : ""}`} onClick={() => openDetail(l.id)}>
                      <td className="crm-mono">{l.leadNo}</td>
                      <td>{l.customerName}{l.customerPhone && <div className="crm-muted sm">{l.customerPhone}</div>}</td>
                      <td><span className="crm-pill"><span className="crm-avatar" style={{ width: 24, height: 24, fontSize: 9 }}>{initials(l.currentOwnerName || "?")}</span>{l.currentOwnerName || "—"}</span></td>
                      <td className="sm">
                        {isUnknownSource(l.source) ? (
                          <span className="crm-badge crm-badge-amber" title="Nobody has confirmed how this customer found us yet — ask them">Unknown — ask customer</span>
                        ) : (
                          <span className="crm-ls-src"><span className="crm-ls-dot" style={{ background: SOURCE_COLOR[l.source!] ?? "#64748b" }} />{sourceLabel(l.source)}</span>
                        )}
                        {l.sourceDetail && <div className="crm-muted crm-ls-detail" title={l.sourceDetail}>{l.sourceDetail}</div>}
                      </td>
                      <td><Badge status={l.status} label={titleCase(l.status)} /></td>
                      <td className="crm-mono">{rm(l.estValue)}</td>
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
            <LeadDetail detail={detail} onEdit={() => setModal("edit")} onReassign={() => setModal("reassign")} onConvert={() => setModal("convert")} onRefresh={refresh} onContacted={async () => { await api.adminCrmUpdateLead(detail.data.id, { lastContact: true }); refresh(); }} isLocal={isLocal} />
          )}
        </div>
      </div>

      {modal === "create" && <LeadFormModal options={opt} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); load(); openDetail(id); }} />}
      {modal === "edit" && detail && <EditLeadModal detail={detail} options={opt} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "reassign" && detail && <ReassignModal detail={detail} options={opt} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "convert" && detail && <ConvertModal detail={detail} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "duplicates" && <DuplicatesModal canMerge={canEditLeads} onClose={() => setModal(null)} onMerged={() => load()} />}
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

function LeadDetail({ detail, onEdit, onReassign, onConvert, onRefresh, onContacted, isLocal }: { detail: CrmLeadDetail; onEdit: () => void; onReassign: () => void; onConvert: () => void; onRefresh: () => void; onContacted: () => void; isLocal: boolean }) {
  const l = detail.data;
  // Deep-link to this lead's live Inbox conversation (completes the Leads↔Inbox round-trip), gated on
  // the viewer's Inbox grant so it isn't a dead link for leads-only admins.
  const router = useRouter();
  const { user } = useAuth();
  const canInbox = Boolean(user?.isSuperAdmin) || Boolean(((user?.adminPermissions ?? {}) as Record<string, string>)["crm-inbox"]);
  const canEditLeads = canOperate(user, "crm-leads");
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

      <div className="crm-draw-body">
        <Kv label="Current Owner" value={l.currentOwnerName || "Unassigned"} />
        <Kv label="Original Owner" value={l.originalOwnerName || l.currentOwnerName || "—"} />
        <Kv label="Assigned WhatsApp Number" value={detail.number ? detail.number.phoneNumber : "—"} />
        <Kv label="Contact" value={l.customerPhone || "—"} />
        {l.company && <Kv label="Company" value={l.company} />}
        <SourceRow lead={l} canEdit={canEditLeads} onChanged={onRefresh} />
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
        </div>
      )}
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
      <LinkedOrders key={l.id} leadId={l.id} canEdit={canEditLeads} onChanged={onRefresh} />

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
              <span className="crm-tl-dot" style={{ background: e.type === "owner_changed" ? "#f59e0b" : e.type === "status_changed" ? "#a855f7" : e.type === "created" ? "#22c55e" : e.type === "order_linked" ? "#38bdf8" : e.type === "source_changed" ? "#14b8a6" : "#64748b" }} />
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

function eventLabel(e: { type: string; from: string | null; to: string | null; previousOwnerName: string | null; newOwnerName: string | null }) {
  // The owner is newOwnerName; a WhatsApp-ingested lead stores "Inbound WhatsApp from …" in `to`, which is not an owner.
  if (e.type === "created") return e.newOwnerName ? `Lead created — owner ${e.newOwnerName}` : `Lead created${e.to ? ` — ${e.to}` : ""}`;
  if (e.type === "owner_changed") return `Ownership: ${e.previousOwnerName || "—"} → ${e.newOwnerName || "—"}`;
  if (e.type === "status_changed") return `Status: ${titleCase(e.from)} → ${titleCase(e.to)}`;
  if (e.type === "contacted") return "Contact logged";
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
function SourceRow({ lead, canEdit, onChanged }: { lead: CrmLead; canEdit: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const unknown = isUnknownSource(lead.source);
  const url = httpUrl(lead.sourceUrl);
  const isPost = /^(facebook|instagram) post\b/i.test(lead.sourceDetail || "");
  const pick = async (s: string) => {
    setBusy(s); setErr(null);
    try { await api.adminCrmUpdateLead(lead.id, { source: s }); onChanged(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "Could not save the source."); }
    finally { setBusy(null); }
  };
  return (
    <div className="crm-kv">
      <span className="crm-kv-l">Source</span>
      <span className="crm-kv-v">
        {unknown ? (
          <span className="crm-badge crm-badge-amber">Unknown — ask customer</span>
        ) : (
          <span className="crm-ls-src"><span className="crm-ls-dot" style={{ background: SOURCE_COLOR[lead.source!] ?? "#64748b" }} />{sourceLabel(lead.source)}</span>
        )}
      </span>
      {(lead.sourceDetail || url) && (
        <span className="crm-muted sm crm-ls-dtl">
          {lead.sourceDetail}
          {url && <>{lead.sourceDetail ? " · " : ""}<a className="crm-ls-link" href={url} target="_blank" rel="noreferrer noopener">{isPost ? "View post ↗" : "View ad ↗"}</a></>}
        </span>
      )}
      {unknown && (canEdit ? (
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

function EditLeadModal({ detail, options, onClose, onSaved }: { detail: CrmLeadDetail; options: CrmLeadOptions; onClose: () => void; onSaved: () => void }) {
  const l = detail.data;
  const initialSource = l.source || "unknown";
  const [f, setF] = useState({ customerName: l.customerName, customerPhone: l.customerPhone || "", company: l.company || "", source: initialSource, status: l.status, number: l.whatsappNumberId || 0, estValue: l.estValue != null ? String(l.estValue) : "", nextFollowupAt: l.nextFollowupAt || "", linkedOmsNo: l.linkedOmsNo || "", notes: l.notes || "", grade: l.grade || "", marketingConsent: l.marketingConsent || "unknown", consentSource: l.consentSource || "", lostReason: l.lostReason || "", lostNote: l.lostNote || "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  // Newly moving to Lost requires a reason; an already-lost lead may keep "Unspecified" (legacy data).
  const needsLostReason = f.status === "lost" && l.status !== "lost" && !f.lostReason;

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      await api.adminCrmUpdateLead(l.id, {
        customerName: f.customerName, customerPhone: f.customerPhone || null, company: f.company || null,
        status: f.status, whatsappNumberId: f.number || null,
        estValue: f.estValue === "" ? null : Number(f.estValue), nextFollowupAt: f.nextFollowupAt || null,
        linkedOmsNo: f.linkedOmsNo || null, notes: f.notes || null,
        grade: f.grade || null, marketingConsent: f.marketingConsent, consentSource: f.consentSource || null,
        // Source only when changed HERE: the drawer's copy may be stale (a later ad click, or a colleague
        // confirming it in the Inbox) and re-sending it would undo that and wipe the detected ad / post detail.
        ...(f.source !== initialSource ? { source: f.source } : {}),
        ...(f.status === "lost" ? { lostReason: f.lostReason || null, lostNote: f.lostNote || null } : {}),
      });
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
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

function ReassignModal({ detail, options, onClose, onSaved }: { detail: CrmLeadDetail; options: CrmLeadOptions; onClose: () => void; onSaved: () => void }) {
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
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Reassign failed."); } finally { setSaving(false); }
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
                  <div className="crm-kan-cust">{c.customerName}</div>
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
