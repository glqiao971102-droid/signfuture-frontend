"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type CrmOffboardingList, type CrmOffboardingDetail, type CrmEmployee } from "@/lib/api";

const STATUS_BADGE: Record<string, string> = { in_progress: "amber", completed: "green", cancelled: "muted" };
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

export default function OffboardingPanel() {
  const [list, setList] = useState<CrmOffboardingList | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<CrmOffboardingDetail | null>(null);
  const [modal, setModal] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => { api.adminCrmOffboardings().then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load.")); }, []);
  useEffect(() => load(), [load]);

  const openDetail = useCallback((id: number) => { setSelected(id); setDetail(null); api.adminCrmOffboarding(id).then(setDetail).catch(() => {}); }, []);
  const refresh = () => { load(); if (selected != null) openDetail(selected); };

  if (err) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;
  const s = list.summary;

  return (
    <div>
      <div className="crm-stat-row">
        <div className="crm-stat"><b>{s.total}</b><span>Offboardings</span></div>
        <div className="crm-stat"><b>{s.inProgress}</b><span>In Progress</span></div>
        <div className="crm-stat"><b>{s.completed}</b><span>Completed</span></div>
      </div>

      <div className="crm-filters">
        <span className="crm-muted sm" style={{ flex: 1 }}>Controlled exit checklist — reassign leads, review linked devices, return the phone and get final sign-off. Customer history is never deleted.</span>
        <button type="button" className="crm-btn primary sm" onClick={() => setModal(true)}>+ New Offboarding</button>
      </div>

      <div className="crm-grid">
        <div className="crm-table-wrap">
          <table className="crm-table">
            <thead><tr><th>No.</th><th>Employee</th><th>Reason</th><th>Progress</th><th>Status</th></tr></thead>
            <tbody>
              {list.data.length === 0 ? (
                <tr><td colSpan={5} className="crm-muted" style={{ padding: 16 }}>No offboardings yet.</td></tr>
              ) : list.data.map((o) => (
                <tr key={o.id} className={`crm-row${selected === o.id ? " is-active" : ""}`} onClick={() => openDetail(o.id)}>
                  <td className="crm-mono">{o.offboardingNo}</td>
                  <td>{o.employeeName}{o.department && <div className="crm-muted sm">{o.department}</div>}</td>
                  <td className="crm-muted sm">{titleCase(o.reason)}</td>
                  <td style={{ minWidth: 130 }}>
                    <div className="crm-progress"><div className="crm-progress-bar" style={{ width: `${o.progressPct}%`, background: o.progressPct === 100 ? "#22c55e" : "var(--cyan)" }} /></div>
                    <span className="crm-muted sm">{o.progress}</span>
                  </td>
                  <td><span className={`crm-badge crm-badge-${STATUS_BADGE[o.status] ?? "muted"}`}>{titleCase(o.status)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="crm-draw">
          {selected == null ? (
            <div className="crm-draw-empty">Select an offboarding to work through the checklist.</div>
          ) : !detail ? (
            <p className="crm-muted">Loading…</p>
          ) : (
            <OffboardDetail detail={detail} onChanged={refresh} />
          )}
        </div>
      </div>

      {modal && <OffboardModal list={list} onClose={() => setModal(false)} onSaved={(id) => { setModal(false); load(); openDetail(id); }} />}
    </div>
  );
}

function OffboardDetail({ detail, onChanged }: { detail: CrmOffboardingDetail; onChanged: () => void }) {
  const o = detail.data;
  const locked = o.status !== "in_progress";
  const [reassignTo, setReassignTo] = useState(o.reassignToName || "");
  const [busy, setBusy] = useState(false);

  const toggle = async (key: string, done: boolean) => {
    setBusy(true);
    try { await api.adminCrmToggleChecklist(o.id, { key, done }); onChanged(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };
  const reassign = async () => {
    const emp = detail.employees.find((x) => x.name === reassignTo);
    setBusy(true);
    try { const r = await api.adminCrmReassignOffboardLeads(o.id, { reassignToId: emp?.id ?? null, reassignToName: reassignTo }); alert(`${r.reassigned} lead(s) reassigned to ${reassignTo}.`); onChanged(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };
  const markReturned = async (id: number) => { setBusy(true); try { await api.adminCrmReturnDevice(id, true); onChanged(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); } };
  const complete = async () => {
    setBusy(true);
    try { await api.adminCrmCompleteOffboarding(o.id); onChanged(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="crm-draw-head">
        <div><h3>{o.employeeName}</h3><span className="crm-mono sm crm-muted">{o.offboardingNo}</span></div>
        <span className={`crm-badge crm-badge-${STATUS_BADGE[o.status] ?? "muted"}`}>{titleCase(o.status)}</span>
      </div>

      <div className="crm-draw-body">
        <Kv label="Reason" value={titleCase(o.reason)} />
        <Kv label="Last Working Day" value={o.lastWorkingDay || "—"} />
        <Kv label="Reassign Leads To" value={o.reassignToName || "—"} />
        <Kv label="Leads Reassigned" value={String(o.leadsReassigned)} />
        <Kv label="Initiated By" value={o.initiatedByName || "—"} />
        {o.completedByName && <Kv label="Completed By" value={`${o.completedByName} · ${fmtDate(o.completedAt)}`} />}
      </div>

      <div className="crm-progress" style={{ marginBottom: 4 }}><div className="crm-progress-bar" style={{ width: `${o.progressPct}%`, background: o.progressPct === 100 ? "#22c55e" : "var(--cyan)" }} /></div>
      <div className="crm-muted sm" style={{ marginBottom: 10 }}>Checklist {o.progress} complete</div>

      <div className="crm-sec-title">Offboarding Checklist</div>
      <div className="crm-checklist">
        {o.checklist.map((c) => (
          <label key={c.key} className={`crm-check-item${c.done ? " is-done" : ""}`}>
            <input type="checkbox" checked={c.done} disabled={locked || busy} onChange={(e) => toggle(c.key, e.target.checked)} />
            <span className="crm-check-main">
              <b>{c.label}</b>
              {c.done && c.doneByName && <span className="crm-muted sm"> · {c.doneByName}{c.doneAt ? ` · ${fmtDate(c.doneAt)}` : ""}</span>}
              {c.note && <div className="crm-muted sm">{c.note}</div>}
            </span>
          </label>
        ))}
      </div>

      {!locked && (
        <>
          <div className="crm-sec-title">Lead Reassignment ({detail.leads.length} open)</div>
          {detail.leads.length === 0 ? <span className="crm-muted sm">No open leads owned by this employee.</span> : (
            <>
              <div className="crm-devices" style={{ marginBottom: 8 }}>
                {detail.leads.slice(0, 6).map((l) => <div key={l.id} className="crm-device"><span className="crm-mono sm">{l.leadNo}</span><span>{l.customerName}</span></div>)}
                {detail.leads.length > 6 && <span className="crm-muted sm">+{detail.leads.length - 6} more</span>}
              </div>
              <div className="crm-task-add">
                <select className="crm-select" style={{ flex: 1 }} value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
                  <option value="">— New owner —</option>
                  {detail.employees.filter((e) => e.name !== o.employeeName).map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
                </select>
                <button type="button" className="crm-btn primary sm" onClick={reassign} disabled={busy || !reassignTo}>Reassign All</button>
              </div>
            </>
          )}
        </>
      )}

      {detail.devices.length > 0 && (
        <>
          <div className="crm-sec-title">Assigned Devices</div>
          <div className="crm-devices">
            {detail.devices.map((d) => (
              <div key={d.id} className="crm-device">
                <span className="crm-mono sm">{d.deviceCode}<span className="crm-muted"> · {titleCase(d.assetStatus)}</span></span>
                {d.returnDate ? <span className="crm-verified">✓ Returned</span> : !locked ? <button type="button" className="crm-btn warn sm" style={{ padding: "3px 8px", fontSize: 11 }} onClick={() => markReturned(d.id)} disabled={busy}>Mark Returned</button> : <span className="crm-muted sm">Not returned</span>}
              </div>
            ))}
          </div>
        </>
      )}

      {!locked && (
        <button type="button" className="crm-btn primary" style={{ width: "100%", justifyContent: "center", marginTop: 14 }} onClick={complete} disabled={busy || o.progressPct < 100}>
          {o.progressPct < 100 ? `Complete all ${o.checklist.length} items to finish` : "✓ Complete Offboarding"}
        </button>
      )}
    </>
  );
}

function Kv({ label, value }: { label: string; value: string }) { return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{value}</span></div>; }

function OffboardModal({ list, onClose, onSaved }: { list: CrmOffboardingList; onClose: () => void; onSaved: (id: number) => void }) {
  const [employee, setEmployee] = useState("");
  const [department, setDepartment] = useState("Sales");
  const [reason, setReason] = useState("resignation");
  const [lastDay, setLastDay] = useState("");
  const [reassignTo, setReassignTo] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const emp = list.employees.find((x) => x.name === employee);
      const to = list.employees.find((x) => x.name === reassignTo);
      const r = await api.adminCrmCreateOffboarding({
        employeeId: emp?.id ?? null, employeeName: employee, department: department || null, reason,
        lastWorkingDay: lastDay || null, reassignToId: to?.id ?? null, reassignToName: reassignTo || null,
      });
      onSaved(r.data.id);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>New Offboarding</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>
        <div className="crm-form-grid">
          <label className="crm-field"><span>Employee *</span>
            <select value={employee} onChange={(e) => setEmployee(e.target.value)}>
              <option value="">— Select —</option>{list.employees.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </label>
          <label className="crm-field"><span>Department</span><input value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
          <label className="crm-field"><span>Reason</span>
            <select value={reason} onChange={(e) => setReason(e.target.value)}>{list.reasons.map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}</select>
          </label>
          <label className="crm-field"><span>Last Working Day</span><input type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} /></label>
          <label className="crm-field crm-span2"><span>Reassign Leads To</span>
            <select value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
              <option value="">— Decide later —</option>{list.employees.filter((x) => x.name !== employee).map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </label>
        </div>
        {err && <div className="crm-err">{err}</div>}
        <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !employee}>{saving ? "Saving…" : "Start Offboarding"}</button></div>
      </div>
    </div>
  );
}
