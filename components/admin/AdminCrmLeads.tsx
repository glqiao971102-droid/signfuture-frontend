"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmLead, type CrmLeadList, type CrmLeadDetail, type CrmLeadOptions, type CrmDuplicateList } from "@/lib/api";

const STATUS_BADGE: Record<string, string> = {
  new: "cyan", contacted: "blue", quoted: "amber", negotiating: "violet", won: "green", lost: "red", on_hold: "muted",
};
const STATUS_DOT: Record<string, string> = {
  new: "#38bdf8", contacted: "#3b82f6", quoted: "#f59e0b", negotiating: "#a855f7", won: "#22c55e", lost: "#ef4444", on_hold: "#94a3b8",
};
const rm = (v: number | null | undefined) => (v == null ? "—" : `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const initials = (s: string) => (s || "?").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export default function LeadsPanel() {
  const [list, setList] = useState<CrmLeadList | null>(null);
  const [tab, setTab] = useState("");
  const [owner, setOwner] = useState(0);
  const [number, setNumber] = useState(0);
  const [search, setSearch] = useState("");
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
    api.adminCrmLeads({ status: tab || undefined, owner: owner || undefined, number: number || undefined, search: search || undefined })
      .then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [tab, owner, number, search]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);

  const openDetail = useCallback((id: number) => {
    setSelected(id); setDetail(null);
    api.adminCrmLead(id).then(setDetail).catch(() => {});
  }, []);
  const refresh = () => { load(); if (selected != null) openDetail(selected); };

  const seed = async () => { setSeeding(true); try { await api.adminCrmSeedLeads(); load(); } catch { /* ignore */ } finally { setSeeding(false); } };
  const moveLead = async (id: number, status: string) => { try { await api.adminCrmUpdateLead(id, { status }); refresh(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } };
  const autoAssign = async () => {
    if (!confirm("Round-robin all unassigned leads across the sales team?")) return;
    setAssigning(true);
    try { const r = await api.adminCrmAutoAssign(); const dist = Object.entries(r.distribution).map(([n, c]) => `${n}: ${c}`).join(", "); alert(`Assigned ${r.assigned} lead(s).${dist ? `\n${dist}` : ""}`); load(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setAssigning(false); }
  };
  const exportCsv = () => { api.adminCrmExportLeads({ status: tab || undefined, owner: owner || undefined, search: search || undefined }).catch((e) => alert(e instanceof ApiError ? e.message : "Export failed.")); };
  const simWhatsapp = async () => {
    // Localhost demo of the live inbound-WhatsApp flow: fakes a customer messaging in.
    const phone = prompt("Simulate an incoming WhatsApp — customer number:", "0165558822");
    if (!phone) return;
    const text = prompt("Their first message:", "Hi, saw your Google ad — can I get a quote for a signboard?") ?? "";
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

  return (
    <div>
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
        <span style={{ flex: 1 }} />
        <div className="crm-modeswitch" style={{ marginRight: 2 }}>
          <button type="button" className={`crm-modeswitch-btn${mode === "list" ? " is-active" : ""}`} onClick={() => setMode("list")}>List</button>
          <button type="button" className={`crm-modeswitch-btn${mode === "board" ? " is-active" : ""}`} onClick={() => setMode("board")}>Board</button>
        </div>
        {isLocal && list.data.length === 0 && count("") === 0 && <button type="button" className="crm-btn ghost sm" onClick={seed} disabled={seeding}>{seeding ? "Seeding…" : "Seed Demo Leads"}</button>}
        <button type="button" className="crm-btn ghost sm" onClick={autoAssign} disabled={assigning}>{assigning ? "Assigning…" : "⚖ Auto-assign"}</button>
        <button type="button" className="crm-btn ghost sm" onClick={() => setModal("duplicates")}>⧉ Duplicates</button>
        {isLocal && <button type="button" className="crm-btn ghost sm" onClick={simWhatsapp} disabled={simming} title="Localhost test: simulate a customer messaging your WhatsApp">{simming ? "…" : "📲 Simulate WhatsApp"}</button>}
        <input ref={fileRef} type="file" hidden accept=".csv,text/csv" onChange={onImport} />
        <button type="button" className="crm-btn ghost sm" onClick={() => fileRef.current?.click()} disabled={importing}>{importing ? "Importing…" : "⤓ Import CSV"}</button>
        <button type="button" className="crm-btn ghost sm" onClick={exportCsv}>⤒ Export CSV</button>
        <button type="button" className="crm-btn primary sm" onClick={() => setModal("create")}>+ New Lead</button>
      </div>

      <div className="crm-grid">
        {mode === "board" ? (
          <KanbanBoard rows={list.data} statuses={opt.statuses} selected={selected} onSelect={openDetail} onMove={moveLead} />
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
                      <td className="crm-cap crm-muted sm">{l.source || "—"}</td>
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
      {modal === "duplicates" && <DuplicatesModal onClose={() => setModal(null)} onMerged={() => load()} />}
    </div>
  );
}

function Badge({ status, label }: { status: string; label: string }) {
  return <span className={`crm-badge crm-badge-${STATUS_BADGE[status] ?? "muted"}`}>{label}</span>;
}

function LeadDetail({ detail, onEdit, onReassign, onConvert, onRefresh, onContacted, isLocal }: { detail: CrmLeadDetail; onEdit: () => void; onReassign: () => void; onConvert: () => void; onRefresh: () => void; onContacted: () => void; isLocal: boolean }) {
  const l = detail.data;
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
        <Kv label="Source" value={titleCase(l.source)} />
        <Kv label="Est. Value" value={l.estValue != null ? `RM ${Number(l.estValue).toLocaleString("en-MY", { minimumFractionDigits: 2 })}` : "—"} />
        {l.grade && <Kv label="Grade (档次)" value={titleCase(l.grade)} />}
        <div className="crm-kv"><span className="crm-kv-l">Marketing Consent (PDPA)</span><span className="crm-kv-v">
          <span className={`crm-badge crm-badge-${l.marketingConsent === "given" ? "green" : l.marketingConsent === "withdrawn" ? "red" : "muted"}`}>{titleCase(l.marketingConsent || "unknown")}</span>
          {l.consentSource ? <span className="crm-muted sm"> · {l.consentSource}</span> : null}
        </span></div>
        <Kv label="Assigned At" value={fmtDate(l.assignedAt)} />
        <Kv label="Last Contact" value={fmtDate(l.lastContactAt)} />
        <Kv label="Next Follow-up" value={l.nextFollowupAt || "—"} />
        {l.notes && <Kv label="Notes" value={l.notes} />}
      </div>

      <div className="crm-draw-actions">
        {l.customerPhone && <a className="crm-btn ghost sm" href={`https://wa.me/${l.customerPhone.replace(/[^\d]/g, "")}`} target="_blank" rel="noreferrer">WhatsApp</a>}
        {l.customerPhone && <a className="crm-btn ghost sm" href={`tel:${l.customerPhone}`}>📞 Call</a>}
        <button type="button" className="crm-btn ghost sm" onClick={onContacted}>✓ Log Contact</button>
      </div>
      <div className="crm-draw-actions">
        <button type="button" className="crm-btn ghost sm" onClick={onEdit}>✎ Edit</button>
        <button type="button" className="crm-btn primary sm" onClick={onReassign}>⇄ Reassign / Handover</button>
      </div>
      {l.linkedOmsNo ? (
        <div className="crm-note" style={{ marginBottom: 10 }}><span>🔗</span><span>Converted to OMS <b>{l.linkedOmsNo}</b>.</span></div>
      ) : isLocal ? (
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

      <div className="crm-sec-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Files &amp; Attachments</span>
        <input ref={fileRef} type="file" hidden accept="image/*,.pdf,.ai,.eps,.doc,.docx,.xls,.xlsx" onChange={onFile} />
        <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 9px", fontSize: 11 }} onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? "…" : "📎 Upload"}</button>
      </div>
      {!detail.files || detail.files.length === 0 ? <span className="crm-muted sm">No files.</span> : (
        <div className="crm-devices">
          {detail.files.map((fl) => (
            <div key={fl.id} className="crm-device">
              <a href={fl.url} target="_blank" rel="noreferrer" style={{ color: "var(--cyan)", textDecoration: "none", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fl.kind === "photo" ? "🖼" : fl.kind === "quotation" ? "🧾" : fl.kind === "artwork" ? "🎨" : "📄"} {fl.name}<span className="crm-muted sm"> · {titleCase(fl.kind)}</span></a>
              <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 7px" }} onClick={() => delFile(fl.id)}>✕</button>
            </div>
          ))}
        </div>
      )}

      <div className="crm-sec-title">Ownership &amp; Handover History</div>
      {detail.events.length === 0 ? <span className="crm-muted sm">No history.</span> : (
        <div className="crm-timeline">
          {detail.events.map((e) => (
            <div key={e.id} className="crm-tl">
              <span className="crm-tl-dot" style={{ background: e.type === "owner_changed" ? "#f59e0b" : e.type === "status_changed" ? "#a855f7" : e.type === "created" ? "#22c55e" : "#64748b" }} />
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
  if (e.type === "created") return `Lead created${e.to ? ` — owner ${e.to}` : ""}`;
  if (e.type === "owner_changed") return `Ownership: ${e.previousOwnerName || "—"} → ${e.newOwnerName || "—"}`;
  if (e.type === "status_changed") return `Status: ${titleCase(e.from)} → ${titleCase(e.to)}`;
  if (e.type === "contacted") return "Contact logged";
  if (e.type === "number_assigned") return "WhatsApp number assigned";
  return titleCase(e.type);
}

function Kv({ label, value }: { label: string; value: string }) {
  return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{value}</span></div>;
}

function LeadFormModal({ options, onClose, onSaved }: { options: CrmLeadOptions; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({ customerName: "", customerPhone: "", company: "", source: "whatsapp", status: "new", owner: "", number: 0, estValue: "", nextFollowupAt: "", linkedOmsNo: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));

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
          <select value={f.source} onChange={(e) => set("source", e.target.value)}>{options.sources.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select>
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
        <label className="crm-field crm-span2"><span>Notes</span><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !f.customerName.trim()}>{saving ? "Saving…" : "Create Lead"}</button></div>
    </Modal>
  );
}

function EditLeadModal({ detail, options, onClose, onSaved }: { detail: CrmLeadDetail; options: CrmLeadOptions; onClose: () => void; onSaved: () => void }) {
  const l = detail.data;
  const [f, setF] = useState({ customerName: l.customerName, customerPhone: l.customerPhone || "", company: l.company || "", source: l.source || "whatsapp", status: l.status, number: l.whatsappNumberId || 0, estValue: l.estValue != null ? String(l.estValue) : "", nextFollowupAt: l.nextFollowupAt || "", linkedOmsNo: l.linkedOmsNo || "", notes: l.notes || "", grade: l.grade || "", marketingConsent: l.marketingConsent || "unknown", consentSource: l.consentSource || "" });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      await api.adminCrmUpdateLead(l.id, {
        customerName: f.customerName, customerPhone: f.customerPhone || null, company: f.company || null,
        source: f.source, status: f.status, whatsappNumberId: f.number || null,
        estValue: f.estValue === "" ? null : Number(f.estValue), nextFollowupAt: f.nextFollowupAt || null,
        linkedOmsNo: f.linkedOmsNo || null, notes: f.notes || null,
        grade: f.grade || null, marketingConsent: f.marketingConsent, consentSource: f.consentSource || null,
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
          <select value={f.source} onChange={(e) => set("source", e.target.value)}>{options.sources.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</select>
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
        <label className="crm-field crm-span2"><span>Notes</span><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span className="crm-muted sm">Changing status is recorded in the lead history.</span><button type="button" className="crm-btn primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button></div>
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

function KanbanBoard({ rows, statuses, selected, onSelect, onMove }: { rows: CrmLead[]; statuses: { key: string; label: string }[]; selected: number | null; onSelect: (id: number) => void; onMove: (id: number, status: string) => void }) {
  const [over, setOver] = useState<string | null>(null);
  // The dragged lead id travels in dataTransfer (not React state), so the drop
  // handler never reads a stale value and it works even without a re-render.
  const drop = (status: string, e: React.DragEvent) => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData("text/plain"));
    setOver(null);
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
            onDragOver={(e) => { e.preventDefault(); setOver(st.key); }}
            onDragLeave={() => setOver((o) => (o === st.key ? null : o))}
            onDrop={(e) => drop(st.key, e)}
          >
            <div className="crm-kan-h"><span className="crm-dot" style={{ background: STATUS_DOT[st.key] }} /> {st.label} <b>{cards.length}</b></div>
            <div className="crm-kan-body">
              {cards.map((c) => (
                <div
                  key={c.id}
                  className={`crm-kan-card${selected === c.id ? " is-active" : ""}`}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", String(c.id)); e.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => setOver(null)}
                  onClick={() => onSelect(c.id)}
                >
                  <div className="crm-kan-cust">{c.customerName}</div>
                  <div className="crm-kan-meta">{c.leadNo}{c.source ? ` · ${titleCase(c.source)}` : ""}</div>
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

function DuplicatesModal({ onClose, onMerged }: { onClose: () => void; onMerged: () => void }) {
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
                        {i > 0 && <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 9px" }} disabled={busy} onClick={() => merge(keep.id, l.id, l.leadNo, keep.leadNo)}>Merge → {keep.leadNo}</button>}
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
