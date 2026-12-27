"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type CrmNumberList, type CrmNumberDetail, type CrmEmployee } from "@/lib/api";

const CONN_BADGE: Record<string, string> = { connected: "green", disconnected: "red", pending: "amber" };
const CONN_DOT: Record<string, string> = { connected: "#22c55e", disconnected: "#ef4444", pending: "#f59e0b" };
const API_BADGE: Record<string, string> = { integrated: "green", not_integrated: "muted", error: "red" };
const DEVICE_BADGE: Record<string, string> = { linked: "green", registered: "cyan", expired: "red", revoked: "muted" };

const rm = (v: number | null | undefined) => `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const titleCase = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function Badge({ color, label }: { color: string; label: string }) {
  return <span className={`crm-badge crm-badge-${color}`}>{label}</span>;
}

export default function NumbersPanel() {
  const [list, setList] = useState<CrmNumberList | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<CrmNumberDetail | null>(null);
  const [employees, setEmployees] = useState<CrmEmployee[]>([]);
  const [modal, setModal] = useState<"register" | "edit" | "assign" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api.adminCrmNumbers().then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, []);
  useEffect(() => load(), [load]);
  useEffect(() => { api.adminCrmEmployees().then((r) => setEmployees(r.data)).catch(() => {}); }, []);

  const openDetail = useCallback((id: number) => {
    setSelected(id);
    setDetail(null);
    api.adminCrmNumber(id).then(setDetail).catch(() => {});
  }, []);
  const refresh = () => { load(); if (selected != null) openDetail(selected); };

  if (err) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;

  const s = list.summary;

  return (
    <div>
      <div className="crm-note">
        <span>⚠</span>
        <span><b>Integration status:</b> {list.syncNote}</span>
      </div>

      <div className="crm-stat-row">
        <div className="crm-stat"><b>{s.total}</b><span>Numbers</span></div>
        <div className="crm-stat"><b>{s.connected}</b><span>Connected</span></div>
        <div className="crm-stat"><b>{s.disconnected}</b><span>Disconnected</span></div>
        <div className="crm-stat"><b>{s.integrated}</b><span>API Integrated</span></div>
        <div className="crm-stat"><b>{s.totalLeads}</b><span>Total Leads</span></div>
        <div className="crm-stat"><b>{s.unanswered}</b><span>Unanswered</span></div>
      </div>

      <div className="crm-filters">
        <span className="crm-muted sm" style={{ flex: 1 }}>Assign, reassign, deactivate and monitor company WhatsApp Business numbers.</span>
        <button type="button" className="crm-btn primary sm" onClick={() => setModal("register")}>+ Register Number</button>
      </div>

      <div className="crm-grid">
        <div className="crm-table-wrap">
          <table className="crm-table">
            <thead>
              <tr><th>Number</th><th>Employee</th><th>Dept</th><th>Connection</th><th>API</th><th>Leads</th><th>OMS Jobs</th><th>Monthly Rev</th><th>Unans.</th></tr>
            </thead>
            <tbody>
              {list.data.length === 0 ? (
                <tr><td colSpan={9} className="crm-muted" style={{ padding: 16 }}>No numbers registered yet.</td></tr>
              ) : (
                list.data.map((n) => (
                  <tr key={n.id} className={`crm-row${selected === n.id ? " is-active" : ""}`} onClick={() => openDetail(n.id)}>
                    <td className="crm-mono">{n.phoneNumber}{!n.active && <span className="crm-muted sm"> (inactive)</span>}</td>
                    <td>{n.assignedEmployeeName || <span className="crm-muted sm">Unassigned</span>}</td>
                    <td className="crm-muted sm">{n.department || "—"}</td>
                    <td><span className="crm-pill"><span className="crm-dot" style={{ background: CONN_DOT[n.connectionStatus] }} />{titleCase(n.connectionStatus)}</span></td>
                    <td><Badge color={API_BADGE[n.apiStatus] ?? "muted"} label={titleCase(n.apiStatus)} /></td>
                    <td className="crm-mono">{n.totalLeads}</td>
                    <td className="crm-mono">{n.linkedOmsJobs}</td>
                    <td className="crm-mono">{rm(n.monthlyRevenue)}</td>
                    <td className="crm-mono">{n.unansweredCount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="crm-draw">
          {selected == null ? (
            <div className="crm-draw-empty">Select a number to see its performance, linked devices and assignment history.</div>
          ) : !detail ? (
            <p className="crm-muted">Loading…</p>
          ) : (
            <NumberDetail detail={detail} onEdit={() => setModal("edit")} onAssign={() => setModal("assign")} />
          )}
        </div>
      </div>

      {modal === "register" && <NumberFormModal employees={employees} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); load(); openDetail(id); }} />}
      {modal === "edit" && detail && <EditModal detail={detail} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
      {modal === "assign" && detail && <AssignModal detail={detail} employees={employees} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
    </div>
  );
}

function NumberDetail({ detail, onEdit, onAssign }: { detail: CrmNumberDetail; onEdit: () => void; onAssign: () => void }) {
  const n = detail.data;
  return (
    <>
      <div className="crm-draw-head">
        <div><h3>{n.phoneNumber}</h3><span className="crm-muted sm">{n.displayName || n.department || "WhatsApp Business"}</span></div>
        <span className="crm-pill"><span className="crm-dot" style={{ background: CONN_DOT[n.connectionStatus] }} />{titleCase(n.connectionStatus)}</span>
      </div>

      <div className="crm-metrics">
        <div className="crm-metric"><b>{n.totalLeads}</b><span>Total Leads</span></div>
        <div className="crm-metric"><b>{n.linkedOmsJobs}</b><span>Linked OMS Jobs</span></div>
        <div className="crm-metric"><b>{rm(n.monthlyRevenue)}</b><span>Monthly Revenue</span></div>
        <div className="crm-metric"><b>{n.unansweredCount}</b><span>Unanswered</span></div>
        <div className="crm-metric"><b>{n.avgResponseMinutes != null ? `${n.avgResponseMinutes}m` : "—"}</b><span>Avg Response</span></div>
        <div className="crm-metric"><b style={{ fontSize: 12 }}>{n.lastSyncAt ? fmtDate(n.lastSyncAt) : "Never"}</b><span>Last Sync</span></div>
      </div>

      <div className="crm-draw-body" style={{ marginTop: 10 }}>
        <Kv label="Assigned Employee" value={n.assignedEmployeeName || "Unassigned"} />
        <Kv label="Department" value={n.department || "—"} />
        <KvNode label="API Integration"><Badge color={API_BADGE[n.apiStatus] ?? "muted"} label={titleCase(n.apiStatus)} />{n.apiProvider ? <span className="crm-muted sm"> · {n.apiProvider}</span> : null}</KvNode>
      </div>

      <div className="crm-sec-title">Linked Device Register</div>
      <div className="crm-devices">
        {(n.linkedDevices || []).length === 0 ? <span className="crm-muted sm">No devices registered.</span> :
          n.linkedDevices.map((d, i) => (
            <div key={i} className="crm-device">
              <span>{d.name} <span className="crm-muted sm">· {d.platform}</span></span>
              <Badge color={DEVICE_BADGE[d.status] ?? "muted"} label={titleCase(d.status)} />
            </div>
          ))}
      </div>

      <div className="crm-sec-title">Number Assignment History</div>
      {detail.history.length === 0 ? <span className="crm-muted sm">No history.</span> : (
        <div className="crm-timeline">
          {detail.history.map((h) => (
            <div key={h.id} className="crm-tl">
              <span className="crm-tl-dot" style={{ background: h.action === "deactivated" ? "#ef4444" : h.action === "reassigned" ? "#f59e0b" : "#22c55e" }} />
              <div className="crm-tl-body">
                <b>{titleCase(h.action)}{h.employeeName ? ` → ${h.employeeName}` : ""}</b>
                {h.previousEmployeeName && <span className="crm-muted sm"> (was {h.previousEmployeeName})</span>}
                <div className="crm-tl-meta">{fmtDate(h.at)}{h.authorizedByName ? ` · by ${h.authorizedByName}` : ""}</div>
                {h.reason && <div className="crm-tl-note">{h.reason}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="crm-draw-actions" style={{ marginTop: 14 }}>
        <button type="button" className="crm-btn ghost sm" onClick={onEdit}>✎ Edit Details</button>
        <button type="button" className="crm-btn primary sm" onClick={onAssign}>⇄ Assign / Reassign</button>
      </div>
    </>
  );
}

function Kv({ label, value }: { label: string; value: string }) {
  return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{value}</span></div>;
}
function KvNode({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{children}</span></div>;
}

function NumberFormModal({ employees, onClose, onSaved }: { employees: CrmEmployee[]; onClose: () => void; onSaved: (id: number) => void }) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [dept, setDept] = useState("Sales");
  const [emp, setEmp] = useState("");
  const [conn, setConn] = useState("pending");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const e = employees.find((x) => x.name === emp);
      const r = await api.adminCrmCreateNumber({
        phoneNumber: phone, displayName: name || null, department: dept || null,
        assignedEmployeeId: e?.id ?? null, assignedEmployeeName: emp || null, connectionStatus: conn,
      });
      onSaved(r.data.id);
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <Modal title="Register WhatsApp Number" onClose={onClose}>
      <div className="crm-form-grid">
        <label className="crm-field crm-span2"><span>WhatsApp Number *</span><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+60 12-345 6789" /></label>
        <label className="crm-field"><span>Display Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sales — KL" /></label>
        <label className="crm-field"><span>Department</span><input value={dept} onChange={(e) => setDept(e.target.value)} /></label>
        <label className="crm-field"><span>Assigned Employee</span>
          <select value={emp} onChange={(e) => setEmp(e.target.value)}>
            <option value="">— Unassigned —</option>
            {employees.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
          </select>
        </label>
        <label className="crm-field"><span>Connection Status</span>
          <select value={conn} onChange={(e) => setConn(e.target.value)}>
            <option value="pending">Pending</option><option value="connected">Connected</option><option value="disconnected">Disconnected</option>
          </select>
        </label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !phone.trim()}>{saving ? "Saving…" : "Register Number"}</button></div>
    </Modal>
  );
}

function EditModal({ detail, onClose, onSaved }: { detail: CrmNumberDetail; onClose: () => void; onSaved: () => void }) {
  const n = detail.data;
  const [name, setName] = useState(n.displayName || "");
  const [dept, setDept] = useState(n.department || "");
  const [conn, setConn] = useState(n.connectionStatus);
  const [apiStatus, setApiStatus] = useState(n.apiStatus);
  const [provider, setProvider] = useState(n.apiProvider || "");
  const [notes, setNotes] = useState(n.notes || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      await api.adminCrmUpdateNumber(n.id, { displayName: name || null, department: dept || null, connectionStatus: conn, apiStatus, apiProvider: provider || null, notes: notes || null });
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Edit — ${n.phoneNumber}`} onClose={onClose}>
      <div className="crm-form-grid">
        <label className="crm-field"><span>Display Name</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="crm-field"><span>Department</span><input value={dept} onChange={(e) => setDept(e.target.value)} /></label>
        <label className="crm-field"><span>Connection Status</span>
          <select value={conn} onChange={(e) => setConn(e.target.value)}>
            <option value="pending">Pending</option><option value="connected">Connected</option><option value="disconnected">Disconnected</option>
          </select>
        </label>
        <label className="crm-field"><span>API Integration Status</span>
          <select value={apiStatus} onChange={(e) => setApiStatus(e.target.value)}>
            <option value="not_integrated">Not Integrated</option><option value="integrated">Integrated</option><option value="error">Error</option>
          </select>
        </label>
        <label className="crm-field crm-span2"><span>API Provider</span><input value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="meta_cloud / twilio / 360dialog" /></label>
        <label className="crm-field crm-span2"><span>Notes</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</button></div>
    </Modal>
  );
}

function AssignModal({ detail, employees, onClose, onSaved }: { detail: CrmNumberDetail; employees: CrmEmployee[]; onClose: () => void; onSaved: () => void }) {
  const n = detail.data;
  const [action, setAction] = useState<"reassign" | "deactivate" | "reactivate">(n.active ? "reassign" : "reactivate");
  const [emp, setEmp] = useState(n.assignedEmployeeName || "");
  const [dept, setDept] = useState(n.department || "");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const e = employees.find((x) => x.name === emp);
      await api.adminCrmAssignNumber(n.id, {
        action, employeeId: e?.id ?? null, employeeName: action === "reassign" ? emp || null : undefined,
        department: action === "reassign" ? dept || null : undefined, reason: reason || null,
      });
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Assign — ${n.phoneNumber}`} onClose={onClose}>
      <div className="crm-form-grid">
        <label className="crm-field crm-span2"><span>Action</span>
          <select value={action} onChange={(e) => setAction(e.target.value as any)}>
            <option value="reassign">Assign / Reassign to employee</option>
            {n.active ? <option value="deactivate">Deactivate number</option> : <option value="reactivate">Reactivate number</option>}
          </select>
        </label>
        {action === "reassign" && (
          <>
            <label className="crm-field"><span>Employee</span>
              <select value={emp} onChange={(e) => setEmp(e.target.value)}>
                <option value="">— Unassigned —</option>
                {employees.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>
            </label>
            <label className="crm-field"><span>Department</span><input value={dept} onChange={(e) => setDept(e.target.value)} /></label>
          </>
        )}
        <label className="crm-field crm-span2"><span>Reason {action !== "reassign" ? "" : "(optional)"}</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Staff change, resignation coverage" /></label>
      </div>
      {err && <div className="crm-err">{err}</div>}
      <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving}>{saving ? "Saving…" : "Apply"}</button></div>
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
