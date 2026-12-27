"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  api,
  ApiError,
  type CrmIntegrationEnv,
  type CrmNotifyChannelResult,
  type CrmNotifyLogRow,
  type CrmNotifySettings,
  type CrmNotifySettingsResponse,
  type CrmNotifyTestResult,
  type CrmTelegramChat,
} from "@/lib/api";

/**
 * 🔔 Owner Alerts (#3) — a section of the super-admin CRM Settings tab.
 * Instant email / Telegram push to the owner for serious risk alerts and big deals (never WhatsApp).
 * Producers queue events into crm_notification_log; a 30 s background sweeper delivers them.
 * Bot tokens / API keys live only in the server .env — this UI only shows whether they are set.
 *   data: api.adminCrmNotifySettings / adminCrmSaveNotifySettings / adminCrmTestNotify / adminCrmTelegramChats
 */

type Severity = CrmNotifySettings["riskMinSeverity"];
type EditableKey = Exclude<keyof CrmNotifySettings, "enabledAt">;
type Values = Omit<CrmNotifySettings, "enabledAt">;
type LogRow = CrmNotifyLogRow;
type Tone = "green" | "amber" | "muted";
type Note = { tone: "ok" | "warn"; text: string };
type LoadError = { status: number; message: string };

/** Form state — number / list inputs stay strings while typing; parsed + validated in readDraft(). */
type Draft = {
  enabled: boolean;
  emailEnabled: boolean;
  emailRecipients: string;
  telegramEnabled: boolean;
  telegramChatIds: string[];
  riskEnabled: boolean;
  riskMinSeverity: Severity;
  waitForAi: boolean;
  skipAiFalsePositive: boolean;
  bigLeadEnabled: boolean;
  bigLeadMin: string;
  bigWinEnabled: boolean;
  bigWinMin: string;
  bigOrderEnabled: boolean;
  bigOrderMin: string;
  hourlyCap: string;
};

// Mirrors the server-side validation (crm_settings_service.ts sanitize) — the server re-checks anyway.
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
const TG_CHAT_RE = /^(-?\d{3,20}|@[A-Za-z0-9_]{4,64})$/;
const MAX_RECIPIENTS = 10;
const MAX_CHATS = 10;
const MAX_RM = 10_000_000;
const MAX_CAP = 500;
const MY_TZ = "Asia/Kuala_Lumpur";

const SEVERITIES: { value: Severity; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "critical", label: "Critical" },
];
const KEYS: EditableKey[] = [
  "enabled", "emailEnabled", "emailRecipients", "telegramEnabled", "telegramChatIds",
  "riskEnabled", "riskMinSeverity", "waitForAi", "skipAiFalsePositive",
  "bigLeadEnabled", "bigLeadMin", "bigWinEnabled", "bigWinMin", "bigOrderEnabled", "bigOrderMin", "hourlyCap",
];
/** The test send uses the SAVED channel settings, so it waits until these are saved. */
const CHANNEL_KEYS: EditableKey[] = ["emailEnabled", "emailRecipients", "telegramEnabled", "telegramChatIds"];

const KIND: Record<string, { label: string; cls: string }> = {
  risk: { label: "Risk", cls: "crm-badge-red" },
  big_lead: { label: "Big lead", cls: "crm-badge-blue" },
  big_win: { label: "Big win", cls: "crm-badge-green" },
  big_order: { label: "Big order", cls: "crm-badge-cyan" },
  test: { label: "Test", cls: "crm-badge-muted" },
};
const STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: "Sent", cls: "crm-badge-green" },
  pending: { label: "Pending", cls: "crm-badge-amber" },
  sending: { label: "Sending", cls: "crm-badge-amber" },
  failed: { label: "Failed", cls: "crm-badge-red" },
  skipped: { label: "Skipped", cls: "crm-badge-muted" },
  capped: { label: "Capped", cls: "crm-badge-violet" },
};
const STATUS_ORDER = ["sent", "pending", "sending", "failed", "skipped", "capped"];
const NO_ENV: CrmIntegrationEnv = { anthropicKey: false, anthropicBaseUrl: false, telegramToken: false, resendKey: false, mailFrom: null, superAdmins: [] };
const LIVE_REFRESH_MS = 15_000;

// ---- helpers ----------------------------------------------------------------------------------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Cut to n UTF-16 units with "…", never between the two halves of an emoji. */
const clipText = (s: string, n: number) => {
  if (s.length <= n) return s;
  const c = s.charCodeAt(n - 2);
  return `${s.slice(0, c >= 0xd800 && c <= 0xdbff ? n - 2 : n - 1)}…`;
};

/** "27 Dec, 14:05" (Malaysia time); withYear → "27 Dec 2026, 14:05". */
function fmtMy(iso: string | null | undefined, withYear = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: MY_TZ, day: "numeric", month: "short", year: withYear ? "numeric" : undefined,
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const p = (t: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === t)?.value ?? "";
  return `${p("day")} ${p("month")}${withYear ? ` ${p("year")}` : ""}, ${p("hour")}:${p("minute")}`;
}

/** "14:05" (Malaysia time). */
function fmtClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: MY_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
}

/** Email list typed one per line, or comma / semicolon / space separated → lower-cased, de-duplicated. */
function splitList(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)));
}

function toDraft(s: CrmNotifySettings): Draft {
  return {
    enabled: Boolean(s.enabled),
    emailEnabled: Boolean(s.emailEnabled),
    emailRecipients: (s.emailRecipients ?? []).join("\n"),
    telegramEnabled: Boolean(s.telegramEnabled),
    telegramChatIds: [...(s.telegramChatIds ?? [])],
    riskEnabled: Boolean(s.riskEnabled),
    riskMinSeverity: s.riskMinSeverity ?? "high",
    waitForAi: Boolean(s.waitForAi),
    skipAiFalsePositive: Boolean(s.skipAiFalsePositive),
    bigLeadEnabled: Boolean(s.bigLeadEnabled),
    bigLeadMin: String(s.bigLeadMin ?? ""),
    bigWinEnabled: Boolean(s.bigWinEnabled),
    bigWinMin: String(s.bigWinMin ?? ""),
    bigOrderEnabled: Boolean(s.bigOrderEnabled),
    bigOrderMin: String(s.bigOrderMin ?? ""),
    hourlyCap: String(s.hourlyCap ?? ""),
  };
}

/** Parse + validate the form into the settings shape (same rules as the server). */
function readDraft(d: Draft): { values: Values; errors: Partial<Record<EditableKey, string>> } {
  const errors: Partial<Record<EditableKey, string>> = {};
  const emails = splitList(d.emailRecipients);
  const bad = emails.filter((e) => !EMAIL_RE.test(e));
  if (bad.length) errors.emailRecipients = `Not a valid email: ${bad.slice(0, 3).join(", ")}${bad.length > 3 ? "…" : ""}`;
  else if (emails.length > MAX_RECIPIENTS) errors.emailRecipients = `At most ${MAX_RECIPIENTS} recipients.`;

  const money = (key: "bigLeadMin" | "bigWinMin" | "bigOrderMin"): number => {
    const raw = d[key].trim();
    const n = Number(raw);
    if (raw === "" || !Number.isFinite(n) || n < 0 || n > MAX_RM) {
      errors[key] = `Enter an amount from 0 to ${MAX_RM.toLocaleString("en-MY")}.`;
      return Number.NaN;
    }
    return Math.round(n * 100) / 100;
  };
  const capRaw = d.hourlyCap.trim();
  const cap = Number(capRaw);
  if (capRaw === "" || !Number.isInteger(cap) || cap < 1 || cap > MAX_CAP) errors.hourlyCap = `Enter a whole number from 1 to ${MAX_CAP}.`;

  return {
    values: {
      enabled: d.enabled,
      emailEnabled: d.emailEnabled,
      emailRecipients: emails,
      telegramEnabled: d.telegramEnabled,
      telegramChatIds: d.telegramChatIds,
      riskEnabled: d.riskEnabled,
      riskMinSeverity: d.riskMinSeverity,
      waitForAi: d.waitForAi,
      skipAiFalsePositive: d.skipAiFalsePositive,
      bigLeadEnabled: d.bigLeadEnabled,
      bigLeadMin: money("bigLeadMin"),
      bigWinEnabled: d.bigWinEnabled,
      bigWinMin: money("bigWinMin"),
      bigOrderEnabled: d.bigOrderEnabled,
      bigOrderMin: money("bigOrderMin"),
      hourlyCap: errors.hourlyCap ? Number.NaN : cap,
    },
    errors,
  };
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function errMsg(e: unknown, fallback: string): string {
  if (e instanceof ApiError) return e.status === 403 ? "Super admin only." : e.message || fallback;
  return fallback;
}

function emailReadiness(v: Values, env: CrmIntegrationEnv): { tone: Tone; text: string } {
  if (!v.emailEnabled) return { tone: "muted", text: "Off" };
  if (!env.resendKey) return { tone: "amber", text: "Resend key missing on server" };
  const own = v.emailRecipients.filter((e) => EMAIL_RE.test(e)).length;
  const admins = env.superAdmins?.length ?? 0;
  if (!own && !admins) return { tone: "amber", text: "No recipients — add an email address" };
  return { tone: "green", text: own ? `Ready · ${plural(own, "recipient")}` : `Ready · super admins (${admins})` };
}

function telegramReadiness(v: Values, env: CrmIntegrationEnv): { tone: Tone; text: string } {
  if (!v.telegramEnabled) return { tone: "muted", text: "Off" };
  if (!env.telegramToken) {
    return { tone: "amber", text: "Bot token missing on server — ask your developer to add TELEGRAM_BOT_TOKEN to the server .env" };
  }
  if (!v.telegramChatIds.length) return { tone: "amber", text: "No chat yet" };
  return { tone: "green", text: `Ready · ${plural(v.telegramChatIds.length, "chat")}` };
}

const chatTypeLabel = (t: string) =>
  t === "private" ? "Private chat" : t === "group" || t === "supergroup" ? "Group" : t === "channel" ? "Channel" : t || "Chat";

// ---- component --------------------------------------------------------------------------------

export function NotifySettingsSection() {
  const [res, setRes] = useState<CrmNotifySettingsResponse | null>(null);
  const [saved, setSaved] = useState<CrmNotifySettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<LoadError | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [logErr, setLogErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<Note | null>(null);
  const [testing, setTesting] = useState(false);
  const [testRes, setTestRes] = useState<CrmNotifyTestResult | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatErr, setChatErr] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<CrmTelegramChat[] | null>(null);
  const [detectErr, setDetectErr] = useState<string | null>(null);
  const refreshBusy = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const r = await api.adminCrmNotifySettings();
      if (!r || !r.data) throw new ApiError(500, "The server returned no settings.");
      setRes(r);
      setSaved(r.data);
      setDraft(toDraft(r.data));
    } catch (e) {
      setLoadErr(e instanceof ApiError ? { status: e.status, message: e.message } : { status: 0, message: "Could not load the alert settings." });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  /** Re-read the delivery log / stats / readiness WITHOUT touching the form (keeps unsaved edits). */
  const refreshLog = useCallback(async (quiet = false) => {
    if (refreshBusy.current) return;
    refreshBusy.current = true;
    if (!quiet) setRefreshing(true);
    try {
      const r = await api.adminCrmNotifySettings();
      setRes((prev) => (prev ? { ...prev, env: r.env ?? prev.env, recent: r.recent ?? [], stats: r.stats ?? prev.stats } : prev));
      setLogErr(null);
    } catch (e) {
      if (!quiet) setLogErr(errMsg(e, "Could not refresh the alert log."));
    } finally {
      refreshBusy.current = false;
      if (!quiet) setRefreshing(false);
    }
  }, []);

  const recent: LogRow[] = res?.recent ?? [];
  const stats = res?.stats ?? { pending: 0, last24h: {} };
  // While alerts are off the sweeper doesn't run, so queued rows can't change — nothing to follow.
  const hasInFlight = Boolean(saved?.enabled) && (stats.pending > 0 || recent.some((r) => r.status === "pending" || r.status === "sending"));

  // While something is queued, quietly follow it (pending → sent) without a manual refresh.
  useEffect(() => {
    if (!hasInFlight) return;
    const t = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") void refreshLog(true);
    }, LIVE_REFRESH_MS);
    return () => clearInterval(t);
  }, [hasInFlight, refreshLog]);

  const computed = useMemo(() => (draft ? readDraft(draft) : null), [draft]);
  const changed = useMemo(
    () => (computed && saved ? KEYS.filter((k) => !sameValue(computed.values[k], saved[k])) : []),
    [computed, saved]
  );
  const errors = computed?.errors ?? {};
  const hasErrors = Object.keys(errors).length > 0;
  const dirty = changed.length > 0;
  const channelDirty = changed.some((k) => CHANNEL_KEYS.includes(k));

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
    setSaveNote(null);
  };

  const addChat = (raw: string) => {
    const id = raw.trim();
    if (!id) return;
    if (!TG_CHAT_RE.test(id)) {
      setChatErr("Use a numeric chat ID (e.g. 987654321 or -100…) or an @channel name.");
      return;
    }
    if (!draft) return;
    if (draft.telegramChatIds.includes(id)) {
      setChatErr("That chat is already added.");
      return;
    }
    if (draft.telegramChatIds.length >= MAX_CHATS) {
      setChatErr(`At most ${MAX_CHATS} chats.`);
      return;
    }
    set("telegramChatIds", [...draft.telegramChatIds, id]);
    setChatInput("");
    setChatErr(null);
  };
  const removeChat = (id: string) => {
    if (!draft) return;
    set("telegramChatIds", draft.telegramChatIds.filter((c) => c !== id));
  };

  const save = async () => {
    if (!computed || !saved || !dirty || hasErrors || saving) return;
    const patch = Object.fromEntries(changed.map((k) => [k, computed.values[k]])) as Partial<CrmNotifySettings>;
    setSaving(true);
    setSaveErr(null);
    setSaveNote(null);
    try {
      const r = await api.adminCrmSaveNotifySettings(patch);
      const next = r.data;
      // The server re-validates everything; tell the user if it dropped anything we sent.
      const dropped = [
        ...(patch.emailRecipients ?? []).filter((e) => !(next.emailRecipients ?? []).includes(e)),
        ...(patch.telegramChatIds ?? []).filter((c) => !(next.telegramChatIds ?? []).includes(c)),
      ];
      setSaved(next);
      setDraft(toDraft(next));
      setRes((prev) => (prev ? { ...prev, data: next } : prev));
      setSaveNote(dropped.length ? { tone: "warn", text: `Saved — the server ignored: ${dropped.join(", ")}` } : { tone: "ok", text: "Saved ✓" });
    } catch (e) {
      setSaveErr(errMsg(e, "Could not save the alert settings."));
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    if (!saved) return;
    setDraft(toDraft(saved));
    setSaveErr(null);
    setSaveNote(null);
    setChatErr(null);
  };

  const runTest = async () => {
    setTesting(true);
    setTestErr(null);
    setTestRes(null);
    try {
      setTestRes(await api.adminCrmTestNotify());
      void refreshLog(true); // the test is logged — show it in Recent alerts
    } catch (e) {
      setTestErr(errMsg(e, "Could not send the test alert."));
    } finally {
      setTesting(false);
    }
  };

  const detect = async () => {
    setDetecting(true);
    setDetectErr(null);
    try {
      const r = await api.adminCrmTelegramChats();
      setDetected(Array.isArray(r?.data) ? r.data : []);
      setDetectErr(r?.error || null);
    } catch (e) {
      setDetected(null);
      setDetectErr(errMsg(e, "Could not check Telegram."));
    } finally {
      setDetecting(false);
    }
  };

  // ---- non-ready states ----
  if (loading && !res) {
    return (
      <Shell>
        <p className="crm-muted sm">Loading owner alert settings…</p>
      </Shell>
    );
  }
  if (loadErr || !res || !saved || !draft || !computed) {
    const forbidden = loadErr?.status === 403;
    return (
      <Shell>
        {forbidden ? (
          <div className="crm-note" style={{ marginBottom: 0 }}><span>🔒</span><span>Super admin only.</span></div>
        ) : (
          <div className="crm-err crm-nt-errrow">
            <span>{loadErr?.message || "Could not load the alert settings."}</span>
            <button type="button" className="crm-btn sm" onClick={() => void load()} disabled={loading}>{loading ? "Retrying…" : "Retry"}</button>
          </div>
        )}
      </Shell>
    );
  }

  const env = res.env ?? NO_ENV;
  const v = computed.values;
  const emailReady = emailReadiness(v, env);
  const tgReady = telegramReadiness(v, env);
  const titleOf = new Map((detected ?? []).map((c) => [c.id, c.title]));
  const testBlocked = !saved.emailEnabled && !saved.telegramEnabled;
  const testHint = channelDirty
    ? "Save first — the test uses the saved channel settings."
    : testBlocked
      ? "Turn on Email or Telegram (and save) to send a test."
      : null;
  const last24 = [...STATUS_ORDER, ...Object.keys(stats.last24h ?? {}).filter((k) => !STATUS_ORDER.includes(k))]
    .filter((k) => (stats.last24h?.[k] ?? 0) > 0)
    .map((k) => `${stats.last24h[k]} ${(STATUS[k]?.label ?? k).toLowerCase()}`)
    .join(" · ");

  return (
    <Shell on={saved.enabled}>
      <div className="crm-nt-ready">
        <ReadyRow icon="✉" name="Email" tone={emailReady.tone} text={emailReady.text} />
        <ReadyRow icon="✈" name="Telegram" tone={tgReady.tone} text={tgReady.text} />
      </div>

      <fieldset className="crm-nt-fieldset" disabled={saving}>
        <div className="crm-nt-block" style={{ marginTop: 14 }}>
          <Switch checked={draft.enabled} onChange={(x) => set("enabled", x)} label="Alerts on" />
          <div className="crm-nt-indent crm-nt-hint">
            {draft.enabled
              ? saved.enabled
                ? saved.enabledAt
                  ? `Active since ${fmtMy(saved.enabledAt, true)} — nothing from before then is ever pushed.`
                  : "Active."
                : "Alerts start when you save. Nothing from before then is pushed."
              : "Off — nothing is queued or sent, and events that happen while off are not replayed later."}
          </div>
        </div>

        <div className="crm-sec-title">Channels</div>
        <div className="crm-nt-block">
          <Switch
            checked={draft.emailEnabled}
            onChange={(x) => set("emailEnabled", x)}
            label="Email"
            hint={env.mailFrom ? `Sent from ${env.mailFrom}` : undefined}
          />
          <label className="crm-field crm-nt-indent" style={{ marginBottom: 0 }}>
            <span>Recipients (one per line, or comma-separated)</span>
            <textarea
              rows={3}
              value={draft.emailRecipients}
              onChange={(e) => set("emailRecipients", e.target.value)}
              placeholder={`Leave empty = super admins: ${env.superAdmins?.length ? env.superAdmins.join(", ") : "none configured"}`}
              aria-invalid={errors.emailRecipients ? true : undefined}
              spellCheck={false}
              autoCapitalize="none"
            />
            {errors.emailRecipients && <div className="crm-nt-fielderr">{errors.emailRecipients}</div>}
          </label>
        </div>

        <div className="crm-nt-block" style={{ marginTop: 16 }}>
          <Switch checked={draft.telegramEnabled} onChange={(x) => set("telegramEnabled", x)} label="Telegram" hint="Plain-text message from your bot to each chat below." />
          <div className="crm-nt-indent crm-nt-block" style={{ gap: 8 }}>
            <div className="crm-nt-chips" aria-label="Telegram chats">
              {draft.telegramChatIds.length === 0 ? (
                <span className="crm-muted sm">No chat added yet.</span>
              ) : (
                draft.telegramChatIds.map((id) => (
                  <span key={id} className="crm-nt-chip">
                    <span className="crm-nt-chip-label">
                      {titleOf.get(id) ? <><b>{titleOf.get(id)}</b> <span className="crm-muted">{id}</span></> : id}
                    </span>
                    <button type="button" aria-label={`Remove chat ${id}`} title="Remove" onClick={() => removeChat(id)}>✕</button>
                  </span>
                ))
              )}
            </div>
            <div className="crm-nt-row">
              <input
                className="crm-search"
                value={chatInput}
                onChange={(e) => { setChatInput(e.target.value); setChatErr(null); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addChat(chatInput); } }}
                placeholder="Chat ID, e.g. 987654321 or @channel"
                aria-label="Telegram chat ID to add"
                autoCapitalize="none"
                spellCheck={false}
              />
              <button type="button" className="crm-btn sm" onClick={() => addChat(chatInput)} disabled={!chatInput.trim()}>Add</button>
              <button
                type="button"
                className="crm-btn sm"
                onClick={() => void detect()}
                disabled={detecting || !env.telegramToken}
                title={env.telegramToken ? "List chats your bot has seen" : "The bot token is missing on the server"}
              >
                {detecting ? "Detecting…" : "Detect chats"}
              </button>
            </div>
            {chatErr && <div className="crm-nt-fielderr">{chatErr}</div>}
            <div className="crm-nt-hint">Open Telegram, message your bot (or add it to your management group), then click Detect.</div>
            {detectErr && <div className="crm-err" style={{ marginTop: 0 }}>{detectErr}</div>}
            {detected && !detectErr && detected.length === 0 && (
              <div className="crm-muted sm">No chats found yet — send your bot a message first, then click Detect again.</div>
            )}
            {detected && detected.length > 0 && (
              <div className="crm-devices">
                {detected.map((c) => {
                  const added = draft.telegramChatIds.includes(c.id);
                  return (
                    <div key={c.id} className="crm-device crm-nt-detected">
                      <span className="crm-nt-detected-main">
                        <b>{c.title}</b>
                        <span className="crm-muted sm">{chatTypeLabel(c.type)} · {c.id}</span>
                      </span>
                      {added ? (
                        <span className="crm-badge crm-badge-green">Added</span>
                      ) : (
                        <button type="button" className="crm-btn sm primary" onClick={() => addChat(c.id)} disabled={draft.telegramChatIds.length >= MAX_CHATS}>Add</button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="crm-sec-title">What gets pushed</div>
        <div className="crm-nt-block">
          <div className="crm-nt-card">
            <Switch checked={draft.riskEnabled} onChange={(x) => set("riskEnabled", x)} label="Risk alerts" hint="Disloyalty / risk alerts raised in the Risk Monitor." />
            <div className="crm-nt-indent crm-nt-block" style={{ gap: 10, marginTop: 10 }}>
              <label className="crm-nt-inline">
                <span>Minimum severity</span>
                <select className="crm-select" value={draft.riskMinSeverity} onChange={(e) => set("riskMinSeverity", e.target.value as Severity)}>
                  {SEVERITIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </label>
              <Switch
                checked={draft.waitForAi}
                onChange={(x) => set("waitForAi", x)}
                label="Wait up to 15–30 min for the AI check on keyword alerts"
                hint="The push goes out as soon as the AI's verdict is in and then includes it — at the latest after the reviewer's max wait + 2 min (15 min minimum, 30 max). Only while the Claude AI reviewer is running."
              />
              <Switch
                checked={draft.skipAiFalsePositive}
                onChange={(x) => set("skipAiFalsePositive", x)}
                label="Don't push alerts the AI marks as likely false positive"
              />
            </div>
          </div>

          <AmountRow
            label="Big lead"
            hint="A new or edited lead whose estimated value reaches this amount."
            on={draft.bigLeadEnabled}
            onToggle={(x) => set("bigLeadEnabled", x)}
            amount={draft.bigLeadMin}
            onAmount={(x) => set("bigLeadMin", x)}
            error={errors.bigLeadMin}
          />
          <AmountRow
            label="Big win"
            hint="A lead marked Won for at least this amount."
            on={draft.bigWinEnabled}
            onToggle={(x) => set("bigWinEnabled", x)}
            amount={draft.bigWinMin}
            onAmount={(x) => set("bigWinMin", x)}
            error={errors.bigWinMin}
          />
          <AmountRow
            label="Big order"
            hint="A storefront order linked to a lead, worth at least this amount."
            on={draft.bigOrderEnabled}
            onToggle={(x) => set("bigOrderEnabled", x)}
            amount={draft.bigOrderMin}
            onAmount={(x) => set("bigOrderMin", x)}
            error={errors.bigOrderMin}
          />

          <div className="crm-nt-card crm-nt-caprow">
            <label className="crm-nt-inline">
              <span>Max pushes per hour</span>
              <input
                className="crm-nt-num"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_CAP}
                step={1}
                value={draft.hourlyCap}
                onChange={(e) => set("hourlyCap", e.target.value)}
                aria-invalid={errors.hourlyCap ? true : undefined}
              />
            </label>
            <span className="crm-nt-hint">A safety limit — anything over it is logged as “capped”. Critical risk alerts always go through.</span>
            {errors.hourlyCap && <div className="crm-nt-fielderr" style={{ flexBasis: "100%" }}>{errors.hourlyCap}</div>}
          </div>
        </div>
      </fieldset>

      <div className="crm-actions">
        <span className="crm-nt-state" aria-live="polite">
          {dirty ? (
            <span className="crm-badge crm-badge-amber">● Unsaved changes</span>
          ) : saveNote ? (
            <span className={saveNote.tone === "ok" ? "crm-nt-ok" : "crm-nt-warn"}>{saveNote.text}</span>
          ) : null}
          {dirty && hasErrors && <span className="crm-nt-fielderr">Fix the highlighted fields to save.</span>}
        </span>
        <div className="crm-nt-btns">
          {dirty && <button type="button" className="crm-btn ghost" onClick={discard} disabled={saving}>Discard</button>}
          <button type="button" className="crm-btn" onClick={() => void runTest()} disabled={testing || saving || channelDirty || testBlocked} title={testHint ?? "Send a test alert to every switched-on channel now"}>
            {testing ? "Sending…" : "Send test"}
          </button>
          <button type="button" className="crm-btn primary" onClick={() => void save()} disabled={!dirty || saving || hasErrors}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
      {testHint && !testing && <div className="crm-nt-hint" style={{ textAlign: "right", marginTop: 6 }}>{testHint}</div>}
      {saveErr && <div className="crm-err">{saveErr}</div>}
      {testErr && <div className="crm-err">{testErr}</div>}
      {testRes && <TestResultView r={testRes} />}

      <div className="crm-nt-sechead">
        <span className="crm-nt-sectitle">Recent alerts</span>
        <span className="crm-nt-stats">
          {stats.pending > 0 &&
            (saved.enabled ? (
              <span className="crm-badge crm-badge-amber">{stats.pending} in queue</span>
            ) : (
              <span className="crm-badge crm-badge-muted" title="Alerts are off — queued alerts are skipped, not sent, when you turn them back on.">
                {stats.pending} on hold · alerts off
              </span>
            ))}
          <span className="crm-muted sm">Last 24 h: {last24 || "none"}</span>
          <button type="button" className="crm-btn ghost sm" onClick={() => void refreshLog()} disabled={refreshing}>{refreshing ? "Refreshing…" : "↻ Refresh"}</button>
        </span>
      </div>
      {logErr && <div className="crm-err" style={{ marginTop: 0, marginBottom: 8 }}>{logErr}</div>}
      {recent.length === 0 ? (
        <div className="crm-draw-empty" style={{ padding: "22px 10px" }}>No alerts yet.</div>
      ) : (
        <RecentTable rows={recent} alertsOn={saved.enabled} />
      )}
    </Shell>
  );
}

// ---- sub-components ---------------------------------------------------------------------------

function Shell({ children, on }: { children: ReactNode; on?: boolean }) {
  return (
    <section className="crm-ov-card crm-nt" aria-labelledby="crm-nt-title">
      <div className="crm-ov-card-h" style={{ marginBottom: 4 }}>
        <span id="crm-nt-title">🔔 Owner Alerts</span>
        {on !== undefined && <span className={`crm-badge ${on ? "crm-badge-green" : "crm-badge-muted"}`}>{on ? "On" : "Off"}</span>}
      </div>
      <p className="crm-nt-sub">Instant push to the owner for serious risks and big deals. Email and/or Telegram — never WhatsApp.</p>
      {children}
      <style>{NT_CSS}</style>
    </section>
  );
}

function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`crm-nt-switch${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="crm-nt-track" aria-hidden="true"><span className="crm-nt-thumb" /></span>
      <span className="crm-nt-switch-text">
        <span className="crm-nt-switch-label">{label}</span>
        {hint ? <span className="crm-nt-hint">{hint}</span> : null}
      </span>
    </label>
  );
}

function ReadyRow({ icon, name, tone, text }: { icon: string; name: string; tone: Tone; text: string }) {
  const cls = tone === "green" ? "crm-badge-green" : tone === "amber" ? "crm-badge-amber" : "crm-badge-muted";
  return (
    <div className="crm-nt-ready-row">
      <span className="crm-nt-ready-name"><span aria-hidden="true">{icon}</span> {name}</span>
      <span className={`crm-badge ${cls}`}>{tone === "green" ? "● " : tone === "amber" ? "⚠ " : ""}{text}</span>
    </div>
  );
}

function AmountRow(props: { label: string; hint: string; on: boolean; onToggle: (v: boolean) => void; amount: string; onAmount: (v: string) => void; error?: string }) {
  return (
    <div className="crm-nt-card crm-nt-amount">
      <Switch checked={props.on} onChange={props.onToggle} label={props.label} hint={props.hint} />
      <label className="crm-nt-rm">
        <span>≥ RM</span>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          max={MAX_RM}
          step={100}
          value={props.amount}
          onChange={(e) => props.onAmount(e.target.value)}
          aria-label={`${props.label} — minimum amount in RM`}
          aria-invalid={props.error ? true : undefined}
        />
      </label>
      {props.error && <div className="crm-nt-fielderr" style={{ flexBasis: "100%" }}>{props.error}</div>}
    </div>
  );
}

function TestResultView({ r }: { r: CrmNotifyTestResult }) {
  type Line = { key: string; name: string; res: CrmNotifyChannelResult; targets: string[] };
  const lines = [
    r.email ? { key: "email", name: "Email", res: r.email, targets: r.email.to ?? [] } : null,
    r.telegram ? { key: "telegram", name: "Telegram", res: r.telegram, targets: r.telegram.chats ?? [] } : null,
  ].filter((x): x is Line => x !== null);
  if (!lines.length) return <div className="crm-nt-testres crm-muted">Nothing was sent — no channel is switched on.</div>;
  return (
    <div className="crm-nt-testres" role="status">
      {lines.map((l) => {
        const partial = l.res.ok && Boolean(l.res.error);
        const who = l.targets.length ? ` to ${l.targets.join(", ")}` : "";
        return (
          <div key={l.key} className={`crm-nt-testline ${l.res.ok ? (partial ? "is-warn" : "is-ok") : "is-bad"}`}>
            {l.res.ok
              ? `${partial ? "⚠" : "✓"} ${l.name} sent${who}${partial ? ` — some chats failed: ${l.res.error}` : ""}`
              : `✗ ${l.name}: ${l.res.error || "failed"}`}
          </div>
        );
      })}
    </div>
  );
}

function RecentTable({ rows, alertsOn }: { rows: LogRow[]; alertsOn: boolean }) {
  const now = Date.now();
  return (
    <div className="crm-table-wrap">
      <table className="crm-table crm-nt-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Kind</th>
            <th>Title</th>
            <th>Status</th>
            <th>Channels</th>
            <th aria-label="Open" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const kind = KIND[r.kind] ?? { label: r.kind || "—", cls: "crm-badge-muted" };
            const status = STATUS[r.status] ?? { label: r.status || "—", cls: "crm-badge-muted" };
            const note = statusNote(r, now, alertsOn);
            const ch = channelSummary(r.channels);
            return (
              <tr key={r.id}>
                <td className="crm-nt-nowrap" title={r.sentAt ? `Sent ${fmtMy(r.sentAt, true)}` : undefined}>{fmtMy(r.createdAt)}</td>
                <td><span className={`crm-badge ${kind.cls}`}>{kind.label}</span></td>
                <td className="crm-nt-titlecell">{r.title || "—"}</td>
                <td>
                  <span className={`crm-badge ${status.cls}`} title={r.lastError ?? undefined}>{status.label}</span>
                  {note && <div className="crm-nt-reason" title={r.lastError ?? undefined}>{note}</div>}
                </td>
                <td className="crm-nt-nowrap" title={ch.tip || undefined}>{ch.text}</td>
                <td className="crm-nt-nowrap"><OpenLink url={r.url} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Small line under the status badge: why it was skipped / failed, or when it will go out. */
function statusNote(r: LogRow, now: number, alertsOn: boolean): string | null {
  if (r.status === "pending") {
    // The sweeper is paused while alerts are off, and turning them back on skips everything queued before.
    if (!alertsOn) return "Alerts are off — won't be sent";
    const hold = r.notBefore ? Date.parse(r.notBefore) : Number.NaN;
    if (Number.isFinite(hold) && hold > now) return `Waiting for the AI check · until ${fmtClock(r.notBefore)}`;
    if (r.attempts > 0) {
      const at = r.nextRetryAt ? Date.parse(r.nextRetryAt) : Number.NaN;
      return `Retry ${r.attempts + 1}/3${Number.isFinite(at) && at > now ? ` at ${fmtClock(r.nextRetryAt)}` : " soon"}`;
    }
    return "Goes out within ~30 s";
  }
  if (r.status === "sending") return "Sending now…";
  return r.lastError ? clipText(r.lastError, 90) : null;
}

/** "✉ ✓ · ✈ ✗" (⚠ = delivered to some Telegram chats only) + a tooltip with recipients / errors. */
function channelSummary(ch: LogRow["channels"]): { text: string; tip: string } {
  if (!ch || (!ch.email && !ch.telegram)) return { text: "—", tip: "" };
  const bits: string[] = [];
  const tips: string[] = [];
  const add = (icon: string, name: string, r: CrmNotifyChannelResult | undefined, targets: string[] | undefined) => {
    if (!r) return;
    bits.push(`${icon} ${r.ok ? (r.error ? "⚠" : "✓") : "✗"}`);
    const who = targets && targets.length ? ` → ${targets.join(", ")}` : "";
    tips.push(`${name}: ${r.ok ? "sent" : "failed"}${who}${r.error ? ` (${r.error})` : ""}`);
  };
  add("✉", "Email", ch.email, ch.email?.to);
  add("✈", "Telegram", ch.telegram, ch.telegram?.chats);
  return { text: bits.join(" · "), tip: tips.join("\n") };
}

/**
 * Deep link from the alert payload. Links into our own admin are followed in-app by path, whatever
 * origin the server stamped (FRONTEND_URL may list several hosts); anything else opens in a new tab.
 */
function OpenLink({ url }: { url: string | null }) {
  const router = useRouter();
  if (!url || !/^https?:\/\//i.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.pathname.startsWith("/admin/")) {
    const path = `${u.pathname}${u.search}${u.hash}`;
    const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // let new-tab clicks through
      e.preventDefault();
      router.push(path);
    };
    return <a className="crm-nt-open" href={path} onClick={onClick}>Open</a>;
  }
  return <a className="crm-nt-open" href={u.toString()} target="_blank" rel="noopener noreferrer">Open ↗</a>;
}

const NT_CSS = `
.crm-nt-sub{color:var(--muted);font-size:12.5px;line-height:1.5;margin:0 0 12px;}
.crm-nt-ready{display:grid;gap:6px;}
.crm-nt-ready-row{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:8px 11px;font-size:12.5px;}
.crm-nt-ready-name{font-weight:700;min-width:86px;}
.crm-nt-ready-row .crm-badge{white-space:normal;line-height:1.45;max-width:100%;}
.crm-nt-fieldset{border:0;margin:0;padding:0;min-width:0;}
.crm-nt-block{display:flex;flex-direction:column;gap:10px;min-width:0;}
.crm-nt-indent{margin-left:46px;}
.crm-nt-card{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:11px 12px;}
.crm-nt-switch{display:flex;align-items:flex-start;gap:10px;cursor:pointer;position:relative;font-size:13px;min-width:0;}
.crm-nt-switch input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none;}
.crm-nt-track{flex-shrink:0;width:36px;height:20px;border-radius:999px;background:var(--panel);border:1px solid var(--line-soft);position:relative;transition:background .15s,border-color .15s;margin-top:1px;}
.crm-nt-thumb{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#94a3b8;transition:transform .15s,background .15s;}
.crm-nt-switch input:checked+.crm-nt-track{background:rgba(56,189,248,.28);border-color:var(--cyan);}
.crm-nt-switch input:checked+.crm-nt-track .crm-nt-thumb{transform:translateX(16px);background:var(--cyan);}
.crm-nt-switch input:focus-visible+.crm-nt-track{outline:2px solid var(--cyan);outline-offset:2px;}
.crm-nt-switch.is-disabled,.crm-nt-fieldset:disabled .crm-nt-switch{opacity:.6;cursor:default;}
.crm-nt-switch-text{display:flex;flex-direction:column;gap:2px;min-width:0;}
.crm-nt-switch-label{font-weight:600;line-height:1.35;}
.crm-nt-hint{color:var(--muted);font-size:12px;line-height:1.45;}
.crm-nt-fielderr{color:#fda4af;font-size:12px;line-height:1.4;}
.crm-field textarea[aria-invalid="true"],.crm-nt-num[aria-invalid="true"],.crm-nt-rm input[aria-invalid="true"]{border-color:rgba(244,63,94,.6);}
.crm-nt-chips{display:flex;flex-wrap:wrap;gap:6px;}
.crm-nt-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:999px;padding:3px 4px 3px 11px;font-size:12px;}
.crm-nt-chip-label{overflow-wrap:anywhere;min-width:0;}
.crm-nt-chip button{flex-shrink:0;background:transparent;border:none;color:var(--muted);cursor:pointer;font-size:11px;width:22px;height:22px;border-radius:50%;line-height:1;}
.crm-nt-chip button:hover{background:rgba(244,63,94,.16);color:#fda4af;}
.crm-nt-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}
.crm-nt-row .crm-search{flex:1 1 200px;width:auto;min-width:0;}
.crm-nt-detected{flex-wrap:wrap;}
.crm-nt-detected-main{display:flex;flex-direction:column;gap:1px;min-width:0;overflow-wrap:anywhere;}
.crm-nt-inline{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12.5px;color:var(--muted);font-weight:600;}
.crm-nt-amount{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 14px;}
.crm-nt-amount .crm-nt-switch{flex:1 1 240px;}
.crm-nt-rm{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);font-weight:600;min-width:0;max-width:100%;}
.crm-nt-rm input,.crm-nt-num{background:var(--panel);border:1px solid var(--line-soft);border-radius:9px;padding:7px 9px;color:var(--text);font-size:13px;width:130px;font-family:inherit;}
.crm-nt-rm input{width:100%;max-width:130px;min-width:0;}
.crm-nt-caprow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;}
.crm-nt-caprow .crm-nt-num{width:90px;}
.crm-nt-state{display:flex;flex-direction:column;gap:4px;min-width:0;}
.crm-nt-btns{display:flex;gap:8px;flex-wrap:wrap;margin-left:auto;}
.crm-nt-ok{color:#6ee7b7;font-size:12.5px;font-weight:600;}
.crm-nt-warn{color:#fcd34d;font-size:12.5px;font-weight:600;overflow-wrap:anywhere;}
.crm-nt-testres{display:flex;flex-direction:column;gap:5px;margin-top:10px;background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px 12px;font-size:12.5px;line-height:1.45;overflow-wrap:anywhere;}
.crm-nt-testline.is-ok{color:#6ee7b7;}
.crm-nt-testline.is-warn{color:#fcd34d;}
.crm-nt-testline.is-bad{color:#fda4af;}
.crm-nt-errrow{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:0;}
.crm-nt-sechead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:20px 0 8px;border-bottom:1px solid var(--line-soft);padding-bottom:6px;}
.crm-nt-sectitle{font-size:11px;font-weight:800;color:var(--cyan);text-transform:uppercase;letter-spacing:.5px;}
.crm-nt-stats{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.crm-nt-table td{vertical-align:top;}
.crm-nt-nowrap{white-space:nowrap;}
.crm-nt-titlecell{min-width:180px;max-width:420px;overflow-wrap:anywhere;}
.crm-nt-reason{font-size:11px;color:var(--muted);margin-top:4px;max-width:240px;line-height:1.35;overflow-wrap:anywhere;}
.crm-nt-open{color:var(--cyan);font-weight:600;font-size:12.5px;text-decoration:none;}
.crm-nt-open:hover{text-decoration:underline;}
@media(max-width:560px){
  .crm-nt-indent{margin-left:0;}
  .crm-nt-btns{margin-left:0;width:100%;}
  .crm-nt-btns .crm-btn{flex:1 1 auto;}
}
`;
