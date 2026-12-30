"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api, ApiError, type CrmAiSummary, type CrmAiSummaryResponse } from "@/lib/api";
import { Icon } from "./AdminCrmIcons";

/**
 * #5 One-click AI conversation summary card (mounted in the Inbox context panel).
 *   props: conversationId, canGenerate (crm-inbox edit level — generating costs money)
 *   data:  api.adminCrmAiSummary (stored summary; never calls Claude)
 *          api.adminCrmGenerateAiSummary (calls Claude, 10–40 s)
 *
 * The Inbox re-renders / remounts its context panel on its 6 s poll, so everything lives in a
 * module-level store keyed by conversation id: the card never flickers or refetches per poll,
 * a summary that is still generating keeps its "reading…" state across remounts, and a late
 * response simply lands in its own conversation's entry (never in the one now on screen).
 */

// ---------------------------------------------------------------------------------------------
// Shared helpers (also used by the Risk Monitor and the AI settings section)
// ---------------------------------------------------------------------------------------------

const MODEL_SHORT: Record<string, string> = {
  "claude-opus-5-6": "Opus 5.6",
  "claude-sonnet-5-6": "Sonnet 5.6",
  "claude-haiku-5-5": "Haiku 5.5",
};

/** "claude-opus-5-6" → "Opus 5.6" (unknown ids are shown as-is). */
export function aiModelShort(id: string | null | undefined): string {
  if (!id) return "—";
  return MODEL_SHORT[id] ?? id.replace(/^claude-/, "");
}

/** "27 Dec, 18:15" in Malaysia time. */
export function myDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * A human message for a failed AI request. The server sends readable messages for every AI error
 * (AI off, no key, budget reached, view-only, already running…); fall back when it didn't.
 */
export function aiErrorText(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.message && e.message !== e.code) return e.message;
    if (e.status === 403) return "You don't have access to this.";
  }
  return fallback;
}

// ---------------------------------------------------------------------------------------------
// Module-level store
// ---------------------------------------------------------------------------------------------

type Entry = {
  res: CrmAiSummaryResponse | null;
  fetchedAt: number;
  loading: boolean;
  loadError: string | null;
  generating: boolean;
  genError: string | null;
};
const EMPTY: Entry = { res: null, fetchedAt: 0, loading: false, loadError: null, generating: false, genError: null };
/** Re-check the stored summary's "N new messages" at most this often while a card is open. */
const REVALIDATE_MS = 60_000;

const store = new Map<number, Entry>();
const listeners = new Set<() => void>();
let collapsed = false;

const get = (id: number): Entry => store.get(id) ?? EMPTY;
function update(id: number, patch: Partial<Entry>) {
  store.set(id, { ...get(id), ...patch });
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
function setCollapsed(v: boolean) {
  collapsed = v;
  listeners.forEach((l) => l());
}

async function fetchSummary(id: number, force: boolean) {
  const e = get(id);
  if (e.loading || e.generating) return;
  if (!force && e.res) return;
  update(id, { loading: true, loadError: e.res ? e.loadError : null });
  try {
    const res = await api.adminCrmAiSummary(id);
    update(id, { res, fetchedAt: Date.now(), loading: false, loadError: null });
  } catch (err) {
    // A failed background re-check keeps the summary already on screen.
    update(id, { loading: false, fetchedAt: Date.now(), loadError: get(id).res ? null : aiErrorText(err, "Could not load the AI summary.") });
  }
}

async function generateSummary(id: number, force: boolean) {
  if (get(id).generating) return;
  update(id, { generating: true, genError: null });
  try {
    const res = await api.adminCrmGenerateAiSummary(id, force);
    update(id, { res, fetchedAt: Date.now(), generating: false, genError: null, loadError: null });
  } catch (err) {
    const inProgress = err instanceof ApiError && err.code === "IN_PROGRESS";
    update(id, {
      generating: false,
      genError: inProgress
        ? "A summary of this conversation is already being generated — it will appear here shortly."
        : aiErrorText(err, "Could not generate the summary — please try again."),
    });
    // Someone else is generating: pick up their result once it is likely done.
    if (inProgress) setTimeout(() => void fetchSummary(id, true), 20_000);
  }
}

// ---------------------------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------------------------

const SECTIONS: { key: keyof CrmAiSummary; label: string; risk?: boolean }[] = [
  { key: "customer", label: "Customer" },
  { key: "needs", label: "Needs" },
  { key: "quotesAndPrices", label: "Quotes & prices" },
  { key: "status", label: "Status" },
  { key: "objections", label: "Objections" },
  { key: "nextSteps", label: "Next steps" },
  { key: "riskNotes", label: "Risk notes", risk: true },
];

/**
 * canForce (super admins) may regenerate a summary that is already up to date; for everyone else
 * the server returns the stored one without a paid call, so the button says why it is unavailable.
 */
export function AiSummaryCard({ conversationId, canGenerate, canForce = false }: { conversationId: number; canGenerate: boolean; canForce?: boolean }) {
  const entry = useSyncExternalStore(subscribe, () => get(conversationId), () => EMPTY);
  const isCollapsed = useSyncExternalStore(subscribe, () => collapsed, () => false);

  // First view of a conversation fetches its stored summary; later views re-check it in the
  // background (cheap GET — never calls Claude) so the "N new messages" badge stays honest.
  useEffect(() => {
    const e = get(conversationId);
    if (!e.res || Date.now() - e.fetchedAt > REVALIDATE_MS) void fetchSummary(conversationId, true);
    const t = setInterval(() => {
      if (Date.now() - get(conversationId).fetchedAt > REVALIDATE_MS) void fetchSummary(conversationId, true);
    }, REVALIDATE_MS);
    return () => clearInterval(t);
  }, [conversationId]);

  const res = entry.res;
  const summary = res?.data ?? null;

  // Why the generate button is unavailable (null = available). Shown as text, not just a tooltip.
  let blocked: string | null = null;
  if (!canGenerate) blocked = "View-only access — ask a manager with Inbox edit rights to summarise.";
  else if (res && !res.enabled) blocked = "Claude AI is turned off — a super admin can turn it on in CRM → ⚙ Settings.";
  else if (res && !res.configured) blocked = "No Anthropic API key on the server yet — add ANTHROPIC_API_KEY to the server .env (ask your developer).";
  else if (res && !summary && res.newMessages === 0) blocked = res.reason || "No messages yet.";
  else if (summary && res && !res.stale && !canForce) blocked = "Up to date — no new messages since this summary.";
  else if (!res) blocked = entry.loadError ? "The summary status could not be loaded." : "Loading…";

  const emptyText = res?.newMessages
    ? "No summary yet — Claude can brief you on this conversation in one click."
    : res?.reason || "No messages yet.";
  // Don't repeat the same sentence under the button (e.g. "No messages yet").
  const showWhy = Boolean(blocked && res && (summary || blocked !== emptyText));

  const runGenerate = () => {
    if (blocked || entry.generating) return;
    // Only an up-to-date summary needs forcing (super admins); a stale one regenerates anyway.
    void generateSummary(conversationId, Boolean(summary && res && !res.stale && canForce));
  };

  return (
    <section className="crm-aisum" aria-label="AI summary">
      <button
        type="button"
        className="crm-aisum-h"
        aria-expanded={!isCollapsed}
        onClick={() => setCollapsed(!isCollapsed)}
      >
        <span className="crm-aisum-t"><Icon name="sparkle" size={20} />AI Summary</span>
        <span className="crm-aisum-h-r">
          {summary && res?.stale && <span className="crm-badge crm-badge-amber">{res.newMessages} new</span>}
          <Icon name="chevron" size={17} className={isCollapsed ? "crm-aisum-caret" : "crm-aisum-caret is-open"} />
        </span>
      </button>

      {!isCollapsed && (
        <div className="crm-aisum-b">
          {entry.loading && !res ? (
            <span className="crm-muted sm">Loading…</span>
          ) : entry.loadError && !res ? (
            <div className="crm-aisum-err">
              <span>{entry.loadError}</span>
              <button type="button" className="crm-btn ghost sm" onClick={() => void fetchSummary(conversationId, true)}>Retry</button>
            </div>
          ) : (
            <>
              {summary ? (
                <>
                  {summary.headline && <div className="crm-aisum-headline">{summary.headline}</div>}
                  <div className="crm-aisum-meta">
                    <span>generated {myDateTime(res?.generatedAt)} · {aiModelShort(res?.model)}</span>
                    {res?.stale && (
                      <span className="crm-badge crm-badge-amber" title="Messages received after this summary was generated">
                        {res.newMessages} new message{res.newMessages === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                  {SECTIONS.map(({ key, label, risk }) => {
                    const v = summary[key];
                    if (Array.isArray(v) ? v.length === 0 : !String(v ?? "").trim()) return null;
                    return (
                      <div key={key} className={`crm-aisum-sec${risk ? " is-risk" : ""}`}>
                        <div className="crm-aisum-l">{label}</div>
                        {Array.isArray(v) ? (
                          <ul>{v.map((item, i) => <li key={i}>{item}</li>)}</ul>
                        ) : (
                          <p>{v}</p>
                        )}
                      </div>
                    );
                  })}
                </>
              ) : (
                <p className="crm-muted sm crm-aisum-empty">{emptyText}</p>
              )}

              {entry.generating ? (
                <div className="crm-aisum-busy" role="status">
                  <span className="crm-aisum-spin" aria-hidden />
                  <span>Claude is reading the conversation… (10–40 s)</span>
                </div>
              ) : (
                <div className="crm-aisum-actions">
                  <button
                    type="button"
                    className="crm-aisum-go"
                    onClick={runGenerate}
                    disabled={Boolean(blocked)}
                    title={blocked ?? (summary ? "Ask Claude to summarise the conversation again" : "Ask Claude to summarise this conversation")}
                  >
                    <Icon name={summary ? "refresh" : "sparkle"} size={17} />{summary ? "Regenerate" : "Summarize conversation"}
                  </button>
                  {showWhy && <span className="crm-muted sm crm-aisum-why">{blocked}</span>}
                </div>
              )}
              {entry.genError && <div className="crm-aisum-err"><span>{entry.genError}</span></div>}
            </>
          )}
        </div>
      )}
      <style>{AISUM_CSS}</style>
    </section>
  );
}

const AISUM_CSS = `
.crm-aisum{background:#121b28;border:1px solid #263242;border-radius:9px;margin:0 0 12px;min-width:0;}
.crm-aisum-h{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;background:none;border:0;color:inherit;font:inherit;font-size:15px;font-weight:700;padding:10px 13px;cursor:pointer;text-align:left;}
.crm-aisum-t{display:inline-flex;align-items:center;gap:11px;}
.crm-aisum-t svg{color:#2fe0d3;}
.crm-aisum-h:focus-visible{outline:2px solid var(--cyan);outline-offset:-2px;}
.crm-aisum-h-r{display:inline-flex;align-items:center;gap:6px;}
.crm-aisum-caret{transition:transform .15s;}
.crm-aisum-caret.is-open{transform:rotate(180deg);}
.crm-aisum-b{margin:0 9px;padding:9px 4px 13px;border-top:1px solid #263242;display:flex;flex-direction:column;gap:9px;font-size:13px;line-height:1.5;overflow-wrap:anywhere;}
.crm-aisum-go{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:34px;padding:5px 12px;border:1px solid #2fa79e;border-radius:7px;background:#0e2f33;color:#4fe9dd;font:inherit;font-size:13.5px;font-weight:600;cursor:pointer;overflow-wrap:normal;}
.crm-aisum-go:hover:not(:disabled){background:#123d41;border-color:#2fe0d3;}
.crm-aisum-go:disabled{opacity:.6;cursor:default;}
.crm-aisum-headline{font-weight:700;font-size:13px;line-height:1.45;}
.crm-aisum-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;color:var(--muted);font-size:11px;}
.crm-aisum-sec{border-top:1px solid #263242;padding-top:6px;}
.crm-aisum-sec.is-risk{border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.06);border-radius:8px;padding:6px 8px;}
.crm-aisum-l{font-size:11.5px;font-weight:800;color:#5eead4;margin-bottom:2px;}
.crm-aisum-sec.is-risk .crm-aisum-l{color:#fcd34d;}
.crm-aisum-sec p{margin:0;}
.crm-aisum-sec ul{margin:0;padding-left:16px;}
.crm-aisum-sec li{margin:1px 0;}
.crm-aisum-empty{margin:0;}
.crm-aisum-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;}
.crm-aisum-why{line-height:1.4;}
.crm-aisum-busy{display:flex;align-items:center;gap:8px;color:#5eead4;font-size:12px;font-weight:600;}
.crm-aisum-spin{width:13px;height:13px;flex:0 0 auto;border-radius:50%;border:2px solid rgba(94,234,212,.3);border-top-color:#5eead4;animation:crm-aisum-rot .8s linear infinite;}
@keyframes crm-aisum-rot{to{transform:rotate(360deg);}}
.crm-aisum-err{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:rgba(244,63,94,.1);border:1px solid rgba(244,63,94,.4);color:#fda4af;border-radius:8px;padding:6px 9px;font-size:12px;}
@media (prefers-reduced-motion: reduce){.crm-aisum-spin{animation:none;}}
`;
