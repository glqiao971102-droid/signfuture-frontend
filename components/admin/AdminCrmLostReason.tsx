"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * #6 Lost-reason capture. Shown whenever a lead is moved to "Lost" (Leads Kanban drag,
 * Edit / New Lead modals, Inbox lead-status select) so the Pipeline report can rank WHY
 * deals are lost. Keys mirror the backend (crm_lead_status_service LOST_REASONS).
 *
 * Contract (used by AdminCrmLeads.tsx + AdminCrmInbox.tsx — keep these exports + props):
 *   LOST_REASONS, lostReasonLabel(key), LostReasonModal({ leadLabel?, initialReason?, initialNote?, onCancel, onConfirm })
 */
export const LOST_REASONS: { key: string; label: string }[] = [
  { key: "price", label: "Price too high" },
  { key: "competitor", label: "Went with a competitor" },
  { key: "no_response", label: "No response / ghosted" },
  { key: "budget_timing", label: "No budget / bad timing" },
  { key: "not_fit", label: "We can't do it (spec / size / material)" },
  { key: "just_browsing", label: "Just asking / browsing" },
  { key: "other", label: "Other" },
];

export const lostReasonLabel = (k: string | null | undefined) => LOST_REASONS.find((r) => r.key === k)?.label ?? (k ? k : "Unspecified");

/** Matches the backend column (crm_leads.lost_note varchar 255). */
const NOTE_MAX = 255;

export function LostReasonModal({
  leadLabel,
  initialReason,
  initialNote,
  onCancel,
  onConfirm,
}: {
  leadLabel?: string;
  initialReason?: string | null;
  initialNote?: string | null;
  onCancel: () => void;
  onConfirm: (reason: string, note: string) => void | Promise<void>;
}) {
  const [reason, setReason] = useState(initialReason ?? "");
  const [note, setNote] = useState(initialNote ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Keyboard users land on the chosen (or first) reason; arrow keys then move between reasons.
  useEffect(() => {
    const box = dialogRef.current;
    const target = box?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ?? box?.querySelector<HTMLInputElement>('input[type="radio"]');
    target?.focus();
  }, []);

  // Escape cancels (not while saving).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  const confirm = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await onConfirm(reason, note.trim());
    } catch (e) {
      // Callers usually close the modal first; if it is still open, say why nothing happened.
      setErr(e instanceof Error && e.message ? e.message : "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crm-modal-wrap" onClick={() => { if (!busy) onCancel(); }}>
      <div ref={dialogRef} className="crm-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId}>Why was this deal lost?</h2>
            {leadLabel ? <div className="crm-muted sm crm-lr-lead">{leadLabel}</div> : null}
          </div>
          <button type="button" className="crm-btn ghost sm" onClick={onCancel} disabled={busy}>Cancel</button>
        </div>

        <div className="crm-lr-options" role="radiogroup" aria-labelledby={titleId}>
          {LOST_REASONS.map((r) => (
            <label key={r.key} className={`crm-lr-opt${reason === r.key ? " is-on" : ""}${busy ? " is-busy" : ""}`}>
              <input type="radio" name={`crm-lost-reason${titleId}`} value={r.key} checked={reason === r.key} disabled={busy} onChange={() => setReason(r.key)} />
              <span>{r.label}</span>
            </label>
          ))}
        </div>

        <label className="crm-field">
          <span>Note (optional)</span>
          <textarea value={note} maxLength={NOTE_MAX} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="e.g. competitor quoted RM 300 less" />
          <small className="crm-lr-count">{note.length}/{NOTE_MAX}</small>
        </label>

        {err && <div className="crm-err" role="alert">{err}</div>}

        <div className="crm-actions">
          <span className="crm-muted sm">{reason ? <>Feeds the lost-reason chart in Pipeline &amp; Forecast.</> : "Pick a reason to continue."}</span>
          <button type="button" className="crm-btn primary" onClick={confirm} disabled={!reason || busy}>{busy ? "Saving…" : "Mark as Lost"}</button>
        </div>
      </div>
      <style>{LR_CSS}</style>
    </div>
  );
}

const LR_CSS = `
.crm-lr-lead{margin-top:3px;overflow-wrap:anywhere;}
.crm-lr-options{display:grid;gap:6px;margin-bottom:12px;}
.crm-lr-opt{display:flex;align-items:center;gap:10px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 12px;font-size:13px;cursor:pointer;transition:border-color .12s ease,background .12s ease;}
.crm-lr-opt:hover{border-color:rgba(53,216,255,.5);}
.crm-lr-opt:focus-within{box-shadow:0 0 0 2px rgba(53,216,255,.3);}
.crm-lr-opt.is-on{border-color:var(--cyan);background:rgba(53,216,255,.08);}
.crm-lr-opt.is-busy{opacity:.6;cursor:default;}
.crm-lr-opt input{margin:0;width:15px;height:15px;flex-shrink:0;accent-color:var(--cyan);}
.crm-lr-count{align-self:flex-end;font-size:11px;color:var(--muted);}
`;
