"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmAiModel, type CrmAiSettings, type CrmAiSettingsResponse } from "@/lib/api";
import { aiModelShort } from "./AdminCrmAiSummary";

/**
 * #5 Claude AI settings (a section of the super-admin CRM Settings view): master switch,
 * background reviewer, model, monthly budget + usage meter, review scope / thresholds / timing,
 * output language, connection test, usage breakdown and recent calls.
 * Every /admin/crm/settings/* endpoint re-checks super-admin on the server (403 SUPER_ADMIN_ONLY).
 * The API key itself is never entered or shown here — only whether the server has one.
 */

const MYR_PER_USD = 4.5; // display-only approximation
const BUDGET_MAX = 10_000;
const CONF_MIN = 0.3;
const CONF_MAX = 0.95;
const QUIET_MIN = 1;
const QUIET_MAX = 120;
const WAIT_MAX = 720;

type Usage = CrmAiSettingsResponse["usage"];
type Status = CrmAiSettingsResponse["status"];
type Env = CrmAiSettingsResponse["env"];
type Msg = { ok: boolean; text: string };
/** Number inputs are kept as strings while editing so a half-typed value doesn't jump around. */
type Draft = {
  enabled: boolean;
  autoScan: boolean;
  model: string;
  monthlyBudgetUsd: string;
  scope: CrmAiSettings["scope"];
  minConfidence: string;
  quietMinutes: string;
  maxWaitMinutes: string;
  outputLanguage: CrmAiSettings["outputLanguage"];
};

const toDraft = (s: CrmAiSettings): Draft => ({
  enabled: !!s.enabled,
  autoScan: !!s.autoScan,
  model: s.model,
  monthlyBudgetUsd: String(s.monthlyBudgetUsd),
  scope: s.scope,
  minConfidence: String(s.minConfidence),
  quietMinutes: String(s.quietMinutes),
  maxWaitMinutes: String(s.maxWaitMinutes),
  outputLanguage: s.outputLanguage,
});

const numIn = (raw: string, min: number, max: number): number | null => {
  const t = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(t) && !/^\.\d+$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const wholeIn = (raw: string, min: number, max: number): number | null => {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= min && n <= max ? n : null;
};

/** Only the keys that changed — validated — or an error message. */
function buildPatch(saved: CrmAiSettings, d: Draft): { patch: Partial<CrmAiSettings>; error: string | null } {
  const patch: Partial<CrmAiSettings> = {};
  if (d.enabled !== !!saved.enabled) patch.enabled = d.enabled;
  if (d.autoScan !== !!saved.autoScan) patch.autoScan = d.autoScan;
  if (d.model !== saved.model) patch.model = d.model;
  if (d.scope !== saved.scope) patch.scope = d.scope;
  if (d.outputLanguage !== saved.outputLanguage) patch.outputLanguage = d.outputLanguage;
  if (d.monthlyBudgetUsd.trim() !== String(saved.monthlyBudgetUsd)) {
    const n = numIn(d.monthlyBudgetUsd, 0, BUDGET_MAX);
    if (n === null) return { patch, error: `Monthly budget must be a number of US dollars from 0 to ${BUDGET_MAX.toLocaleString("en-US")}.` };
    const v = Math.round(n * 100) / 100;
    if (v !== saved.monthlyBudgetUsd) patch.monthlyBudgetUsd = v;
  }
  if (d.minConfidence.trim() !== String(saved.minConfidence)) {
    const n = numIn(d.minConfidence, CONF_MIN, CONF_MAX);
    if (n === null) return { patch, error: `Minimum confidence must be between ${CONF_MIN} and ${CONF_MAX}.` };
    const v = Math.round(n * 100) / 100;
    if (v !== saved.minConfidence) patch.minConfidence = v;
  }
  const quiet = d.quietMinutes.trim() !== String(saved.quietMinutes) ? wholeIn(d.quietMinutes, QUIET_MIN, QUIET_MAX) : saved.quietMinutes;
  if (quiet === null) return { patch, error: `Quiet period must be a whole number of minutes from ${QUIET_MIN} to ${QUIET_MAX}.` };
  if (quiet !== saved.quietMinutes) patch.quietMinutes = quiet;
  const wait = d.maxWaitMinutes.trim() !== String(saved.maxWaitMinutes) ? wholeIn(d.maxWaitMinutes, 1, WAIT_MAX) : saved.maxWaitMinutes;
  if (wait === null) return { patch, error: `Maximum wait must be a whole number of minutes from 1 to ${WAIT_MAX}.` };
  if (wait < quiet) return { patch, error: "Maximum wait can't be shorter than the quiet period." };
  if (wait !== saved.maxWaitMinutes) patch.maxWaitMinutes = wait;
  return { patch, error: null };
}

const usd = (n: number) => `$${n < 0.01 && n > 0 ? n.toFixed(4) : n.toFixed(2)}`;
const rm = (n: number) => `RM ${(n * MYR_PER_USD).toFixed(2)}`;

const MODEL_NOTE: Record<string, string> = {
  "claude-opus-5-6": "most accurate",
  "claude-sonnet-5-6": "balanced",
  "claude-haiku-5-5": "cheapest",
};
const modelOption = (m: CrmAiModel) =>
  `${aiModelShort(m.id)} — ${MODEL_NOTE[m.id] ?? m.label} · $${m.inputPerM} in / $${m.outputPerM} out per M tokens`;

const FEATURE_LABEL: Record<string, string> = {
  scan: "Conversation reviews (background + scan now)",
  summary: "Conversation summaries",
  review: "Alert second opinions",
  test: "Connection tests",
};
const STATUS_BADGE: Record<string, { cls: string; label: string }> = {
  ok: { cls: "green", label: "OK" },
  error: { cls: "red", label: "Error" },
  refused: { cls: "amber", label: "Declined" },
  invalid: { cls: "amber", label: "Unusable" },
  budget: { cls: "muted", label: "Over budget" },
};

const myTime = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime())
    ? "—"
    : d.toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
function ago(iso: string | null): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "—";
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
}

const errText = (e: unknown, fallback: string) => {
  if (e instanceof ApiError && e.status === 403) return "Super admin only.";
  return e instanceof ApiError && e.message ? e.message : fallback;
};

export function AiSettingsSection() {
  const [saved, setSaved] = useState<CrmAiSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [env, setEnv] = useState<Env | null>(null);
  const [models, setModels] = useState<CrmAiModel[]>([]);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<Msg | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<Msg | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** full=true also resets the form to the saved values (first load / retry). */
  const load = useCallback(async (full: boolean) => {
    if (full) setLoadErr(null);
    try {
      const r = await api.adminCrmAiSettings();
      if (!alive.current) return;
      setEnv(r.env);
      setModels(r.models);
      setUsage(r.usage);
      setStatus(r.status);
      if (full) {
        setSaved(r.data);
        setDraft(toDraft(r.data));
      }
    } catch (e) {
      if (!alive.current || !full) return; // a failed usage refresh keeps the last numbers
      if (e instanceof ApiError && e.status === 403) setForbidden(true);
      else setLoadErr(errText(e, "Could not load the AI settings."));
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
      const r = await api.adminCrmSaveAiSettings(built.patch);
      if (!alive.current) return;
      setSaved(r.data);
      setDraft(toDraft(r.data));
      setSaveMsg({ ok: true, text: "Saved — takes effect within a minute." });
      void load(false);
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

  const test = async () => {
    if (testing) return;
    setTesting(true);
    setTestMsg(null);
    try {
      const r = await api.adminCrmTestAi();
      if (!alive.current) return;
      const secs = r.latencyMs != null ? `${(r.latencyMs / 1000).toFixed(1)} s` : "—";
      const cost = r.costUsd != null ? usd(r.costUsd) : "—";
      setTestMsg(
        r.ok
          ? { ok: true, text: `✓ Connected — ${aiModelShort(r.model)} answered in ${secs} · cost ${cost}` }
          : { ok: false, text: `✗ ${r.error || "The test call failed."}` }
      );
      void load(false);
    } catch (e) {
      if (alive.current) setTestMsg({ ok: false, text: `✗ ${errText(e, "The test call failed.")}` });
    } finally {
      if (alive.current) setTesting(false);
    }
  };

  const header = (on: boolean | null) => (
    <div className="crm-ov-card-h">
      <span>🤖 Claude AI</span>
      {on !== null && <span className={`crm-badge crm-badge-${on ? "violet" : "muted"}`}>{on ? "On" : "Off"}</span>}
    </div>
  );

  if (forbidden) {
    return (
      <section className="crm-ov-card crm-ais">
        {header(null)}
        <span className="crm-muted sm">Super admin only.</span>
      </section>
    );
  }
  if (loadErr) {
    return (
      <section className="crm-ov-card crm-ais">
        {header(null)}
        <div className="crm-err crm-ais-errrow">
          <span>{loadErr}</span>
          <button type="button" className="crm-btn ghost sm" onClick={() => void load(true)}>Retry</button>
        </div>
        <style>{AIS_CSS}</style>
      </section>
    );
  }
  if (!saved || !draft || !env) {
    return (
      <section className="crm-ov-card crm-ais">
        {header(null)}
        <span className="crm-muted sm">Loading…</span>
      </section>
    );
  }

  const keyOk = env.anthropicKey;
  const spent = usage?.spentUsd ?? 0;
  const budget = usage?.budgetUsd ?? saved.monthlyBudgetUsd;
  const pct = budget > 0 ? (spent / budget) * 100 : spent > 0 ? 100 : 0;
  const barColor = pct >= 100 ? "#f43f5e" : pct >= 80 ? "#f59e0b" : "var(--cyan)";
  const knownModel = models.some((m) => m.id === draft.model);

  let testBlocked: string | null = null;
  if (!keyOk) testBlocked = "Add ANTHROPIC_API_KEY to the server .env first.";
  else if (!saved.enabled) testBlocked = "Turn Claude AI on and save first.";
  else if (dirty) testBlocked = "Save or discard your changes first — the test uses the saved model.";

  const featureRows = Object.entries(usage?.byFeature ?? {}).sort((a, b) => b[1].usd - a[1].usd);
  const modelRows = Object.entries(usage?.byModel ?? {}).sort((a, b) => b[1].usd - a[1].usd);

  return (
    <section className="crm-ov-card crm-ais">
      {header(saved.enabled)}
      <p className="crm-muted sm crm-ais-intro">
        Claude reviews WhatsApp conversations for possible disloyalty (payment to personal accounts, moving customers to
        personal numbers or apps, deals without invoices…), gives a second opinion on keyword alerts, and writes one-click
        conversation summaries. Everything it flags is a signal for a manager to review — never proof.
      </p>

      {keyOk ? (
        <div className="crm-ais-key is-ok">
          <span>✓ API key configured on the server</span>
          {env.anthropicBaseUrl && <span className="crm-muted sm">· custom API base URL in use (proxy / test server)</span>}
        </div>
      ) : (
        <div className="crm-note crm-ais-note">
          <span>🔑</span>
          <span>
            Add <code>ANTHROPIC_API_KEY</code> to the server <code>.env</code> (ask your developer) — never paste keys here.
            Until then nothing is sent to Claude.
          </span>
        </div>
      )}

      <div className="crm-ais-switchrow">
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label="Claude AI on"
          className={`crm-ais-switch${draft.enabled ? " is-on" : ""}`}
          onClick={() => edit({ enabled: !draft.enabled })}
          disabled={saving}
        >
          <span />
        </button>
        <div>
          <b>AI on</b>
          <div className="crm-muted sm">Master switch for every Claude feature (reviews, summaries, second opinions).</div>
        </div>
      </div>
      <div className="crm-ais-switchrow">
        <button
          type="button"
          role="switch"
          aria-checked={draft.autoScan}
          aria-label="Background reviewer"
          className={`crm-ais-switch${draft.autoScan ? " is-on" : ""}`}
          onClick={() => edit({ autoScan: !draft.autoScan })}
          disabled={saving || !draft.enabled}
        >
          <span />
        </button>
        <div>
          <b>Background reviewer</b>
          <div className="crm-muted sm">
            Reviews new WhatsApp messages automatically once a conversation has gone quiet.
            {!draft.enabled && " (Needs AI on.)"}
          </div>
        </div>
      </div>

      <div className="crm-form-grid crm-ais-grid">
        <label className="crm-field crm-span2">
          <span>Model</span>
          <select value={draft.model} disabled={saving} onChange={(e) => edit({ model: e.target.value })}>
            {!knownModel && <option value={draft.model}>{draft.model}</option>}
            {models.map((m) => <option key={m.id} value={m.id}>{modelOption(m)}</option>)}
          </select>
          <small className="crm-muted crm-ais-hint">
            Opus 5.6 requires 30-day data retention on your Anthropic account; if a model declines a request, a fallback
            model answers automatically (Haiku has no fallback).
          </small>
        </label>

        <label className="crm-field">
          <span>Monthly budget (USD)</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={BUDGET_MAX}
            step={1}
            value={draft.monthlyBudgetUsd}
            disabled={saving}
            onChange={(e) => edit({ monthlyBudgetUsd: e.target.value })}
          />
          <small className="crm-muted crm-ais-hint">
            AI calls stop for the rest of the month (Malaysia time) once this is spent. 0 = no AI calls.
          </small>
        </label>

        <div className="crm-field">
          <span>Spent this month{usage ? ` (${usage.month})` : ""}</span>
          <div className="crm-ais-meter">
            <div className="crm-progress">
              <div className="crm-progress-bar" style={{ width: `${Math.min(100, pct)}%`, background: barColor }} />
            </div>
            <div className="crm-ais-meter-t">
              <b>{usd(spent)}</b> of {usd(budget)}
              <span className="crm-muted"> · {usage?.calls ?? 0} call{usage?.calls === 1 ? "" : "s"}</span>
            </div>
            <small className="crm-muted crm-ais-hint">
              ≈ {rm(spent)} of {rm(budget)} (approx. at {MYR_PER_USD} MYR/USD)
              {pct >= 100 ? " — budget reached, AI calls are paused." : pct >= 80 ? " — over 80% used." : ""}
            </small>
          </div>
        </div>

        <label className="crm-field">
          <span>What the background reviewer reads</span>
          <select value={draft.scope} disabled={saving} onChange={(e) => edit({ scope: e.target.value as Draft["scope"] })}>
            <option value="all">All conversations</option>
            <option value="flagged_only">Only conversations with keyword hits</option>
          </select>
          <small className="crm-muted crm-ais-hint">&ldquo;Keyword hits&rdquo; costs less but misses risks the keyword rules can&apos;t see.</small>
        </label>

        <label className="crm-field">
          <span>Minimum confidence for an AI alert</span>
          <input
            type="number"
            inputMode="decimal"
            min={CONF_MIN}
            max={CONF_MAX}
            step={0.05}
            value={draft.minConfidence}
            disabled={saving}
            onChange={(e) => edit({ minConfidence: e.target.value })}
          />
          <small className="crm-muted crm-ais-hint">{CONF_MIN}–{CONF_MAX}. Higher = fewer, surer alerts.</small>
        </label>

        <label className="crm-field">
          <span>Quiet period (minutes)</span>
          <input
            type="number"
            inputMode="numeric"
            min={QUIET_MIN}
            max={QUIET_MAX}
            step={1}
            value={draft.quietMinutes}
            disabled={saving}
            onChange={(e) => edit({ quietMinutes: e.target.value })}
          />
          <small className="crm-muted crm-ais-hint">Review once a conversation has had no new message for this long.</small>
        </label>

        <label className="crm-field">
          <span>Maximum wait (minutes)</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={WAIT_MAX}
            step={1}
            value={draft.maxWaitMinutes}
            disabled={saving}
            onChange={(e) => edit({ maxWaitMinutes: e.target.value })}
          />
          <small className="crm-muted crm-ais-hint">A busy conversation is still reviewed after this long, even if it never goes quiet.</small>
          {Number(draft.maxWaitMinutes) > 28 && (
            <small className="crm-ais-hint" style={{ color: "#fcd34d" }}>
              Owner alerts wait at most 30 min for the AI check — with a longer wait, a keyword alert can be pushed before the AI verdict is in.
            </small>
          )}
        </label>

        <label className="crm-field">
          <span>Language of AI explanations &amp; summaries</span>
          <select value={draft.outputLanguage} disabled={saving} onChange={(e) => edit({ outputLanguage: e.target.value as Draft["outputLanguage"] })}>
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
          <small className="crm-muted crm-ais-hint">Quoted evidence always stays in the original language.</small>
        </label>
      </div>

      <div className="crm-ais-actions">
        <button type="button" className="crm-btn primary sm" onClick={() => void save()} disabled={!dirty || invalid !== null || saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        {dirty && !saving && <button type="button" className="crm-btn ghost sm" onClick={reset}>Discard changes</button>}
        <button
          type="button"
          className="crm-btn ghost sm"
          onClick={() => void test()}
          disabled={testing || Boolean(testBlocked)}
          title={testBlocked ?? "Send a tiny request with the saved model (costs a fraction of a cent)"}
        >
          {testing ? "Testing…" : "Test connection"}
        </button>
        {invalid ? (
          <span className="crm-ais-msg is-bad">{invalid}</span>
        ) : saveMsg ? (
          <span className={`crm-ais-msg${saveMsg.ok ? " is-ok" : " is-bad"}`}>{saveMsg.text}</span>
        ) : dirty ? (
          <span className="crm-muted sm">Unsaved changes.</span>
        ) : null}
      </div>
      {testMsg ? (
        <div className={`crm-ais-msg crm-ais-testmsg${testMsg.ok ? " is-ok" : " is-bad"}`}>{testMsg.text}</div>
      ) : testBlocked && !dirty ? (
        <div className="crm-muted sm crm-ais-testmsg">{testBlocked}</div>
      ) : null}

      <div className="crm-ais-status">
        <span>
          <b>{status?.pendingConversations ?? 0}</b> conversation{status?.pendingConversations === 1 ? "" : "s"} waiting for review
        </span>
        <span className="crm-ais-dot">·</span>
        <span title={status?.lastScanAt ? myTime(status.lastScanAt) : undefined}>last review {ago(status?.lastScanAt ?? null)}</span>
        {saved.enabled && !saved.autoScan && (
          <>
            <span className="crm-ais-dot">·</span>
            <span className="crm-muted">background reviewer paused</span>
          </>
        )}
        <span style={{ flex: 1 }} />
        <button type="button" className="crm-btn ghost sm" onClick={() => void load(false)}>↻ Refresh</button>
      </div>

      <div className="crm-ais-tables">
        <UsageTable title="By feature" rows={featureRows} label={(k) => FEATURE_LABEL[k] ?? k} />
        <UsageTable title="By model" rows={modelRows} label={(k) => aiModelShort(k)} />
      </div>

      <div className="crm-ais-sub">Recent calls</div>
      {!usage || usage.recent.length === 0 ? (
        <span className="crm-muted sm">No AI calls yet.</span>
      ) : (
        <div className="crm-table-wrap">
          <table className="crm-table crm-ais-table">
            <thead>
              <tr><th>Time (MY)</th><th>Feature</th><th>By</th><th>Model</th><th>Status</th><th className="num">Cost</th></tr>
            </thead>
            <tbody>
              {usage.recent.map((r) => {
                const st = STATUS_BADGE[r.status] ?? { cls: "muted", label: r.status };
                return (
                  <tr key={r.id}>
                    <td>{myTime(r.at)}</td>
                    <td>
                      {FEATURE_LABEL[r.feature] ?? r.feature}
                      {r.conversationId != null && <span className="crm-muted"> · #{r.conversationId}</span>}
                    </td>
                    <td className="crm-ais-by">{r.by ?? <span className="crm-muted">Background</span>}</td>
                    <td>{aiModelShort(r.model)}</td>
                    <td>
                      <span className={`crm-badge crm-badge-${st.cls}`} title={r.error ?? undefined}>{st.label}</span>
                      {r.error && <div className="crm-muted crm-ais-callerr">{r.error}</div>}
                    </td>
                    <td className="num">{usd(r.costUsd)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <style>{AIS_CSS}</style>
    </section>
  );
}

function UsageTable({ title, rows, label }: { title: string; rows: [string, { calls: number; usd: number }][]; label: (k: string) => string }) {
  return (
    <div className="crm-ais-usage">
      <div className="crm-ais-sub">{title} · this month</div>
      {rows.length === 0 ? (
        <span className="crm-muted sm">Nothing yet.</span>
      ) : (
        <div className="crm-table-wrap">
          <table className="crm-table crm-ais-table">
            <thead><tr><th>{title === "By model" ? "Model" : "Feature"}</th><th className="num">Calls</th><th className="num">Cost</th></tr></thead>
            <tbody>
              {rows.map(([k, v]) => (
                <tr key={k}><td>{label(k)}</td><td className="num">{v.calls}</td><td className="num">{usd(v.usd)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const AIS_CSS = `
.crm-ais-intro{margin:0 0 12px;line-height:1.5;}
.crm-ais-key{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px;font-size:12.5px;font-weight:700;margin-bottom:14px;}
.crm-ais-key.is-ok{color:#6ee7b7;}
.crm-note.crm-ais-note{margin:0 0 14px;}
.crm-ais-switchrow{display:flex;align-items:flex-start;gap:12px;margin-bottom:12px;font-size:13px;line-height:1.45;}
.crm-ais-switch{flex:0 0 auto;width:44px;height:24px;border-radius:999px;border:1px solid var(--line-soft);background:var(--panel-strong);cursor:pointer;position:relative;padding:0;margin-top:1px;transition:background .15s,border-color .15s;}
.crm-ais-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#7d93b0;transition:transform .18s,background .18s;}
.crm-ais-switch.is-on{background:#a855f7;border-color:#a855f7;}
.crm-ais-switch.is-on span{transform:translateX(20px);background:#fff;}
.crm-ais-switch:disabled{opacity:.55;cursor:default;}
.crm-ais-switch:focus-visible{outline:2px solid var(--cyan);outline-offset:2px;}
.crm-form-grid.crm-ais-grid{gap:4px 14px;margin-top:6px;}
.crm-ais-hint{font-size:11px;line-height:1.4;}
.crm-ais-meter{display:flex;flex-direction:column;gap:5px;padding-top:4px;}
.crm-ais-meter-t{font-size:12.5px;font-variant-numeric:tabular-nums;}
.crm-ais-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;}
.crm-ais-msg{font-size:12px;font-weight:600;line-height:1.4;}
.crm-ais-msg.is-ok{color:#6ee7b7;}
.crm-ais-msg.is-bad{color:#fda4af;}
.crm-ais-testmsg{margin-top:8px;overflow-wrap:anywhere;}
.crm-ais-status{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;font-size:12.5px;margin:16px 0 10px;padding-top:12px;border-top:1px solid var(--line-soft);}
.crm-ais-status b{font-weight:800;font-variant-numeric:tabular-nums;}
.crm-ais-dot{color:var(--muted);}
.crm-ais-tables{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:12px;margin-bottom:12px;}
.crm-ais-by{max-width:160px;overflow-wrap:anywhere;}
.crm-ais-usage{min-width:0;}
.crm-ais-sub{font-size:11px;font-weight:800;color:#d8b4fe;text-transform:uppercase;letter-spacing:.4px;margin:4px 0 6px;}
.crm-table.crm-ais-table{font-size:12.5px;}
.crm-table.crm-ais-table th,.crm-table.crm-ais-table td{padding:7px 10px;}
.crm-table.crm-ais-table .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}
.crm-ais-callerr{font-size:11px;line-height:1.35;margin-top:3px;max-width:320px;overflow-wrap:anywhere;}
.crm-err.crm-ais-errrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:0;}
@media(max-width:560px){.crm-ais-callerr{max-width:none;}}
`;
