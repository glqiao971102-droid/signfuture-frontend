"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { canOperate } from "@/lib/adminPerms";
import { api, ApiError, type CrmRiskAlert, type CrmRiskList, type CrmRiskDetail } from "@/lib/api";
import { aiErrorText, aiModelShort, myDateTime } from "./AdminCrmAiSummary";

// Link-styled button (globals.css is parked → inline). Used for cross-tab deep-links.
const LINK_BTN: React.CSSProperties = { background: "none", border: "none", padding: 0, margin: 0, font: "inherit", color: "#38bdf8", cursor: "pointer", textDecoration: "underline" };

const SEV_BADGE: Record<string, string> = { critical: "red", high: "amber", medium: "blue", low: "muted" };
const SEV_ORDER = ["critical", "high", "medium", "low"];
const STATUS_BADGE: Record<string, string> = { pending: "amber", reviewing: "cyan", confirmed: "red", dismissed: "muted", action_taken: "violet" };
const LANG_LABEL: Record<string, string> = { en: "EN", zh: "中文", ms: "BM", mixed: "Mixed" };

// #5 — what raised an alert, and the AI reviewer's second opinion on it.
const SOURCE_FILTERS: { key: string; label: string }[] = [
  { key: "", label: "All" },
  { key: "rule", label: "Keyword rules" },
  { key: "ai", label: "🤖 AI" },
  { key: "aggregate", label: "Pattern" },
];
const SOURCE_BADGE: Record<string, { cls: string; label: string; title: string }> = {
  ai: { cls: "violet", label: "🤖 AI", title: "Raised by the AI reviewer (Claude)" },
  rule: { cls: "muted", label: "Rules", title: "Raised by the multilingual keyword rules" },
  aggregate: { cls: "cyan", label: "Pattern", title: "Raised by a pattern detector (e.g. repeated deletions, lead transfers)" },
};
const VERDICT: Record<string, { cls: string; label: string; pct: boolean }> = {
  likely_real: { cls: "red", label: "likely real", pct: true },
  uncertain: { cls: "amber", label: "unsure", pct: false },
  likely_false_positive: { cls: "green", label: "likely false positive", pct: false },
};
const AI_OFF_HINT = "AI reviewer is off — a super admin can turn it on in CRM → ⚙ Settings.";
const AI_NO_KEY_HINT = "AI reviewer has no API key yet — add ANTHROPIC_API_KEY to the server .env (ask your developer).";

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" }) : "");

function SevBadge({ s }: { s: string }) { return <span className={`crm-badge crm-badge-${SEV_BADGE[s] ?? "muted"}`}>{s[0].toUpperCase() + s.slice(1)}</span>; }

function SourceBadge({ s }: { s?: string | null }) {
  const b = SOURCE_BADGE[s || "rule"] ?? SOURCE_BADGE.rule;
  return <span className={`crm-badge crm-badge-${b.cls}`} title={b.title}>{b.label}</span>;
}

/** "AI: likely real 82%" / "AI: unsure" / "AI: likely false positive" — the reason is the tooltip. */
function VerdictChip({ a }: { a: CrmRiskAlert }) {
  if (!a.aiVerdict) return null;
  const v = VERDICT[a.aiVerdict] ?? { cls: "muted", label: a.aiVerdict, pct: false };
  const pct = v.pct && a.aiConfidence != null ? ` ${Math.round(a.aiConfidence * 100)}%` : "";
  return <span className={`crm-badge crm-badge-${v.cls}`} title={a.aiReason ?? undefined}>AI: {v.label}{pct}</span>;
}

type Msg = { ok: boolean; text: string };

export default function RiskPanel() {
  const [list, setList] = useState<CrmRiskList | null>(null);
  const [severity, setSeverity] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [source, setSource] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<CrmRiskDetail | null>(null);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // #5 AI: manual scan + per-alert second opinions (keyed by alert id so switching alerts mid-review is safe).
  const [aiScanning, setAiScanning] = useState(false);
  const [aiScanMsg, setAiScanMsg] = useState<Msg | null>(null);
  const [aiReviewing, setAiReviewing] = useState<Record<number, true>>({});
  const [aiReviewErr, setAiReviewErr] = useState<Record<number, string>>({});
  const { user } = useAuth();
  const canAct = canOperate(user, "crm-risk");
  // Demo seeding is a localhost-only helper (the server refuses it in production).
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  // Only the newest list / detail response is applied (filters change quickly; alerts are clicked quickly).
  const listSeq = useRef(0);
  const selRef = useRef<number | null>(null);

  const load = useCallback(() => {
    const seq = ++listSeq.current;
    api.adminCrmRiskAlerts({ severity: severity || undefined, status: status || undefined, category: category || undefined, source: source || undefined, search: search || undefined })
      .then((r) => { if (seq === listSeq.current) { setList(r); setErr(null); } })
      .catch((e) => { if (seq === listSeq.current) setErr(e instanceof ApiError ? e.message : "Could not load."); });
  }, [severity, status, category, source, search]);
  useEffect(() => { const t = setTimeout(load, 150); return () => clearTimeout(t); }, [load]);

  /** keep=true refreshes the open alert in place (no "Loading…" flash). */
  const openDetail = useCallback((id: number, keep = false) => {
    selRef.current = id;
    setSelected(id);
    setDetailErr(null);
    if (!keep) setDetail(null);
    api.adminCrmRiskAlert(id)
      .then((d) => { if (selRef.current === id) setDetail(d); })
      .catch((e) => {
        if (selRef.current !== id) return;
        setDetailErr(e instanceof ApiError && e.status === 404 ? "This alert no longer exists." : e instanceof ApiError ? e.message : "Could not load the alert.");
      });
  }, []);
  const refresh = () => { load(); if (selected != null) openDetail(selected, true); };

  // Deep-links: the Inbox ⚑ risk chip pushes ?category=<cat> (land pre-filtered to that risk type);
  // an owner-alert email / Telegram push links ?alert=<id> (open that alert's evidence drawer directly).
  const router = useRouter();
  const sp = useSearchParams();
  const deepLinked = useRef(false);
  useEffect(() => {
    if (deepLinked.current) return;
    deepLinked.current = true;
    const cat = sp.get("category");
    const aid = Number(sp.get("alert"));
    if (cat) setCategory(cat);
    if (aid) openDetail(aid);
    if (cat || aid) router.replace("/admin/crm?view=risk");
  }, [sp, router, openDetail]);

  const scan = async () => {
    setBusy(true);
    try { await api.adminCrmScanRisk(); load(); }
    catch (e) { if (e instanceof ApiError && e.status === 409) alert(e.message); }
    finally { setBusy(false); }
  };
  const seed = async () => { setBusy(true); try { await api.adminCrmSeedRisk(); load(); } catch { /* ignore */ } finally { setBusy(false); } };

  const aiScan = async () => {
    if (aiScanning) return;
    setAiScanning(true);
    setAiScanMsg(null);
    try {
      const r = await api.adminCrmAiScanNow(3);
      setAiScanMsg({ ok: true, text: r.message || `Reviewed ${r.scanned} conversation(s) · ${r.created} new AI alert(s) · ${r.annotated} second opinion(s).` });
      load();
    } catch (e) {
      setAiScanMsg({ ok: false, text: aiErrorText(e, "The AI scan failed — please try again.") });
    } finally {
      setAiScanning(false);
    }
  };

  const askAi = useCallback(async (id: number) => {
    setAiReviewing((m) => ({ ...m, [id]: true }));
    setAiReviewErr((m) => { const n = { ...m }; delete n[id]; return n; });
    try {
      const r = await api.adminCrmAiReviewAlert(id);
      setDetail((d) => (d && d.data.id === id ? { ...d, data: r.data } : d));
      setList((l) => (l ? { ...l, data: l.data.map((x) => (x.id === id ? r.data : x)) } : l));
    } catch (e) {
      setAiReviewErr((m) => ({ ...m, [id]: aiErrorText(e, "The AI review failed — please try again.") }));
    } finally {
      setAiReviewing((m) => { const n = { ...m }; delete n[id]; return n; });
    }
  }, []);

  if (err && !list) {
    return (
      <div className="crm-err" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span>{err}</span>
        <button type="button" className="crm-btn ghost sm" onClick={load}>Retry</button>
      </div>
    );
  }
  if (!list) return <p className="crm-muted">Loading…</p>;

  const sum = list.summary;
  const bySource = sum.bySource ?? {};
  const aiReady = Boolean(list.ai?.enabled && list.ai?.configured);
  const aiHint = !list.ai ? null : !list.ai.enabled ? AI_OFF_HINT : !list.ai.configured ? AI_NO_KEY_HINT : null;

  return (
    <div>
      <div className="crm-risk-disclaimer">
        <span>⚖️</span>
        <span>{list.disclaimer}</span>
      </div>

      <div className="crm-stat-row">
        {SEV_ORDER.map((sv) => (
          <button key={sv} type="button" className={`crm-stat crm-sev-${sv}${severity === sv ? " is-active" : ""}`} onClick={() => setSeverity(severity === sv ? "" : sv)} style={{ cursor: "pointer", textAlign: "left" }}>
            <b>{sum.bySeverity[sv] ?? 0}</b><span>{sv[0].toUpperCase() + sv.slice(1)}</span>
          </button>
        ))}
        <div className="crm-stat"><b>{sum.pending}</b><span>Pending Review</span></div>
        <div className="crm-stat"><b>{sum.total}</b><span>Total Alerts</span></div>
      </div>

      <div className="crm-filters">
        <input className="crm-search" placeholder="Search alert, customer, employee, evidence…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="crm-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All Categories</option>
          {list.categories.map((c) => <option key={c.key} value={c.key}>{c.label} · {sum.byCategory[c.key] ?? 0}</option>)}
        </select>
        <select className="crm-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All Statuses</option>
          {list.statuses.map((s) => <option key={s.key} value={s.key}>{s.label} · {sum.byStatus[s.key] ?? 0}</option>)}
        </select>
        <span style={{ flex: 1 }} />
        {isLocal && canAct && sum.total === 0 && <button type="button" className="crm-btn ghost sm" onClick={seed} disabled={busy}>{busy ? "…" : "Seed Demo Alerts"}</button>}
        {canAct && (
          <button
            type="button"
            className="crm-btn ghost sm"
            onClick={() => void aiScan()}
            disabled={aiScanning || !aiReady}
            title={aiHint ?? "Ask Claude to review conversations with new messages from the last 3 days (uses the AI budget)"}
          >
            {aiScanning ? "AI scanning… (up to a minute)" : "🤖 AI scan (last 3 days)"}
          </button>
        )}
        {canAct && <button type="button" className="crm-btn primary sm" onClick={scan} disabled={busy}>{busy ? "Scanning…" : "↻ Scan Now"}</button>}
      </div>

      <div className="crm-filters" role="group" aria-label="Filter by what raised the alert" style={{ gap: 6, marginTop: -4 }}>
        <span className="crm-muted sm">Raised by:</span>
        {SOURCE_FILTERS.map((f) => (
          <button key={f.key || "all"} type="button" className={`crm-chip${source === f.key ? " is-active" : ""}`} aria-pressed={source === f.key} onClick={() => setSource(f.key)}>
            {f.label} · {f.key ? bySource[f.key] ?? 0 : sum.total}
          </button>
        ))}
      </div>

      {(aiHint || aiScanMsg) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, margin: "-4px 0 12px", fontSize: 12.5, lineHeight: 1.45 }}>
          {aiHint && <span style={{ color: "#d8b4fe" }}>🤖 {aiHint}</span>}
          {aiScanMsg && (
            <span role="status" style={{ color: aiScanMsg.ok ? "#6ee7b7" : "#fda4af", fontWeight: 600 }}>
              {aiScanMsg.ok ? "🤖 " : "✗ "}{aiScanMsg.text}
            </span>
          )}
        </div>
      )}

      {err && <div className="crm-err" style={{ margin: "0 0 12px" }}>{err} — showing the last loaded list.</div>}

      <div className="crm-grid">
        <div className="crm-table-wrap">
          <table className="crm-table">
            <thead><tr><th>Alert</th><th>Risk Category</th><th>Severity</th><th>Customer</th><th>Employee</th><th>Sender</th><th>Status</th></tr></thead>
            <tbody>
              {list.data.length === 0 ? (
                <tr><td colSpan={7} className="crm-muted" style={{ padding: 16 }}>
                  {source || category || status || severity || search ? "No alerts match these filters." : canAct ? "No alerts. Run a scan to check the conversations." : "No alerts."}
                </td></tr>
              ) : list.data.map((a) => (
                <tr key={a.id} className={`crm-row${selected === a.id ? " is-active" : ""}`} onClick={() => openDetail(a.id)}>
                  <td className="crm-mono">{a.alertNo}{a.language && <span className="crm-lang">{LANG_LABEL[a.language] ?? a.language}</span>}</td>
                  <td>
                    <div>{a.categoryLabel}</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                      <SourceBadge s={a.source} />
                      <VerdictChip a={a} />
                    </div>
                  </td>
                  <td><SevBadge s={a.severity} /></td>
                  <td>{a.customerName || "—"}</td>
                  <td>{a.assignedEmployeeName || "—"}</td>
                  <td>{a.actualSenderVerified ? <span className="crm-verified">✓ {a.actualSenderName}</span> : <span className="crm-unverified">⚠ Not Verified</span>}</td>
                  <td><span className={`crm-badge crm-badge-${STATUS_BADGE[a.reviewStatus] ?? "muted"}`}>{a.reviewStatusLabel}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="crm-draw">
          {selected == null ? (
            <div className="crm-draw-empty">Select an alert to review the evidence and record an outcome.</div>
          ) : detailErr ? (
            <div className="crm-err" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginTop: 0 }}>
              <span>{detailErr}</span>
              <button type="button" className="crm-btn ghost sm" onClick={() => openDetail(selected)}>Retry</button>
            </div>
          ) : !detail ? (
            <p className="crm-muted">Loading…</p>
          ) : (
            <AlertDetail
              key={detail.data.id}
              detail={detail}
              busy={busy}
              setBusy={setBusy}
              onReviewed={refresh}
              ai={{
                canAct,
                hint: aiHint,
                ready: aiReady,
                reviewing: Boolean(aiReviewing[detail.data.id]),
                error: aiReviewErr[detail.data.id] ?? null,
                ask: () => void askAi(detail.data.id),
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

type AiDrawerProps = {
  canAct: boolean;
  hint: string | null;
  ready: boolean;
  reviewing: boolean;
  error: string | null;
  ask: () => void;
};

function AlertDetail({ detail, busy, setBusy, onReviewed, ai }: { detail: CrmRiskDetail; busy: boolean; setBusy: (b: boolean) => void; onReviewed: () => void; ai: AiDrawerProps }) {
  const a = detail.data;
  const router = useRouter();
  // Gate each cross-tab deep-link by the SAME condition that governs whether the target panel mounts
  // in AdminCrm (allow.inbox / allow.leads) — else the button would push ?view=inbox but AdminCrm falls
  // back to firstAllowed, leaving a dead button + stale URL for partial-grant admins.
  const { user } = useAuth();
  const isSuper = Boolean(user?.isSuperAdmin);
  const perms = (user?.adminPermissions ?? {}) as Record<string, string>;
  const canInbox = isSuper || Boolean(perms["crm-inbox"]);
  const canLeads = isSuper || Boolean(perms["crm-leads"]);
  const [notes, setNotes] = useState(a.reviewNotes || "");
  // Re-sync only when the saved notes change — an AI second opinion landing mid-typing must not wipe them.
  useEffect(() => { setNotes(a.reviewNotes || ""); }, [a.id, a.reviewNotes]);

  const review = async (st: string) => {
    setBusy(true);
    try { await api.adminCrmReviewAlert(a.id, { status: st, notes }); onReviewed(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="crm-draw-head">
        <div>
          <h3>{a.categoryLabel}</h3>
          <span className="crm-mono sm crm-muted">{a.alertNo}</span>{" "}
          <SourceBadge s={a.source} />
        </div>
        <SevBadge s={a.severity} />
      </div>

      <div className="crm-draw-body">
        <Kv label="Date & Time" value={fmtDate(a.at)} />
        <Kv label="Company WhatsApp Number" value={a.whatsappNumber || "—"} />
        <Kv label="Customer" value={a.customerName || "—"} />
        <Kv label="Assigned Employee" value={a.assignedEmployeeName || "—"} />
        <KvNode label="Actual Message Sender">{a.actualSenderVerified ? <span className="crm-verified">✓ {a.actualSenderName}</span> : <span className="crm-unverified">⚠ Sender Not Verified</span>}</KvNode>
        <KvNode label="Status"><span className={`crm-badge crm-badge-${STATUS_BADGE[a.reviewStatus] ?? "muted"}`}>{a.reviewStatusLabel}</span></KvNode>
        {detail.lead && (
          <KvNode label="Lead">
            {canLeads
              ? <button type="button" style={LINK_BTN} title="Open full lead" onClick={() => router.push(`/admin/crm?view=leads&lead=${detail.lead!.id}`)}>{detail.lead.leadNo}</button>
              : <span>{detail.lead.leadNo}</span>}
            <span className="crm-muted sm"> · {detail.lead.status} · {detail.lead.owner || "—"}</span>
          </KvNode>
        )}
      </div>

      <div className="crm-sec-title">{a.source === "ai" ? "AI Explanation" : "Explanation"} {a.language && <span className="crm-lang">{LANG_LABEL[a.language] ?? a.language}</span>}</div>
      <div className="crm-risk-explain">{a.explanation}</div>
      {a.matchedTerms.length > 0 && <div className="crm-risk-terms">{a.matchedTerms.map((t, i) => <span key={i} className="crm-term">{t}</span>)}</div>}

      <AiSecondOpinion a={a} ai={ai} />

      <div className="crm-sec-title">Conversation Evidence</div>
      {detail.messages.length === 0 ? (
        <div className="crm-risk-explain">{a.evidence}</div>
      ) : (
        <div className="crm-evidence">
          {detail.messages.map((m) => (
            <div key={m.id} className={`crm-ev-msg${m.direction === "outbound" ? " out" : " in"}${m.flagged ? " flagged" : ""}`}>
              <div className="crm-ev-body">{m.body}</div>
              <div className="crm-ev-meta">
                {m.senderVerified ? `✓ ${m.senderName}` : `⚠ ${m.senderName || "Sender"} (not verified)`} · {timeOf(m.at)}
                {m.flagged && <span className="crm-ev-flag">⚑ flagged</span>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="crm-sec-title">Human Review</div>
      <p className="crm-muted sm" style={{ margin: "0 0 8px" }}>This is a potential risk, not proof. Verify before confirming or taking action.</p>
      {ai.canAct && <textarea className="crm-field" style={{ width: "100%", minHeight: 60, background: "var(--panel-strong)", border: "1px solid var(--line-soft)", borderRadius: 10, padding: "8px 10px", color: "var(--text)", fontSize: 13 }} placeholder="Review notes…" value={notes} onChange={(e) => setNotes(e.target.value)} />}
      <div className="crm-risk-actions">
        {a.conversationId && canInbox && <button type="button" className="crm-btn ghost sm" onClick={() => router.push(`/admin/crm?view=inbox&conversation=${a.conversationId}`)}>💬 Open Conversation</button>}
        {ai.canAct && (
          <>
            {a.reviewStatus === "pending" && <button type="button" className="crm-btn ghost sm" onClick={() => review("reviewing")} disabled={busy}>Start Review</button>}
            <button type="button" className="crm-btn ghost sm" onClick={() => review("dismissed")} disabled={busy}>Dismiss</button>
            <button type="button" className="crm-btn warn sm" onClick={() => review("confirmed")} disabled={busy}>Confirm Risk</button>
            <button type="button" className="crm-btn primary sm" onClick={() => review("action_taken")} disabled={busy}>Action Taken</button>
          </>
        )}
      </div>
      {a.reviewedByName && <p className="crm-muted sm" style={{ marginTop: 8 }}>Last reviewed by {a.reviewedByName} · {fmtDate(a.reviewedAt)}</p>}
    </>
  );
}

/** #5 — Claude's opinion on the alert (never changes the review status; a manager decides). */
function AiSecondOpinion({ a, ai }: { a: CrmRiskAlert; ai: AiDrawerProps }) {
  const verdict = a.aiVerdict ? VERDICT[a.aiVerdict] : null;
  // An AI-raised alert's reason IS its explanation (shown just above) — don't repeat it.
  const showReason = Boolean(a.aiReason && a.aiReason !== a.explanation);
  return (
    <>
      <div className="crm-sec-title" style={{ color: "#d8b4fe" }}>🤖 AI second opinion</div>
      <div className="crm-risk-explain" style={{ borderColor: "rgba(168,85,247,.35)", display: "flex", flexDirection: "column", gap: 6 }}>
        {a.aiVerdict ? (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <VerdictChip a={a} />
              {a.aiConfidence != null && !verdict?.pct && <span className="crm-muted sm">confidence {Math.round(a.aiConfidence * 100)}%</span>}
            </div>
            {showReason && <div style={{ overflowWrap: "anywhere" }}>{a.aiReason}</div>}
            <span className="crm-muted" style={{ fontSize: 11 }}>
              {aiModelShort(a.aiModel)} · {myDateTime(a.aiReviewedAt)} · an opinion to help your review, not a decision
            </span>
          </>
        ) : (
          <span className="crm-muted sm">Not reviewed by AI yet.</span>
        )}

        {ai.reviewing ? (
          <span role="status" style={{ color: "#d8b4fe", fontSize: 12, fontWeight: 600 }}>Claude is reviewing the conversation… (10–30 s)</span>
        ) : ai.canAct ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="crm-btn ghost sm"
              onClick={ai.ask}
              disabled={!ai.ready}
              title={ai.hint ?? "Ask Claude for a second opinion on this alert (uses the AI budget)"}
            >
              {a.aiVerdict ? "↻ Re-check with AI" : "🤖 Ask AI"}
            </button>
            {ai.hint && <span className="crm-muted sm">{ai.hint}</span>}
          </div>
        ) : null}
        {ai.error && !ai.reviewing && <div className="crm-err" style={{ marginTop: 0 }}>{ai.error}</div>}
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
