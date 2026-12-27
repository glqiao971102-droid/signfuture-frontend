"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmDealSettings, type CrmDealSettingsResponse } from "@/lib/api";

/**
 * #4 Lead ↔ storefront-order matching settings (a section of the super-admin CRM Settings view).
 * Auto-match on/off + the matching window; live link stats; a one-off "re-match everything" pass.
 * Every /admin/crm/settings/* endpoint re-checks super-admin on the server (403 SUPER_ADMIN_ONLY).
 */

const WINDOW_MIN = 30;
const WINDOW_MAX = 730;
const GRACE_MIN = 0;
const GRACE_MAX = 30;

type Stats = CrmDealSettingsResponse["stats"];
/** Number inputs are kept as strings while editing so a half-typed value doesn't jump around. */
type Draft = { autoMatch: boolean; windowDays: string; graceDaysBefore: string };
type Msg = { ok: boolean; text: string };

const toDraft = (s: CrmDealSettings): Draft => ({
  autoMatch: !!s.autoMatch,
  windowDays: String(s.windowDays),
  graceDaysBefore: String(s.graceDaysBefore),
});

/** Parse a whole number in [min, max]; null when invalid. */
function wholeIn(raw: string, min: number, max: number): number | null {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
}

/** Only the keys that changed — validated — or an error message. */
function buildPatch(saved: CrmDealSettings, d: Draft): { patch: Partial<CrmDealSettings>; error: string | null } {
  const patch: Partial<CrmDealSettings> = {};
  if (d.autoMatch !== !!saved.autoMatch) patch.autoMatch = d.autoMatch;
  if (d.windowDays.trim() !== String(saved.windowDays)) {
    const n = wholeIn(d.windowDays, WINDOW_MIN, WINDOW_MAX);
    if (n === null) return { patch, error: `Match window must be a whole number of days from ${WINDOW_MIN} to ${WINDOW_MAX}.` };
    if (n !== saved.windowDays) patch.windowDays = n;
  }
  if (d.graceDaysBefore.trim() !== String(saved.graceDaysBefore)) {
    const n = wholeIn(d.graceDaysBefore, GRACE_MIN, GRACE_MAX);
    if (n === null) return { patch, error: `Grace days must be a whole number from ${GRACE_MIN} to ${GRACE_MAX}.` };
    if (n !== saved.graceDaysBefore) patch.graceDaysBefore = n;
  }
  return { patch, error: null };
}

function lastRun(iso: string | null): { text: string; title: string } {
  if (!iso) return { text: "not yet", title: "The matcher hasn't run yet." };
  const at = new Date(iso);
  if (isNaN(at.getTime())) return { text: "—", title: "" };
  const s = Math.max(0, Math.round((Date.now() - at.getTime()) / 1000));
  const text = s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
  const title = at.toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return { text, title };
}

const errText = (e: unknown, fallback: string) => {
  if (e instanceof ApiError && e.status === 403) return "Super admin only.";
  return e instanceof ApiError && e.message ? e.message : fallback;
};

export function DealSettingsSection() {
  const [saved, setSaved] = useState<CrmDealSettings | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<Msg | null>(null);
  const [rematching, setRematching] = useState(false);
  const [rematchMsg, setRematchMsg] = useState<Msg | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** full=true also resets the form to the saved values (first load / retry). */
  const load = useCallback(async (full: boolean) => {
    if (full) setLoadErr(null);
    try {
      const r = await api.adminCrmDealSettings();
      if (!alive.current) return;
      setStats(r.stats);
      if (full) {
        setSaved(r.data);
        setDraft(toDraft(r.data));
      }
    } catch (e) {
      if (!alive.current || !full) return; // a failed stats refresh keeps the last numbers
      if (e instanceof ApiError && e.status === 403) setForbidden(true);
      else setLoadErr(errText(e, "Could not load the matching settings."));
    }
  }, []);
  useEffect(() => { void load(true); }, [load]);

  const edit = (p: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
    setSaveMsg(null);
  };

  const { patch, error: invalid } = saved && draft ? buildPatch(saved, draft) : { patch: {}, error: null };
  const dirty = Object.keys(patch).length > 0 || invalid !== null;

  const save = async () => {
    if (!saved || !draft || saving) return;
    const built = buildPatch(saved, draft);
    if (built.error) { setSaveMsg({ ok: false, text: built.error }); return; }
    if (!Object.keys(built.patch).length) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const r = await api.adminCrmSaveDealSettings(built.patch);
      if (!alive.current) return;
      setSaved(r.data);
      setDraft(toDraft(r.data));
      setSaveMsg({ ok: true, text: "Saved — applies to matching from now on." });
    } catch (e) {
      if (alive.current) setSaveMsg({ ok: false, text: errText(e, "Could not save the settings.") });
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const reset = () => {
    if (!saved) return;
    setDraft(toDraft(saved));
    setSaveMsg(null);
  };

  const rematch = async () => {
    if (rematching) return;
    const ok = confirm(
      "Re-match ALL storefront orders against active leads now?\n\nOnly orders that aren't linked yet are considered — existing links, and orders an admin unlinked, are never changed." +
        (saved && !saved.autoMatch ? "\n\nThis runs once even though auto-matching is paused." : "")
    );
    if (!ok) return;
    setRematching(true);
    setRematchMsg(null);
    try {
      const r = await api.adminCrmRematchDeals();
      if (!alive.current) return;
      setRematchMsg({ ok: true, text: `Scanned ${r.scanned} · linked ${r.linked} · skipped ${r.skipped}` });
      await load(false);
    } catch (e) {
      if (alive.current) setRematchMsg({ ok: false, text: errText(e, "Re-matching failed — please try again.") });
    } finally {
      if (alive.current) setRematching(false);
    }
  };

  const header = (
    <div className="crm-ov-card-h">
      <span>🔗 Lead ↔ Order matching</span>
    </div>
  );

  if (forbidden) {
    return (
      <section className="crm-ov-card crm-dls">
        {header}
        <span className="crm-muted sm">Super admin only.</span>
      </section>
    );
  }
  if (loadErr) {
    return (
      <section className="crm-ov-card crm-dls">
        {header}
        <div className="crm-err crm-dls-errrow">
          <span>{loadErr}</span>
          <button type="button" className="crm-btn ghost sm" onClick={() => void load(true)}>Retry</button>
        </div>
        <style>{DLS_CSS}</style>
      </section>
    );
  }
  if (!saved || !draft) {
    return (
      <section className="crm-ov-card crm-dls">
        {header}
        <span className="crm-muted sm">Loading…</span>
      </section>
    );
  }

  const run = lastRun(stats?.lastRunAt ?? null);

  return (
    <section className="crm-ov-card crm-dls">
      {header}
      <p className="crm-muted sm crm-dls-intro">
        Storefront orders are linked to the CRM lead with the same phone number, so a lead shows what the customer actually
        bought and the salesperson is credited with real revenue.
      </p>

      <div className="crm-dls-switchrow">
        <button
          type="button"
          role="switch"
          aria-checked={draft.autoMatch}
          aria-label="Auto-match new orders"
          className={`crm-dls-switch${draft.autoMatch ? " is-on" : ""}`}
          onClick={() => edit({ autoMatch: !draft.autoMatch })}
          disabled={saving}
        >
          <span />
        </button>
        <div>
          <b>Auto-match new orders</b>
          <div className="crm-muted sm">
            Every minute, new orders are linked to the most recent active lead with the same phone number.
          </div>
        </div>
      </div>

      <div className="crm-form-grid crm-dls-grid">
        <label className="crm-field">
          <span>Match window (days after the lead)</span>
          <input
            type="number"
            inputMode="numeric"
            min={WINDOW_MIN}
            max={WINDOW_MAX}
            step={1}
            value={draft.windowDays}
            disabled={saving}
            onChange={(e) => edit({ windowDays: e.target.value })}
          />
          <small className="crm-muted crm-dls-hint">Orders placed up to this many days after the lead was created count for it ({WINDOW_MIN}–{WINDOW_MAX}).</small>
        </label>
        <label className="crm-field">
          <span>Grace before the lead (days)</span>
          <input
            type="number"
            inputMode="numeric"
            min={GRACE_MIN}
            max={GRACE_MAX}
            step={1}
            value={draft.graceDaysBefore}
            disabled={saving}
            onChange={(e) => edit({ graceDaysBefore: e.target.value })}
          />
          <small className="crm-muted crm-dls-hint">Also accept orders placed shortly before the lead was created — e.g. the customer ordered, then messaged ({GRACE_MIN}–{GRACE_MAX}).</small>
        </label>
      </div>

      {!saved.autoMatch && (
        <div className="crm-note crm-dls-note">
          <span>⏸</span>
          <span>Auto-matching is paused — new orders aren&apos;t linked until it&apos;s turned back on. Manual links from a lead still work.</span>
        </div>
      )}

      <div className="crm-dls-actions">
        <button type="button" className="crm-btn primary sm" onClick={() => void save()} disabled={!dirty || invalid !== null || saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        {dirty && !saving && (
          <button type="button" className="crm-btn ghost sm" onClick={reset}>Discard changes</button>
        )}
        {invalid ? (
          <span className="crm-dls-msg is-bad">{invalid}</span>
        ) : saveMsg ? (
          <span className={`crm-dls-msg${saveMsg.ok ? " is-ok" : " is-bad"}`}>{saveMsg.text}</span>
        ) : dirty ? (
          <span className="crm-muted sm">Unsaved changes — existing links are never changed.</span>
        ) : null}
      </div>

      <div className="crm-dls-stats">
        {stats ? (
          <>
            <span><b>{stats.linked}</b> linked</span>
            <span className="crm-muted">({stats.auto} auto · {stats.manual} manual)</span>
            <span className="crm-dls-dot">·</span>
            <span title="Orders an admin unlinked — the matcher never links them again.">
              <b>{stats.rejected}</b> rejected
            </span>
            <span className="crm-dls-dot">·</span>
            <span>
              orders linked <b>{stats.ordersLinked}</b> / {stats.ordersTotal}
            </span>
            <span className="crm-dls-dot">·</span>
            <span title={run.title}>last run {run.text}</span>
          </>
        ) : (
          <span className="crm-muted">Stats unavailable.</span>
        )}
      </div>

      <div className="crm-dls-actions crm-dls-rematch">
        <button
          type="button"
          className="crm-btn ghost sm"
          onClick={() => void rematch()}
          disabled={rematching || dirty}
          title={dirty ? "Save or discard your changes first — re-matching uses the saved settings." : "Run the matcher over every storefront order now"}
        >
          {rematching ? "Re-matching…" : "Re-match all orders now"}
        </button>
        {rematchMsg && (
          <span
            className={`crm-dls-msg${rematchMsg.ok ? " is-ok" : " is-bad"}`}
            title={rematchMsg.ok ? "Skipped = orders whose phone number is shared by more than 2 customer accounts." : undefined}
          >
            {rematchMsg.text}
          </span>
        )}
      </div>
      <style>{DLS_CSS}</style>
    </section>
  );
}

const DLS_CSS = `
.crm-dls-intro{margin:0 0 12px;line-height:1.5;}
.crm-dls-switchrow{display:flex;align-items:flex-start;gap:12px;margin-bottom:14px;font-size:13px;line-height:1.45;}
.crm-dls-switch{flex:0 0 auto;width:44px;height:24px;border-radius:999px;border:1px solid var(--line-soft);background:var(--panel-strong);cursor:pointer;position:relative;padding:0;margin-top:1px;transition:background .15s,border-color .15s;}
.crm-dls-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#7d93b0;transition:transform .18s,background .18s;}
.crm-dls-switch.is-on{background:var(--cyan);border-color:var(--cyan);}
.crm-dls-switch.is-on span{transform:translateX(20px);background:#fff;}
.crm-dls-switch:disabled{opacity:.55;cursor:default;}
.crm-dls-switch:focus-visible{outline:2px solid var(--cyan);outline-offset:2px;}
.crm-form-grid.crm-dls-grid{gap:4px 14px;}
.crm-dls-hint{font-size:11px;line-height:1.4;}
.crm-note.crm-dls-note{margin:2px 0 12px;}
.crm-dls-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
.crm-dls-msg{font-size:12px;font-weight:600;line-height:1.4;}
.crm-dls-msg.is-ok{color:#6ee7b7;}
.crm-dls-msg.is-bad{color:#fda4af;}
.crm-dls-stats{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 6px;font-size:12.5px;margin:16px 0 10px;padding-top:12px;border-top:1px solid var(--line-soft);}
.crm-dls-stats b{font-weight:800;font-variant-numeric:tabular-nums;}
.crm-dls-dot{color:var(--muted);}
.crm-err.crm-dls-errrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:0;}
`;
