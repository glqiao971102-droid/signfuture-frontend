"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type CrmDeviceList, type CrmDevice, type CrmDeviceOptions } from "@/lib/api";

const STATUS_BADGE: Record<string, string> = { in_use: "green", in_storage: "cyan", repair: "amber", retired: "muted", lost: "red" };
const DEVICE_BADGE: Record<string, string> = { linked: "green", registered: "cyan", expired: "red", revoked: "muted" };
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

function Badge({ color, label }: { color: string; label: string }) { return <span className={`crm-badge crm-badge-${color}`}>{label}</span>; }

export default function DevicesPanel() {
  const [list, setList] = useState<CrmDeviceList | null>(null);
  const [opts, setOpts] = useState<CrmDeviceOptions | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<CrmDevice | null>(null);
  const [number, setNumber] = useState<{ id: number; phoneNumber: string } | null>(null);
  const [modal, setModal] = useState<"create" | "edit" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => { api.adminCrmDevices().then(setList).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load.")); }, []);
  useEffect(() => load(), [load]);
  useEffect(() => { api.adminCrmDeviceOptions().then(setOpts).catch(() => {}); }, []);
  // Demo seeding is a localhost-only helper (the server refuses it in production).
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  const openDetail = useCallback((id: number) => { setSelected(id); setDetail(null); setNumber(null); api.adminCrmDevice(id).then((r) => { setDetail(r.data); setNumber(r.number); }).catch(() => {}); }, []);
  const refresh = () => { load(); if (selected != null) openDetail(selected); };

  const seed = async () => { setBusy(true); try { await api.adminCrmSeedDevices(); load(); } catch { /* ignore */ } finally { setBusy(false); } };
  const markReturned = async (id: number) => {
    // Destructive: revokes the device's WhatsApp access + stamps the return date. Confirm first
    // (mirrors the confirm() guard on Leads auto-assign / duplicate-merge).
    const label = detail?.deviceName || detail?.deviceCode || "this device";
    if (!confirm(`Mark ${label} as returned and REVOKE its WhatsApp access? This stamps the return date.`)) return;
    setBusy(true); try { await api.adminCrmReturnDevice(id, true); refresh(); } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); } };

  if (err) return <div className="crm-err">{err}</div>;
  if (!list) return <p className="crm-muted">Loading…</p>;
  const s = list.summary;

  return (
    <div>
      <div className="crm-note"><span>ℹ️</span><span>{list.note}</span></div>

      <div className="crm-stat-row">
        <div className="crm-stat"><b>{s.total}</b><span>Devices</span></div>
        <div className="crm-stat"><b>{s.inUse}</b><span>In Use</span></div>
        <div className="crm-stat"><b>{s.inStorage}</b><span>In Storage</span></div>
        <div className="crm-stat"><b>{s.revoked}</b><span>Access Revoked</span></div>
        <div className="crm-stat"><b>{s.unassigned}</b><span>Unassigned</span></div>
      </div>

      <div className="crm-filters">
        <span className="crm-muted sm" style={{ flex: 1 }}>Company-owned phones & devices. Track assignment, handover / return and access status.</span>
        {isLocal && s.total === 0 && <button type="button" className="crm-btn ghost sm" onClick={seed} disabled={busy}>Seed Demo Devices</button>}
        <button type="button" className="crm-btn primary sm" onClick={() => setModal("create")}>+ Register Device</button>
      </div>

      <div className="crm-grid">
        <div className="crm-table-wrap">
          <table className="crm-table">
            <thead><tr><th>Device ID</th><th>Name</th><th>Phone</th><th>Employee</th><th>Model</th><th>Status</th><th>Access</th></tr></thead>
            <tbody>
              {list.data.length === 0 ? (
                <tr><td colSpan={7} className="crm-muted" style={{ padding: 16 }}>No devices registered.</td></tr>
              ) : list.data.map((d) => (
                <tr key={d.id} className={`crm-row${selected === d.id ? " is-active" : ""}`} onClick={() => openDetail(d.id)}>
                  <td className="crm-mono">{d.deviceCode}</td>
                  <td>{d.deviceName}</td>
                  <td className="crm-mono sm">{d.companyPhone || "—"}</td>
                  <td>{d.assignedEmployeeName || <span className="crm-muted sm">Unassigned</span>}</td>
                  <td className="crm-muted sm">{d.deviceModel || "—"}</td>
                  <td><Badge color={STATUS_BADGE[d.assetStatus] ?? "muted"} label={titleCase(d.assetStatus)} /></td>
                  <td>{d.accessRevoked ? <Badge color="red" label="Revoked" /> : <Badge color="green" label="Active" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="crm-draw">
          {selected == null ? (
            <div className="crm-draw-empty">Select a device to see its details and linked-device register.</div>
          ) : !detail ? (
            <p className="crm-muted">Loading…</p>
          ) : (
            <>
              <div className="crm-draw-head">
                <div><h3>{detail.deviceName}</h3><span className="crm-mono sm crm-muted">{detail.deviceCode}</span></div>
                <Badge color={STATUS_BADGE[detail.assetStatus] ?? "muted"} label={titleCase(detail.assetStatus)} />
              </div>
              <div className="crm-draw-body">
                <Kv label="Company Phone" value={detail.companyPhone || "—"} />
                <Kv label="WhatsApp Account" value={number?.phoneNumber || "—"} />
                <Kv label="Assigned Employee" value={detail.assignedEmployeeName || "Unassigned"} />
                <Kv label="Department" value={detail.department || "—"} />
                <Kv label="Device Model" value={detail.deviceModel || "—"} />
                <Kv label="Handover Date" value={detail.handoverDate || "—"} />
                <Kv label="Return Date" value={detail.returnDate || "—"} />
                <KvNode label="Access Status">{detail.accessRevoked ? <span className="crm-unverified">⚠ Revoked{detail.revokedAt ? ` · ${fmtDate(detail.revokedAt)}` : ""}</span> : <span className="crm-verified">✓ Active</span>}</KvNode>
              </div>

              <div className="crm-sec-title">Registered Linked Devices</div>
              <div className="crm-devices">
                {(detail.registeredLinkedDevices || []).length === 0 ? <span className="crm-muted sm">None.</span> :
                  detail.registeredLinkedDevices.map((ld, i) => (
                    <div key={i} className="crm-device"><span>{ld.name} <span className="crm-muted sm">· {ld.platform}</span></span><Badge color={DEVICE_BADGE[ld.status] ?? "muted"} label={titleCase(ld.status)} /></div>
                  ))}
              </div>

              <div className="crm-draw-actions" style={{ marginTop: 14 }}>
                <button type="button" className="crm-btn ghost sm" onClick={() => setModal("edit")}>✎ Edit</button>
                {!detail.returnDate && <button type="button" className="crm-btn warn sm" onClick={() => markReturned(detail.id)} disabled={busy}>↩ Mark Returned &amp; Revoke Access</button>}
              </div>
            </>
          )}
        </div>
      </div>

      {modal === "create" && opts && <DeviceModal opts={opts} onClose={() => setModal(null)} onSaved={(id) => { setModal(null); load(); openDetail(id); }} />}
      {modal === "edit" && detail && opts && <DeviceModal opts={opts} device={detail} onClose={() => setModal(null)} onSaved={() => { setModal(null); refresh(); }} />}
    </div>
  );
}

function Kv({ label, value }: { label: string; value: string }) { return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{value}</span></div>; }
function KvNode({ label, children }: { label: string; children: React.ReactNode }) { return <div className="crm-kv"><span className="crm-kv-l">{label}</span><span className="crm-kv-v">{children}</span></div>; }

function DeviceModal({ opts, device, onClose, onSaved }: { opts: CrmDeviceOptions; device?: CrmDevice; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState({
    deviceCode: device?.deviceCode ?? "", deviceName: device?.deviceName ?? "", companyPhone: device?.companyPhone ?? "",
    whatsappNumberId: device?.whatsappNumberId ?? 0, employee: device?.assignedEmployeeName ?? "", department: device?.department ?? "Sales",
    deviceModel: device?.deviceModel ?? "", assetStatus: device?.assetStatus ?? "in_use", handoverDate: device?.handoverDate ?? "", notes: device?.notes ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true); setErr(null);
    try {
      const e = opts.employees.find((x) => x.name === f.employee);
      const payload = {
        deviceName: f.deviceName, companyPhone: f.companyPhone || null, whatsappNumberId: f.whatsappNumberId || null,
        assignedEmployeeId: e?.id ?? null, assignedEmployeeName: f.employee || null, department: f.department || null,
        deviceModel: f.deviceModel || null, assetStatus: f.assetStatus, handoverDate: f.handoverDate || null, notes: f.notes || null,
      };
      if (device) { await api.adminCrmUpdateDevice(device.id, payload); onSaved(device.id); }
      else { const r = await api.adminCrmCreateDevice({ ...payload, deviceCode: f.deviceCode }); onSaved(r.data.id); }
    } catch (e) { setErr(e instanceof ApiError ? e.message : "Save failed."); } finally { setSaving(false); }
  };

  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>{device ? `Edit — ${device.deviceCode}` : "Register Device"}</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>
        <div className="crm-form-grid">
          {!device && <label className="crm-field"><span>Device ID *</span><input value={f.deviceCode} onChange={(e) => set("deviceCode", e.target.value)} placeholder="SF-DEV-005" /></label>}
          <label className="crm-field"><span>Device Name *</span><input value={f.deviceName} onChange={(e) => set("deviceName", e.target.value)} /></label>
          <label className="crm-field"><span>Company Phone</span><input value={f.companyPhone} onChange={(e) => set("companyPhone", e.target.value)} /></label>
          <label className="crm-field"><span>WhatsApp Account</span>
            <select value={f.whatsappNumberId} onChange={(e) => set("whatsappNumberId", Number(e.target.value))}>
              <option value={0}>— None —</option>{opts.numbers.map((n) => <option key={n.id} value={n.id}>{n.phoneNumber}</option>)}
            </select>
          </label>
          <label className="crm-field"><span>Assigned Employee</span>
            <select value={f.employee} onChange={(e) => set("employee", e.target.value)}>
              <option value="">— Unassigned —</option>{opts.employees.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
            </select>
          </label>
          <label className="crm-field"><span>Department</span><input value={f.department} onChange={(e) => set("department", e.target.value)} /></label>
          <label className="crm-field"><span>Device Model</span><input value={f.deviceModel} onChange={(e) => set("deviceModel", e.target.value)} /></label>
          <label className="crm-field"><span>Asset Status</span>
            <select value={f.assetStatus} onChange={(e) => set("assetStatus", e.target.value)}>
              {opts && ["in_use", "in_storage", "repair", "retired", "lost"].map((st) => <option key={st} value={st}>{titleCase(st)}</option>)}
            </select>
          </label>
          <label className="crm-field"><span>Handover Date</span><input type="date" value={f.handoverDate} onChange={(e) => set("handoverDate", e.target.value)} /></label>
          <label className="crm-field crm-span2"><span>Notes</span><textarea value={f.notes} onChange={(e) => set("notes", e.target.value)} /></label>
        </div>
        {err && <div className="crm-err">{err}</div>}
        <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={save} disabled={saving || !f.deviceName.trim() || (!device && !f.deviceCode.trim())}>{saving ? "Saving…" : device ? "Save" : "Register"}</button></div>
      </div>
    </div>
  );
}
