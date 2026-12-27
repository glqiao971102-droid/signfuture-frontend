"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmSourceRules, type CrmSourceRulesResponse } from "@/lib/api";

/**
 * Lead source detection (a section of the super-admin CRM Settings view). Incoming WhatsApp leads are attributed:
 *   Facebook — the customer tapped a Facebook / Instagram ad or post (WhatsApp says which one);
 *   Google   — their message contains one of the Google phrases (the Google ad's pre-filled text);
 *   Unknown  — anything else, until the salesperson asks the customer and sets it.
 * Every /admin/crm/settings/* endpoint re-checks super-admin on the server (403 SUPER_ADMIN_ONLY).
 */

type ListKey = "googlePhrases" | "facebookPhrases";
type Msg = { ok: boolean; text: string };
type Limits = CrmSourceRulesResponse["limits"];
type Counts = CrmSourceRulesResponse["counts"];

const FALLBACK_LIMITS: Limits = { maxPhrases: 10, maxChars: 200, minChars: 8 };

/**
 * The server's matcher normalisation (normalizeText in crm_lead_source_service.ts — keep in step): curly quotes,
 * Unicode compatibility forms, case, spacing, ALL trailing punctuation — so the length pre-check agrees with its 422.
 */
const norm = (raw: string) =>
  raw
    .replace(/[\u2018\u2019\u0060\u00B4\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s\p{P}]+$/u, "");
/** Same de-duplication key as the server (case / spacing-insensitive). */
const dupKey = (p: string) => p.trim().toLowerCase().replace(/\s+/g, " ");
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

const errText = (e: unknown, fallback: string) => {
  if (e instanceof ApiError && e.status === 403) return "Super admin only.";
  return e instanceof ApiError && e.message ? e.message : fallback;
};

const LISTS: { key: ListKey; title: string; hint: string; placeholder: string }[] = [
  {
    key: "googlePhrases",
    title: "Google phrases",
    hint: "The pre-filled text of your Google ad's WhatsApp button. A message that contains one marks the lead Google.",
    placeholder: "e.g. Hi, I'd like to ask about 3D signboards",
  },
  {
    key: "facebookPhrases",
    title: "Facebook phrases (optional)",
    hint: "Only for Facebook buttons that pre-fill text but send no ad referral (e.g. your Page's WhatsApp button). Ad and post clicks are detected automatically.",
    placeholder: "e.g. Hi, I saw your Facebook page",
  },
];

export function SourceRulesSection() {
  const [saved, setSaved] = useState<CrmSourceRules | null>(null);
  const [defaults, setDefaults] = useState<CrmSourceRules | null>(null);
  const [limits, setLimits] = useState<Limits>(FALLBACK_LIMITS);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [draft, setDraft] = useState<CrmSourceRules | null>(null);
  const [input, setInput] = useState<Record<ListKey, string>>({ googlePhrases: "", facebookPhrases: "" });
  const [inputErr, setInputErr] = useState<Record<ListKey, string | null>>({ googlePhrases: null, facebookPhrases: null });
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<Msg | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const r = await api.adminCrmSourceRules();
      if (!alive.current) return;
      setSaved(r.data);
      setDraft(r.data);
      setDefaults(r.defaults);
      setLimits(r.limits ?? FALLBACK_LIMITS);
      setCounts(r.counts);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && e.status === 403) setForbidden(true);
      else setLoadErr(errText(e, "Could not load the source detection rules."));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const setList = (key: ListKey, list: string[]) => {
    setDraft((d) => (d ? { ...d, [key]: list } : d));
    setSaveMsg(null);
  };

  const add = (key: ListKey) => {
    if (!draft) return;
    const p = input[key].trim();
    if (!p) return;
    const list = draft[key];
    let err: string | null = null;
    if (list.length >= limits.maxPhrases) err = `At most ${limits.maxPhrases} phrases.`;
    else if (p.length > limits.maxChars) err = `Keep it under ${limits.maxChars} characters.`;
    else if (norm(p).length < limits.minChars) err = `Too short — use at least ${limits.minChars} characters so ordinary messages don't match.`;
    else if (list.some((x) => dupKey(x) === dupKey(p))) err = "Already in the list.";
    setInputErr((m) => ({ ...m, [key]: err }));
    if (err) return;
    setList(key, [...list, p]);
    setInput((m) => ({ ...m, [key]: "" }));
  };

  const remove = (key: ListKey, i: number) => {
    if (!draft) return;
    setList(key, draft[key].filter((_, j) => j !== i));
    setInputErr((m) => ({ ...m, [key]: null }));
  };

  const patch: Partial<CrmSourceRules> = {};
  if (saved && draft) {
    for (const { key } of LISTS) if (!sameList(saved[key], draft[key])) patch[key] = draft[key];
  }
  const dirty = Object.keys(patch).length > 0;

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const r = await api.adminCrmSaveSourceRules(patch);
      if (!alive.current) return;
      setSaved(r.data);
      setDraft(r.data);
      setSaveMsg({ ok: true, text: "Saved — applies to new incoming WhatsApp messages." });
    } catch (e) {
      if (alive.current) setSaveMsg({ ok: false, text: errText(e, "Could not save the rules.") });
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const discard = () => {
    if (!saved) return;
    setDraft(saved);
    setInputErr({ googlePhrases: null, facebookPhrases: null });
    setSaveMsg(null);
  };

  const header = (
    <div className="crm-ov-card-h">
      <span>🧭 Lead source detection</span>
    </div>
  );

  if (forbidden) {
    return (
      <section className="crm-ov-card crm-srs">
        {header}
        <span className="crm-muted sm">Super admin only.</span>
      </section>
    );
  }
  if (loadErr) {
    return (
      <section className="crm-ov-card crm-srs">
        {header}
        <div className="crm-err crm-srs-errrow">
          <span>{loadErr}</span>
          <button type="button" className="crm-btn ghost sm" onClick={() => void load()}>Retry</button>
        </div>
        <style>{SRS_CSS}</style>
      </section>
    );
  }
  if (!saved || !draft) {
    return (
      <section className="crm-ov-card crm-srs">
        {header}
        <span className="crm-muted sm">Loading…</span>
      </section>
    );
  }

  return (
    <section className="crm-ov-card crm-srs">
      {header}
      <ol className="crm-srs-rules">
        <li><b>Facebook</b> — the customer tapped a Facebook / Instagram ad or post into WhatsApp (WhatsApp tells us which one).</li>
        <li><b>Google</b> — their message contains one of the Google phrases below.</li>
        <li><b>Unknown</b> — anything else. The salesperson asks the customer and sets it (referral, walk-in, Facebook, Google…).</li>
      </ol>

      {LISTS.map(({ key, title, hint, placeholder }) => {
        const list = draft[key];
        const full = list.length >= limits.maxPhrases;
        const isDefault = defaults ? sameList(list, defaults[key]) : true;
        return (
          <div key={key} className="crm-srs-list">
            <div className="crm-srs-list-h">
              <b>{title}</b>
              <span className="crm-muted sm">{list.length}/{limits.maxPhrases}</span>
              {!isDefault && defaults && (
                <button type="button" className="crm-srs-linkbtn" disabled={saving} onClick={() => { setList(key, defaults[key]); setInputErr((m) => ({ ...m, [key]: null })); }}>
                  Restore default
                </button>
              )}
            </div>
            <div className="crm-muted sm crm-srs-hint">{hint}</div>
            <div className="crm-srs-chips">
              {list.length === 0 ? (
                <span className="crm-muted sm">None.</span>
              ) : (
                list.map((p, i) => (
                  <span key={`${i}-${p}`} className="crm-srs-chip">
                    <span className="crm-srs-chip-t" title={p}>{p}</span>
                    <button type="button" aria-label={`Remove "${p}"`} disabled={saving} onClick={() => remove(key, i)}>✕</button>
                  </span>
                ))
              )}
            </div>
            <div className="crm-srs-add">
              <input
                className="crm-search"
                value={input[key]}
                maxLength={limits.maxChars}
                placeholder={full ? `Limit of ${limits.maxPhrases} reached` : placeholder}
                disabled={saving || full}
                onChange={(e) => { const v = e.target.value; setInput((m) => ({ ...m, [key]: v })); setInputErr((m) => ({ ...m, [key]: null })); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(key); } }}
              />
              <button type="button" className="crm-btn ghost sm" disabled={saving || full || !input[key].trim()} onClick={() => add(key)}>Add</button>
            </div>
            {inputErr[key] && <span className="crm-srs-msg is-bad">{inputErr[key]}</span>}
            {key === "googlePhrases" && list.length === 0 && (
              <div className="crm-note crm-srs-note"><span>⚠</span><span>No Google phrases — Google ad customers will show as Unknown until a salesperson confirms them.</span></div>
            )}
          </div>
        );
      })}

      <div className="crm-srs-actions">
        <button type="button" className="crm-btn primary sm" onClick={() => void save()} disabled={!dirty || saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        {dirty && !saving && <button type="button" className="crm-btn ghost sm" onClick={discard}>Discard changes</button>}
        {saveMsg ? (
          <span className={`crm-srs-msg${saveMsg.ok ? " is-ok" : " is-bad"}`}>{saveMsg.text}</span>
        ) : dirty ? (
          <span className="crm-muted sm">Unsaved changes.</span>
        ) : null}
      </div>

      <div className="crm-srs-stats">
        {counts ? (
          <>
            <span className="crm-srs-unk">Unknown: <b>{counts.unknown}</b></span>
            <span className="crm-srs-dot">·</span>
            <span>Facebook: <b>{counts.facebook}</b></span>
            <span className="crm-srs-dot">·</span>
            <span>Google: <b>{counts.google}</b></span>
            <span className="crm-muted">of {counts.total} active lead{counts.total === 1 ? "" : "s"}</span>
          </>
        ) : (
          <span className="crm-muted">Counts unavailable.</span>
        )}
      </div>
      <p className="crm-muted sm crm-srs-foot">
        Rules apply to new incoming messages. A lead still marked Unknown is upgraded when a later message carries a Facebook referral or a matching phrase; any other source a salesperson has set is never overwritten.
      </p>
      <style>{SRS_CSS}</style>
    </section>
  );
}

const SRS_CSS = `
.crm-srs-rules{margin:0 0 14px;padding-left:18px;font-size:12.5px;line-height:1.55;color:var(--text);}
.crm-srs-rules li{margin:2px 0;}
.crm-srs-list{margin:0 0 14px;padding-top:12px;border-top:1px solid var(--line-soft);}
.crm-srs-list-h{display:flex;align-items:baseline;gap:8px;font-size:13px;margin-bottom:2px;}
.crm-srs-hint{line-height:1.45;margin-bottom:8px;}
.crm-srs-linkbtn{margin-left:auto;background:none;border:none;padding:0;color:var(--cyan);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;}
.crm-srs-linkbtn:disabled{opacity:.55;cursor:default;}
.crm-srs-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;}
.crm-srs-chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:999px;padding:3px 4px 3px 11px;font-size:12px;}
.crm-srs-chip-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.crm-srs-chip button{flex:0 0 auto;width:20px;height:20px;border-radius:50%;border:none;background:rgba(148,163,184,.18);color:var(--muted);font-size:10px;cursor:pointer;line-height:1;}
.crm-srs-chip button:hover:not(:disabled){background:rgba(244,63,94,.25);color:#fda4af;}
.crm-srs-chip button:disabled{opacity:.55;cursor:default;}
.crm-srs-add{display:flex;gap:8px;align-items:center;}
.crm-srs-add .crm-search{flex:1;min-width:0;}
.crm-srs-msg{display:inline-block;font-size:12px;font-weight:600;line-height:1.4;margin-top:6px;}
.crm-srs-msg.is-ok{color:#6ee7b7;}
.crm-srs-msg.is-bad{color:#fda4af;}
.crm-srs-actions .crm-srs-msg{margin-top:0;}
.crm-note.crm-srs-note{margin:8px 0 0;}
.crm-srs-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
.crm-srs-stats{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 6px;font-size:12.5px;margin:16px 0 6px;padding-top:12px;border-top:1px solid var(--line-soft);}
.crm-srs-stats b{font-weight:800;font-variant-numeric:tabular-nums;}
.crm-srs-unk{color:#fcd34d;}
.crm-srs-dot{color:var(--muted);}
.crm-srs-foot{margin:4px 0 0;line-height:1.5;}
.crm-err.crm-srs-errrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:0;}
`;
