"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { api, ApiError, type CrmSourceReport, type CrmSourceLeadList, type CrmSourceMeta, type CrmAdSpendList, type CrmCampaignList, type CrmTargetList } from "@/lib/api";

// ---- Google Ads CSV import (client-side parse) ----
type ParsedAdRow = { campaign: string; clicks: number; impressions: number; cost: number };

/** Read a Google Ads export, handling the UTF-16 LE / BOM variants its native .csv download uses. */
async function readAdsFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const b = new Uint8Array(buf);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder("utf-8").decode(buf.slice(3));
  return new TextDecoder("utf-8").decode(buf);
}

function splitDelimited(line: string, delim: string): string[] {
  const out: string[] = []; let cur = ""; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else { if (c === '"') q = true; else if (c === delim) { out.push(cur); cur = ""; } else cur += c; }
  }
  out.push(cur);
  return out;
}
const toNum = (s: string) => { const n = Number(String(s ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(n) ? n : 0; };

/** Parse a Google Ads "Campaigns" report into rows. Skips the title/date preamble and the Total row,
 *  auto-detects tab vs comma, and maps the Campaign / Clicks / Impr. / Cost columns. */
function parseGoogleAdsCsv(text: string): { rows: ParsedAdRow[]; warning?: string } {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return { rows: [], warning: "The file is empty." };
  const delim = text.indexOf("\t") >= 0 ? "\t" : ",";
  let headerIdx = -1; let header: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cells = splitDelimited(lines[i], delim).map((c) => c.trim().toLowerCase());
    if (cells.some((c) => c === "campaign" || c.startsWith("campaign")) && cells.some((c) => c === "clicks")) { headerIdx = i; header = cells; break; }
  }
  if (headerIdx < 0) return { rows: [], warning: "Could not find a header row with 'Campaign' and 'Clicks' columns. Export a Campaigns report from Google Ads (include Clicks, Impr. and Cost)." };
  const find = (pred: (c: string) => boolean) => header.findIndex(pred);
  let iCamp = find((c) => c === "campaign");
  if (iCamp < 0) iCamp = find((c) => c.startsWith("campaign") && !c.includes("type") && !c.includes("state") && !c.includes("status") && !c.includes("id"));
  if (iCamp < 0) iCamp = find((c) => c.startsWith("campaign"));
  const iClicks = find((c) => c === "clicks");
  let iImpr = find((c) => c === "impr." || c === "impressions"); if (iImpr < 0) iImpr = find((c) => c.startsWith("impr"));
  let iCost = find((c) => c === "cost"); if (iCost < 0) iCost = find((c) => c.startsWith("cost") && !c.includes("/") && !c.includes("conv"));
  const rows: ParsedAdRow[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cells = splitDelimited(lines[i], delim);
    const camp = (cells[iCamp] ?? "").trim();
    if (!camp) continue;
    const low = camp.toLowerCase();
    if (low.startsWith("total") || low === "--") continue;
    rows.push({
      campaign: camp,
      clicks: iClicks >= 0 ? Math.round(toNum(cells[iClicks])) : 0,
      impressions: iImpr >= 0 ? Math.round(toNum(cells[iImpr])) : 0,
      cost: iCost >= 0 ? Math.round(toNum(cells[iCost]) * 100) / 100 : 0,
    });
  }
  if (rows.length === 0) return { rows: [], warning: "Found the header but no campaign rows below it." };
  return { rows };
}

const SOURCE_META: Record<string, { label: string; color: string }> = {
  facebook: { label: "Facebook", color: "#1877f2" }, google: { label: "Google", color: "#ea4335" },
  xiaohongshu: { label: "小红书", color: "#ec4899" },
  whatsapp: { label: "WhatsApp", color: "#25d366" }, referral: { label: "Referral", color: "#a855f7" },
  walk_in: { label: "Walk-in", color: "#f59e0b" }, web: { label: "Website", color: "#38bdf8" },
  phone: { label: "Phone", color: "#94a3b8" }, other: { label: "Other", color: "#94a3b8" }, unknown: { label: "Unknown", color: "#64748b" },
};
const GRADE_BADGE: Record<string, string> = { hot: "red", warm: "amber", cold: "blue" };
const STATUS_BADGE: Record<string, string> = { new: "cyan", contacted: "blue", quoted: "amber", negotiating: "violet", won: "green", lost: "red", on_hold: "muted" };
const rm = (v: number | null | undefined) => `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const rm2 = (v: number | null | undefined) => `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const srcLabel = (s: string | null) => (s ? SOURCE_META[s]?.label ?? s : "—");
const srcColor = (s: string | null) => (s ? SOURCE_META[s]?.color ?? "#64748b" : "#64748b");
const titleCase = (s: string | null) => (s ? s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const monthLabel = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("en-MY", { month: "long", year: "numeric" }); };
const shiftMonth = (ym: string, d: number) => { const [y, m] = ym.split("-").map(Number); const dt = new Date(y, m - 1 + d, 1); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`; };
const nowMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

export default function SourcePanel() {
  const [month, setMonth] = useState(nowMonth());
  const [report, setReport] = useState<CrmSourceReport | null>(null);
  const [leads, setLeads] = useState<CrmSourceLeadList | null>(null);
  const [meta, setMeta] = useState<CrmSourceMeta | null>(null);
  const [fSource, setFSource] = useState("");
  const [fOwner, setFOwner] = useState(0);
  const [fGrade, setFGrade] = useState("");
  const [fStatus, setFStatus] = useState("");
  const [modal, setModal] = useState<"spend" | "campaigns" | "targets" | null>(null);
  const [targets, setTargets] = useState<CrmTargetList | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadReport = useCallback(() => {
    api.adminCrmSourceReport(month).then(setReport).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load."));
  }, [month]);
  const loadLeads = useCallback(() => {
    api.adminCrmSourceLeads({ month, source: fSource || undefined, owner: fOwner || undefined, grade: fGrade || undefined, status: fStatus || undefined }).then(setLeads).catch(() => {});
  }, [month, fSource, fOwner, fGrade, fStatus]);
  const loadTargets = useCallback(() => { api.adminCrmTargets(month).then(setTargets).catch(() => {}); }, [month]);
  useEffect(() => loadReport(), [loadReport]);
  useEffect(() => loadLeads(), [loadLeads]);
  useEffect(() => loadTargets(), [loadTargets]);
  useEffect(() => { api.adminCrmSourceMeta().then(setMeta).catch(() => {}); }, []);
  // Demo seeding is a localhost-only helper (the server refuses it in production).
  const [isLocal, setIsLocal] = useState(false);
  useEffect(() => { setIsLocal(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)); }, []);

  const refresh = () => { loadReport(); loadLeads(); loadTargets(); };
  const seed = async () => { setBusy(true); try { await api.adminCrmSeedSource(); api.adminCrmSourceMeta().then(setMeta).catch(() => {}); refresh(); } catch { /* ignore */ } finally { setBusy(false); } };
  const setGrade = async (id: number, grade: string) => { try { await api.adminCrmUpdateLead(id, { grade: grade || null }); refresh(); } catch { /* ignore */ } };
  const setSource = async (id: number, source: string) => { try { await api.adminCrmUpdateLead(id, { source }); refresh(); } catch { /* ignore */ } };
  const setCampaign = async (id: number, campaignId: number) => { try { await api.adminCrmUpdateLead(id, { campaignId: campaignId || null }); refresh(); } catch { /* ignore */ } };

  if (err) return <div className="crm-err">{err}</div>;
  if (!report) return <p className="crm-muted">Loading…</p>;

  const t = report.totals;
  const empty = t.leads === 0 && Object.keys(report.channels).every((c) => report.channels[c].spend === 0);

  return (
    <div>
      <div className="crm-note"><span>📣</span><span>{report.note}</span></div>

      {/* Toolbar */}
      <div className="crm-src-toolbar">
        <div className="crm-src-month">
          <button type="button" className="crm-btn ghost sm" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <b>{monthLabel(month)}</b>
          <button type="button" className="crm-btn ghost sm" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
          {month !== nowMonth() && <button type="button" className="crm-btn ghost sm" onClick={() => setMonth(nowMonth())}>This month</button>}
        </div>
        <span style={{ flex: 1 }} />
        {isLocal && empty && <button type="button" className="crm-btn ghost sm" onClick={seed} disabled={busy}>{busy ? "…" : "Seed Demo Data"}</button>}
        <button type="button" className="crm-btn ghost sm" onClick={() => setModal("targets")}>Targets</button>
        <button type="button" className="crm-btn ghost sm" onClick={() => setModal("campaigns")}>Campaigns</button>
        <button type="button" className="crm-btn primary sm" onClick={() => setModal("spend")}>Record Ad Spend</button>
      </div>

      {/* KPI tiles */}
      <div className="crm-ov-kpis">
        <Kpi label="Leads This Month" value={String(t.leads)} />
        <Kpi label="Ad Clicks" value={(t.clicks ?? 0).toLocaleString()} sub={t.cpc ? `${rm2(t.cpc)} / click` : "import a report"} accent="#ea4335" />
        <Kpi label="Won" value={String(t.won)} sub={rm(t.wonAmount)} accent="#22c55e" />
        <Kpi label="Ad Spend" value={rm(t.spend)} accent="#ea4335" />
        <Kpi label="Cost / Lead" value={rm(t.costPerLead)} />
        <Kpi label="ROAS" value={`${t.roas}×`} sub="return on ad spend" accent={t.roas >= 1 ? "#22c55e" : "#ef4444"} />
      </div>

      {/* Channel ROI — Facebook + Google */}
      <div className="crm-src-channels">
        {["facebook", "google"].map((ch) => {
          const c = report.channels[ch];
          if (!c) return null;
          return (
            <div key={ch} className="crm-src-chan" style={{ borderTop: `3px solid ${srcColor(ch)}` }}>
              <div className="crm-src-chan-h"><span className="crm-dot" style={{ background: srcColor(ch) }} /> {srcLabel(ch)} Ads</div>
              <div className="crm-src-chan-grid">
                <div><b>{c.leads}</b><span>Leads</span></div>
                <div><b>{c.clickToLeadPct}%</b><span>Click → Lead</span></div>
                <div><b>{(c.clicks ?? 0).toLocaleString()}</b><span>Clicks</span></div>
                <div><b>{c.ctr}%</b><span>CTR</span></div>
                <div><b>{(c.impressions ?? 0).toLocaleString()}</b><span>Impressions</span></div>
                <div><b>{rm2(c.cpc)}</b><span>Cost / Click</span></div>
                <div><b>{rm(c.spend)}</b><span>Spend</span></div>
                <div><b>{rm(c.costPerLead)}</b><span>Cost / Lead</span></div>
                <div><b>{c.won}</b><span>Won ({c.conversionPct}%)</span></div>
                <div><b>{rm(c.wonAmount)}</b><span>Revenue</span></div>
                <div><b style={{ color: c.roas >= 1 ? "#6ee7b7" : "#fda4af" }}>{c.roas}×</b><span>ROAS</span></div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="crm-ov-grid">
        {/* Lead sources */}
        <div className="crm-ov-card">
          <div className="crm-ov-card-h"><span>Lead Sources</span><span className="crm-muted sm">{t.leads} leads</span></div>
          <div className="crm-funnel">
            {report.bySource.map((s) => {
              const max = Math.max(1, ...report.bySource.map((x) => x.count));
              return (
                <div key={s.source} className="crm-funnel-row" style={{ gridTemplateColumns: "100px 1fr 30px 70px", cursor: "default" }}>
                  <span className="crm-funnel-label"><span className="crm-dot" style={{ background: srcColor(s.source) }} /> {srcLabel(s.source)}</span>
                  <div className="crm-funnel-track"><div className="crm-funnel-bar" style={{ width: `${(s.count / max) * 100}%`, background: srcColor(s.source) }} /></div>
                  <span className="crm-funnel-count">{s.count}</span>
                  <span className="crm-funnel-value">{s.won}w · {rm(s.wonAmount)}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Cohort revenue */}
        <div className="crm-ov-card">
          <div className="crm-ov-card-h"><span>Cohort Revenue</span></div>
          <p className="crm-muted sm" style={{ margin: "0 0 10px" }}>Of this month's {report.cohortRevenue.leads} leads — closed this month vs a later month.</p>
          <div className="crm-metrics">
            <div className="crm-metric"><b style={{ color: "#6ee7b7" }}>{rm(report.cohortRevenue.wonThisMonth)}</b><span>Won This Month</span></div>
            <div className="crm-metric"><b style={{ color: "#7dd3fc" }}>{rm(report.cohortRevenue.wonLater)}</b><span>Won a Later Month</span></div>
            <div className="crm-metric"><b>{rm(report.cohortRevenue.openValue)}</b><span>Still Open (est.)</span></div>
            <div className="crm-metric"><b>{rm(report.cohortRevenue.wonTotal)}</b><span>Total Won</span></div>
          </div>
        </div>

        {/* Follow-up health */}
        <div className="crm-ov-card">
          <div className="crm-ov-card-h"><span>Follow-up Health</span><span className="crm-muted sm">{report.followUp.openLeads} open leads</span></div>
          <div className="crm-metrics" style={{ marginBottom: 10 }}>
            <div className="crm-metric"><b style={{ color: report.followUp.neverFollowed ? "#fda4af" : undefined }}>{report.followUp.neverFollowed}</b><span>Never Followed</span></div>
            <div className="crm-metric"><b style={{ color: report.followUp.stale3 ? "#fcd34d" : undefined }}>{report.followUp.stale3}</b><span>≥3 Days Idle</span></div>
            <div className="crm-metric"><b style={{ color: report.followUp.stale7 ? "#fda4af" : undefined }}>{report.followUp.stale7}</b><span>≥7 Days Idle</span></div>
            <div className="crm-metric"><b>{report.followUp.avgFollowUps}</b><span>Avg Follow-ups</span></div>
          </div>
          {report.followUp.stale.length > 0 && (
            <>
              <div className="crm-muted sm" style={{ marginBottom: 5 }}>Needs attention (idle longest):</div>
              <div className="crm-devices">
                {report.followUp.stale.slice(0, 6).map((s) => (
                  <div key={s.id} className="crm-device">
                    <span><span className="crm-mono sm">{s.leadNo}</span> {s.customer}<span className="crm-muted sm"> · {s.owner || "—"}</span></span>
                    <span className={s.daysSince >= 7 ? "crm-unverified" : "crm-muted sm"}>{s.daysSince}d · {s.followUps} follows</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Salesperson */}
        <div className="crm-ov-card">
          <div className="crm-ov-card-h"><span>By Salesperson</span></div>
          <div className="crm-src-splist">
            {report.bySalesperson.map((sp) => (
              <div key={sp.name} className="crm-src-sp">
                <div className="crm-src-sp-top"><b>{sp.name}</b><span className="crm-muted sm">{sp.leads} leads · {sp.won} won · {rm(sp.wonAmount)}</span></div>
                <div className="crm-src-sp-mix">
                  {Object.entries(sp.sources).sort((a, b) => b[1] - a[1]).map(([s, n]) => (
                    <span key={s} className="crm-src-chip" style={{ background: `${srcColor(s)}22`, color: srcColor(s) }}>{srcLabel(s)} {n}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Sales targets vs actual */}
        {targets && (
          <div className="crm-ov-card">
            <div className="crm-ov-card-h"><span>Sales Targets</span><button type="button" className="crm-btn ghost sm" onClick={() => setModal("targets")}>Set →</button></div>
            {targets.team.target > 0 && (
              <div style={{ marginBottom: 10 }}>
                <div className="crm-muted sm" style={{ display: "flex", justifyContent: "space-between" }}><span>Team: {rm(targets.team.actual)} / {rm(targets.team.target)}</span><b style={{ color: (targets.team.attainmentPct ?? 0) >= 100 ? "#6ee7b7" : "var(--text)" }}>{targets.team.attainmentPct ?? 0}%</b></div>
                <div className="crm-progress" style={{ marginTop: 4 }}><div className="crm-progress-bar" style={{ width: `${Math.min(100, targets.team.attainmentPct ?? 0)}%`, background: (targets.team.attainmentPct ?? 0) >= 100 ? "#22c55e" : "var(--cyan)" }} /></div>
              </div>
            )}
            {targets.data.length === 0 ? <span className="crm-muted sm">No salespeople yet.</span> : (
              <div className="crm-src-splist">
                {targets.data.map((t) => (
                  <div key={t.employeeName} className="crm-src-sp">
                    <div className="crm-src-sp-top"><b>{t.employeeName}</b><span className="crm-muted sm">{rm(t.actualRevenue)}{t.targetAmount > 0 ? ` / ${rm(t.targetAmount)}` : " · no target"}{t.attainmentPct != null ? ` · ${t.attainmentPct}%` : ""}</span></div>
                    {t.targetAmount > 0 && <div className="crm-progress"><div className="crm-progress-bar" style={{ width: `${Math.min(100, t.attainmentPct ?? 0)}%`, background: (t.attainmentPct ?? 0) >= 100 ? "#22c55e" : (t.attainmentPct ?? 0) >= 60 ? "#f59e0b" : "#ef4444" }} /></div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Detailed leads */}
      <div className="crm-ov-card" style={{ marginTop: 14 }}>
        <div className="crm-ov-card-h"><span>Lead Detail — {monthLabel(month)}</span><span className="crm-muted sm">{leads?.data.length ?? 0} leads</span></div>
        <div className="crm-filters" style={{ marginBottom: 10 }}>
          <select className="crm-select" value={fSource} onChange={(e) => setFSource(e.target.value)}>
            <option value="">All Sources</option>{meta?.sources?.map((s) => <option key={s} value={s}>{srcLabel(s)}</option>)}
          </select>
          <select className="crm-select" value={fGrade} onChange={(e) => setFGrade(e.target.value)}>
            <option value="">All Grades</option>{meta?.grades?.map((g) => <option key={g} value={g}>{titleCase(g)}</option>)}
          </select>
          <select className="crm-select" value={fOwner} onChange={(e) => setFOwner(Number(e.target.value))}>
            <option value={0}>All Owners</option>{meta?.employees?.filter((e) => e.id != null).map((e) => <option key={e.id} value={e.id!}>{e.name}</option>)}
          </select>
          <select className="crm-select" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
            <option value="">All Status</option>{meta?.statuses?.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </select>
        </div>
        <div className="crm-table-wrap">
          <table className="crm-table crm-src-table">
            <thead><tr><th>Lead</th><th>Customer</th><th>Source</th><th>Campaign</th><th>Grade</th><th>Owner</th><th>Status</th><th>Follows</th><th>Idle</th><th>Won</th></tr></thead>
            <tbody>
              {!leads ? <tr><td colSpan={10} className="crm-muted" style={{ padding: 16 }}>Loading…</td></tr> :
                leads.data.length === 0 ? <tr><td colSpan={10} className="crm-muted" style={{ padding: 16 }}>No leads match.</td></tr> :
                  leads.data.map((l) => (
                    <tr key={l.id}>
                      <td className="crm-mono">{l.leadNo}</td>
                      <td>{l.customer}</td>
                      <td>
                        <select className="crm-inline-sel" value={l.source ?? ""} onChange={(e) => setSource(l.id, e.target.value)} style={{ color: srcColor(l.source) }}>
                          {meta?.sources?.map((s) => <option key={s} value={s}>{srcLabel(s)}</option>)}
                        </select>
                      </td>
                      <td>
                        {l.source === "facebook" || l.source === "google" ? (
                          <select className="crm-inline-sel" value={l.campaignId ?? 0} onChange={(e) => setCampaign(l.id, Number(e.target.value))}>
                            <option value={0}>—</option>
                            {meta?.campaigns?.filter((c) => c.channel === l.source).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        ) : <span className="crm-muted sm">—</span>}
                      </td>
                      <td>
                        <select className="crm-inline-sel" value={l.grade ?? ""} onChange={(e) => setGrade(l.id, e.target.value)}>
                          <option value="">—</option>{meta?.grades?.map((g) => <option key={g} value={g}>{titleCase(g)}</option>)}
                        </select>
                      </td>
                      <td>{l.owner || <span className="crm-muted sm">—</span>}</td>
                      <td><span className={`crm-badge crm-badge-${STATUS_BADGE[l.status] ?? "muted"}`}>{titleCase(l.status)}</span></td>
                      <td className="crm-mono">{l.followUps}</td>
                      <td className={l.daysSinceFollowUp >= 7 ? "" : "crm-muted"} style={l.daysSinceFollowUp >= 7 ? { color: "#fda4af", fontWeight: 700 } : {}}>{l.daysSinceFollowUp}d</td>
                      <td className="crm-mono">{l.wonAmount != null ? rm(l.wonAmount) : "—"}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </div>

      {modal === "spend" && meta && <SpendModal month={month} onClose={() => setModal(null)} onSaved={refresh} />}
      {modal === "campaigns" && <CampaignsModal onClose={() => setModal(null)} onSaved={() => { api.adminCrmSourceMeta().then(setMeta).catch(() => {}); refresh(); }} />}
      {modal === "targets" && <TargetsModal month={month} onClose={() => setModal(null)} onSaved={loadTargets} />}
    </div>
  );
}

function Kpi({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <div className="crm-ov-kpi" style={accent ? { borderLeft: `3px solid ${accent}`, cursor: "default" } : { cursor: "default" }}>
      <span className="crm-ov-kpi-label">{label}</span>
      <b className="crm-ov-kpi-value">{value}</b>
      {sub && <span className="crm-ov-kpi-sub">{sub}</span>}
    </div>
  );
}

function SpendModal({ month, onClose, onSaved }: { month: string; onClose: () => void; onSaved: () => void }) {
  const [list, setList] = useState<CrmAdSpendList | null>(null);
  const [channel, setChannel] = useState("facebook");
  const [spend, setSpend] = useState("");
  const [clicks, setClicks] = useState("");
  const [leadsReported, setLeadsReported] = useState("");
  const [busy, setBusy] = useState(false);
  // Google Ads CSV import
  const [importRows, setImportRows] = useState<ParsedAdRow[] | null>(null);
  const [importWarn, setImportWarn] = useState<string | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  const load = useCallback(() => { api.adminCrmSpend(month).then(setList).catch(() => {}); }, [month]);
  useEffect(() => load(), [load]);

  const save = async () => {
    if (!spend) return;
    setBusy(true);
    try { await api.adminCrmSaveSpend({ channel, month, spend: Number(spend), clicks: clicks || null, leadsReported: leadsReported || null }); setSpend(""); setClicks(""); setLeadsReported(""); load(); onSaved(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };
  const del = async (id: number) => { try { await api.adminCrmDeleteSpend(id); load(); onSaved(); } catch { /* ignore */ } };

  const impTotals = (importRows ?? []).reduce(
    (a, r) => ({ clicks: a.clicks + r.clicks, impressions: a.impressions + r.impressions, cost: a.cost + r.cost }),
    { clicks: 0, impressions: 0, cost: 0 }
  );
  const onPickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setImportMsg(null); setImportWarn(null); setImportRows(null);
    if (!f) return;
    try {
      const text = await readAdsFile(f);
      const { rows, warning } = parseGoogleAdsCsv(text);
      if (rows.length === 0) { setImportWarn(warning ?? "No campaign rows found."); }
      else { if (warning) setImportWarn(warning); setImportRows(rows); }
    } catch { setImportWarn("Could not read the file."); }
    finally { e.target.value = ""; }
  };
  const doImport = async () => {
    if (!importRows || importRows.length === 0) return;
    setImportBusy(true); setImportWarn(null);
    try {
      const res = await api.adminCrmImportGoogleCsv({ month, rows: importRows });
      setImportMsg(`Imported ${res.campaigns} Google campaign${res.campaigns === 1 ? "" : "s"} — ${res.totals.clicks.toLocaleString()} clicks · ${rm(res.totals.cost)} into ${monthLabel(month)}.`);
      setImportRows(null); load(); onSaved();
    } catch (e) { setImportWarn(e instanceof ApiError ? e.message : "Import failed."); }
    finally { setImportBusy(false); }
  };

  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>Ad Spend — {monthLabel(month)}</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>

        {/* Google Ads CSV import */}
        <div style={{ border: "1px solid var(--border, #334155)", borderRadius: 10, padding: 12, marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span className="crm-dot" style={{ background: "#ea4335" }} /><b>Import Google Ads CSV</b>
            <span className="crm-muted sm">→ {monthLabel(month)}</span>
          </div>
          <p className="crm-muted sm" style={{ margin: "0 0 8px" }}>
            Export a <b>Campaigns</b> report from Google Ads (with Clicks, Impr. &amp; Cost columns) and upload the file. Importing <b>replaces</b> this month&apos;s Google figures, so re-importing is safe.
          </p>
          <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={onPickFile} className="crm-muted sm" />
          {importWarn && <div className="crm-err" style={{ marginTop: 8 }}>{importWarn}</div>}
          {importRows && importRows.length > 0 && (
            <>
              <div className="crm-table-wrap" style={{ marginTop: 10, maxHeight: 220, overflow: "auto" }}>
                <table className="crm-table">
                  <thead><tr><th>Campaign</th><th style={{ textAlign: "right" }}>Clicks</th><th style={{ textAlign: "right" }}>Impr.</th><th style={{ textAlign: "right" }}>Cost</th></tr></thead>
                  <tbody>
                    {importRows.map((r, i) => (
                      <tr key={i}><td>{r.campaign}</td><td className="crm-mono" style={{ textAlign: "right" }}>{r.clicks.toLocaleString()}</td><td className="crm-mono" style={{ textAlign: "right" }}>{r.impressions.toLocaleString()}</td><td className="crm-mono" style={{ textAlign: "right" }}>{rm(r.cost)}</td></tr>
                    ))}
                    <tr style={{ fontWeight: 700, borderTop: "2px solid var(--border, #334155)" }}>
                      <td>Total · {importRows.length} campaigns</td>
                      <td className="crm-mono" style={{ textAlign: "right" }}>{impTotals.clicks.toLocaleString()}</td>
                      <td className="crm-mono" style={{ textAlign: "right" }}>{impTotals.impressions.toLocaleString()}</td>
                      <td className="crm-mono" style={{ textAlign: "right" }}>{rm(impTotals.cost)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="crm-actions" style={{ marginTop: 8 }}>
                <span className="crm-muted sm">{impTotals.clicks.toLocaleString()} clicks · {rm(impTotals.cost)} spend</span>
                <button type="button" className="crm-btn primary" onClick={doImport} disabled={importBusy}>{importBusy ? "Importing…" : `Import into ${monthLabel(month)}`}</button>
              </div>
            </>
          )}
          {importMsg && <div className="crm-note" style={{ marginTop: 8 }}><span>✅</span><span>{importMsg}</span></div>}
        </div>

        <div className="crm-muted sm" style={{ margin: "0 0 8px", fontWeight: 600 }}>Or record manually</div>
        <div className="crm-form-grid">
          <label className="crm-field"><span>Channel</span><select value={channel} onChange={(e) => setChannel(e.target.value)}><option value="facebook">Facebook</option><option value="google">Google</option></select></label>
          <label className="crm-field"><span>Spend (RM)</span><input type="number" value={spend} onChange={(e) => setSpend(e.target.value)} /></label>
          <label className="crm-field"><span>Clicks</span><input type="number" value={clicks} onChange={(e) => setClicks(e.target.value)} /></label>
          <label className="crm-field"><span>Leads (platform-reported)</span><input type="number" value={leadsReported} onChange={(e) => setLeadsReported(e.target.value)} /></label>
        </div>
        <div className="crm-actions"><span className="crm-muted sm">Entries for the selected month.</span><button type="button" className="crm-btn primary" onClick={save} disabled={busy || !spend}>{busy ? "Saving…" : "Add / Update"}</button></div>
        {list && list.data.length > 0 && (
          <div className="crm-devices" style={{ marginTop: 12 }}>
            {list.data.map((r) => (
              <div key={r.id} className="crm-device">
                <span><span className="crm-dot" style={{ background: srcColor(r.channel) }} /> {srcLabel(r.channel)} — {rm(r.spend)}{r.clicks ? ` · ${r.clicks} clicks` : ""}</span>
                <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 8px" }} onClick={() => del(r.id)}>✕</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CampaignsModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [list, setList] = useState<CrmCampaignList | null>(null);
  const [name, setName] = useState("");
  const [channel, setChannel] = useState("facebook");
  const [objective, setObjective] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api.adminCrmCampaigns().then(setList).catch(() => {}); }, []);
  useEffect(() => load(), [load]);

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try { await api.adminCrmCreateCampaign({ name, channel, objective: objective || null }); setName(""); setObjective(""); load(); onSaved(); }
    catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };

  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>Ad Campaigns</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>
        <div className="crm-form-grid">
          <label className="crm-field crm-span2"><span>Campaign Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="FB · Ramadan Promo" /></label>
          <label className="crm-field"><span>Channel</span><select value={channel} onChange={(e) => setChannel(e.target.value)}><option value="facebook">Facebook</option><option value="google">Google</option><option value="other">Other</option></select></label>
          <label className="crm-field"><span>Objective</span><input value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="Lead Form / Search …" /></label>
        </div>
        <div className="crm-actions"><span /><button type="button" className="crm-btn primary" onClick={add} disabled={busy || !name.trim()}>{busy ? "…" : "Add Campaign"}</button></div>
        {list && list.data.length > 0 && (
          <div className="crm-devices" style={{ marginTop: 12 }}>
            {list.data.map((c) => (
              <div key={c.id} className="crm-device">
                <span><span className="crm-dot" style={{ background: srcColor(c.channel) }} /> {c.name}<span className="crm-muted sm"> · {c.objective || c.channel}</span></span>
                <span className="crm-muted sm">{c.leads} leads</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function TargetsModal({ month, onClose, onSaved }: { month: string; onClose: () => void; onSaved: () => void }) {
  const [list, setList] = useState<CrmTargetList | null>(null);
  const [employee, setEmployee] = useState("");
  const [amount, setAmount] = useState("");
  const [leadsTarget, setLeadsTarget] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api.adminCrmTargets(month).then(setList).catch(() => {}); }, [month]);
  useEffect(() => load(), [load]);

  const save = async () => {
    if (!employee || !amount) return;
    setBusy(true);
    try {
      const e = list?.employees.find((x) => x.name === employee);
      await api.adminCrmSaveTarget({ employeeName: employee, employeeId: e?.id ?? null, month, targetAmount: Number(amount), targetLeads: leadsTarget ? Number(leadsTarget) : null });
      setEmployee(""); setAmount(""); setLeadsTarget(""); load(); onSaved();
    } catch (e) { alert(e instanceof ApiError ? e.message : "Failed."); } finally { setBusy(false); }
  };
  const del = async (id: number) => { try { await api.adminCrmDeleteTarget(id); load(); onSaved(); } catch { /* ignore */ } };

  return (
    <div className="crm-modal-wrap" onClick={onClose}>
      <div className="crm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="crm-modal-head"><h2>Sales Targets — {monthLabel(month)}</h2><button type="button" className="crm-btn ghost sm" onClick={onClose}>Close</button></div>
        <div className="crm-form-grid">
          <label className="crm-field"><span>Salesperson</span>
            <select value={employee} onChange={(e) => setEmployee(e.target.value)}>
              <option value="">— Select —</option>{list?.employees.filter((e) => e.name.toLowerCase() !== "unassigned").map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
            </select>
          </label>
          <label className="crm-field"><span>Revenue Target (RM)</span><input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="crm-field"><span>Lead Target (optional)</span><input type="number" value={leadsTarget} onChange={(e) => setLeadsTarget(e.target.value)} /></label>
        </div>
        <div className="crm-actions"><span className="crm-muted sm">Set or update a monthly target.</span><button type="button" className="crm-btn primary" onClick={save} disabled={busy || !employee || !amount}>Save Target</button></div>
        {list && list.data.filter((t) => t.id != null).length > 0 && (
          <div className="crm-devices" style={{ marginTop: 12 }}>
            {list.data.filter((t) => t.id != null).map((t) => (
              <div key={t.employeeName} className="crm-device">
                <span>{t.employeeName}: {rm(t.actualRevenue)} / {rm(t.targetAmount)} <b style={{ color: (t.attainmentPct ?? 0) >= 100 ? "#6ee7b7" : "#fcd34d" }}>{t.attainmentPct ?? 0}%</b></span>
                <button type="button" className="crm-btn ghost sm" style={{ padding: "2px 8px" }} onClick={() => del(t.id!)}>✕</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
