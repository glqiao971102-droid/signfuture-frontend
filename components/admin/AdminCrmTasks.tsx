"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { api, ApiError, type CrmTaskList, type CrmEmployee } from "@/lib/api";

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const STATUS_BADGE: Record<string, string> = { open: "cyan", done: "green", cancelled: "muted" };
// Link-styled button (globals.css parked → inline). Deep-links to the Leads tab, or to the chat of someone who has no lead.
const LINK_BTN: React.CSSProperties = { background: "none", border: "none", padding: 0, margin: 0, font: "inherit", color: "#38bdf8", cursor: "pointer", textDecoration: "underline" };

export default function TasksPanel() {
  const router = useRouter();
  // Only link to the Leads tab when this viewer can open it (matches AdminCrm's allow.leads).
  const { user } = useAuth();
  const canLeads = Boolean(user?.isSuperAdmin) || Boolean(((user?.adminPermissions ?? {}) as Record<string, string>)["crm-leads"]);
  const [data, setData] = useState<CrmTaskList | null>(null);
  const [status, setStatus] = useState("open");
  const [assigned, setAssigned] = useState(0);
  const [modal, setModal] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    api.adminCrmTasks({ status: status || undefined, assigned: assigned || undefined })
      .then(setData).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [status, assigned]);
  useEffect(() => load(), [load]);

  if (err) return <div className="crm-err">{err}</div>;
  if (!data) return <p className="crm-muted">Loading…</p>;

  const td = todayStr();
  const set = async (id: number, s: string) => { try { await api.adminCrmUpdateTask(id, { status: s }); load(); } catch (e) { alert(e instanceof ApiError ? e.message : "Could not save the task."); } };

  return (
    <div>
      <div className="crm-filters">
        <div className="crm-inbox-statusrow">
          {["open", "done", "cancelled", ""].map((st) => (
            <button key={st || "all"} type="button" className={`crm-chip${status === st ? " is-active" : ""}`} onClick={() => setStatus(st)}>{st ? st[0].toUpperCase() + st.slice(1) : "All"}</button>
          ))}
        </div>
        <select className="crm-select" value={assigned} onChange={(e) => setAssigned(Number(e.target.value))}>
          <option value={0}>All Assignees</option>
          {data.employees.filter((e) => e.id != null).map((e) => <option key={e.id} value={e.id!}>{e.name}</option>)}
        </select>
        <span style={{ flex: 1 }} />
        <button type="button" className="crm-btn primary sm" onClick={() => setModal(true)}>+ New Task</button>
      </div>

      <div className="crm-table-wrap">
        <table className="crm-table">
          <thead><tr><th></th><th>Task</th><th>Lead / Customer</th><th>Due</th><th>Assignee</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {data.data.length === 0 ? (
              <tr><td colSpan={7} className="crm-muted" style={{ padding: 16 }}>No tasks.</td></tr>
            ) : data.data.map((t) => {
              const overdue = t.status === "open" && t.dueDate && t.dueDate < td;
              return (
                <tr key={t.id}>
                  <td><input type="checkbox" checked={t.status === "done"} onChange={(e) => set(t.id, e.target.checked ? "done" : "open")} /></td>
                  <td className={t.status === "done" ? "crm-muted" : ""} style={t.status === "done" ? { textDecoration: "line-through" } : {}}>{t.title}{t.notes && <div className="crm-muted sm">{t.notes}</div>}</td>
                  <td>{t.customerName || t.leadNo ? (<div>{t.customerName && (canLeads && t.leadId != null ? <button type="button" style={LINK_BTN} title="Open full lead" onClick={() => router.push(`/admin/crm?view=leads&lead=${t.leadId}`)}>{t.customerName}</button> : t.leadId == null && t.conversationId != null ? <button type="button" style={LINK_BTN} title="Open the chat" onClick={() => router.push(`/admin/crm?view=inbox&conversation=${t.conversationId}`)}>{t.customerName}</button> : <span>{t.customerName}</span>)}{t.leadNo && <div className="crm-muted sm">{t.leadNo}</div>}</div>) : <span className="crm-muted sm">—</span>}</td>
                  <td className={overdue ? "" : "crm-muted"} style={overdue ? { color: "#fda4af", fontWeight: 700 } : {}}>{t.dueDate || "—"}{overdue ? " ⚠" : ""}</td>
                  <td>{t.assignedEmployeeName || <span className="crm-muted sm">—</span>}</td>
                  <td><span className={`crm-badge crm-badge-${STATUS_BADGE[t.status] ?? "muted"}`}>{t.status[0].toUpperCase() + t.status.slice(1)}</span></td>
                  <td className="crm-right">{t.status === "open" && <button type="button" className="crm-btn ghost sm" onClick={() => set(t.id, "cancelled")}>Cancel</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {modal && <TaskModal employees={data.employees} onClose={() => setModal(false)} onSaved={() => { setModal(false); load(); }} />}
    </div>
  );
}

function TaskModal({ employees, onClose, onSaved }: { employees: CrmEmployee[]; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const e = employees.find((x) => x.name === assignee);
      await api.adminCrmCreateTask({ title, dueDate: due || null, assignedEmployeeId: e?.id ?? null, assignedEmployeeName: assignee || null, notes: notes || null });
      onSaved();
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>New Follow-up Task</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>
        <div className="crm-form-grid">
          <label className="crm-field crm-span2"><span>Title *</span><input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="crm-field"><span>Due Date</span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
          <label className="crm-field"><span>Assignee</span>
            <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">— Unassigned —</option>{employees.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </label>
          <label className="crm-field crm-span2"><span>Notes</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>
        {err && <div className="crm-err">{err}</div>}
        <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !title.trim()}>{saving ? "Saving…" : "Create Task"}</button></div>
      </div>
    </div>
  );
}
