"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmLeadOrder, type CrmLeadOrdersResponse, type CrmOrderCandidate } from "@/lib/api";

/**
 * #4 Storefront orders this lead turned into (mounted at the end of the Leads drawer).
 * Orders are matched automatically by the customer's phone number; admins with crm-leads EDIT
 * can link one by order no. (or from the phone-based suggestions) and unlink a wrong match —
 * an unlinked order is never re-linked automatically.
 *   props: leadId, canEdit (crm-leads edit level), onChanged? (refresh the drawer after link/unlink)
 */

/** The candidates endpoint also returns the lead's normalised phones (not in the shared type). */
type CandidatesResponse = { data: CrmOrderCandidate[]; phones?: string[] };

const rm2 = (v: number | null | undefined) =>
  `RM ${(Number(v) || 0).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// "YYYY-MM-DD" → "22 Dec 2026" (parsed as LOCAL midnight so it never shifts a day).
const fmtDay = (d: string | null | undefined) => {
  if (!d) return "—";
  const dt = new Date(`${d}T00:00`);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-MY", { day: "numeric", month: "short", year: "numeric" });
};
const fmtPhone = (p: string | null | undefined) => (p ? `+${p}` : "");
const errText = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);

const STATE_META: Record<string, { cls: string; label: string; tip: string }> = {
  confirmed: { cls: "green", label: "Confirmed", tip: "Counted as revenue." },
  pending: { cls: "amber", label: "Awaiting confirmation", tip: "Shown, but not counted as revenue until sales confirms the order." },
  void: { cls: "muted", label: "Void", tip: "Cancelled, refunded or failed — not counted as revenue." },
};
const stateMeta = (s: string | null | undefined) => STATE_META[String(s)] ?? STATE_META.void;

export function LinkedOrders({ leadId, canEdit, onChanged }: { leadId: number; canEdit: boolean; onChanged?: () => void }) {
  const [data, setData] = useState<CrmLeadOrdersResponse | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [orderNo, setOrderNo] = useState("");
  // What is in flight: "link" (typed order no.), "cand:<orderId>" (a suggestion) or "unlink:<orderId>".
  const [busy, setBusy] = useState<string | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const [cands, setCands] = useState<CandidatesResponse | null>(null);
  const [candErr, setCandErr] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const r = await api.adminCrmLeadOrders(leadId);
      if (alive.current) setData(r);
    } catch (e) {
      if (!alive.current) return;
      setLoadErr(e instanceof ApiError && e.status === 403 ? "You don't have access to this lead's orders." : errText(e, "Could not load the linked orders."));
    }
  }, [leadId]);
  useEffect(() => { void load(); }, [load]);

  const loadCands = useCallback(async () => {
    setCandErr(null);
    setCands(null);
    try {
      const r = (await api.adminCrmLeadOrderCandidates(leadId)) as CandidatesResponse;
      if (alive.current) setCands({ data: Array.isArray(r?.data) ? r.data : [], phones: r?.phones });
    } catch (e) {
      if (alive.current) setCandErr(errText(e, "Could not load suggestions."));
    }
  }, [leadId]);

  const openForm = () => {
    setFormOpen(true);
    setActErr(null);
    if (!cands) void loadCands(); // suggestions are lazy — only fetched when the form opens
  };
  const closeForm = () => {
    if (busy) return;
    setFormOpen(false);
    setOrderNo("");
    setActErr(null);
  };

  const link = async (ref: string, key: string) => {
    const v = ref.trim();
    if (!v || busy) return;
    setBusy(key);
    setActErr(null);
    try {
      await api.adminCrmLinkLeadOrder(leadId, v);
      if (!alive.current) return;
      setOrderNo("");
      setFormOpen(false);
      setCands(null);
      await load();
      onChanged?.();
    } catch (e) {
      // 409 ORDER_LINKED_ELSEWHERE → "Already linked to LD-…"; 404 → order not found; etc.
      if (alive.current) setActErr(errText(e, "Could not link the order."));
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const unlink = async (o: CrmLeadOrder) => {
    if (busy) return;
    const ok = confirm(
      `Unlink order ${o.orderRef} from this lead?\n\nIt stops counting toward this lead's revenue and the auto-matcher won't link it again. You can link it by hand later.`
    );
    if (!ok) return;
    setBusy(`unlink:${o.orderId}`);
    setActErr(null);
    try {
      await api.adminCrmUnlinkLeadOrder(leadId, o.orderId);
      if (!alive.current) return;
      setCands(null);
      await load();
      onChanged?.();
    } catch (e) {
      if (alive.current) setActErr(errText(e, "Could not unlink the order."));
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const rows = data?.data ?? [];
  const t = data?.totals;
  const byKind = t?.byKind ?? { order: 0, oms: 0, declared: 0 };
  const actual = (Number(byKind.order) || 0) + (Number(byKind.oms) || 0);
  const pending = Number(t?.pending) || 0;
  const declared = Number(byKind.declared) || 0;
  // totals.orders counts only orders that count as sales; the list shows every linked order
  // (incl. void ones and ones tagged to an OMS job) — say so when the two differ.
  const orderCount = Number(t?.orders) || 0;
  const countDiffers = orderCount < rows.length;
  const countText = countDiffers
    ? `${orderCount} of ${rows.length} linked ${rows.length === 1 ? "order" : "orders"} counted`
    : `${orderCount} ${orderCount === 1 ? "order" : "orders"}`;
  const showTotals = rows.length > 0 || actual > 0 || pending > 0;

  return (
    <div className="crm-lnk">
      <div className="crm-sec-title crm-lnk-head">
        <span>🛒 Storefront Orders</span>
        {canEdit && data && !formOpen && (
          <button type="button" className="crm-btn ghost sm crm-lnk-addbtn" onClick={openForm}>＋ Link order</button>
        )}
      </div>

      {loadErr ? (
        <div className="crm-err crm-lnk-errrow">
          <span>{loadErr}</span>
          <button type="button" className="crm-btn ghost sm" onClick={() => void load()}>Retry</button>
        </div>
      ) : !data ? (
        <span className="crm-muted sm">Loading orders…</span>
      ) : (
        <>
          {showTotals && (
            <div className="crm-lnk-totals">
              <b>Actual revenue {rm2(actual)}</b> ·{" "}
              <span
                className={countDiffers ? "crm-lnk-count" : undefined}
                title={countDiffers ? "Cancelled / refunded orders and orders tagged to an OMS job are listed but not counted as sales." : undefined}
              >
                {countText}
              </span>
              {pending > 0 && <span className="crm-lnk-pending"> (+{rm2(pending)} awaiting confirmation)</span>}
              {byKind.oms > 0 && <span> · OMS {rm2(byKind.oms)}</span>}
            </div>
          )}
          {declared > 0 && (
            <div className="crm-muted sm crm-lnk-declared">Declared won amount {rm2(declared)} — not yet backed by an order or OMS job.</div>
          )}

          {rows.length === 0 ? (
            <p className="crm-muted sm crm-lnk-empty">No storefront orders matched yet — orders are matched automatically by the customer&apos;s phone number.</p>
          ) : (
            <div className="crm-devices">
              {rows.map((o) => {
                const meta = stateMeta(o.state);
                const isVoid = o.state === "void";
                const srcTip = o.matchSource === "manual"
                  ? `Linked by hand${o.linkedByName ? ` by ${o.linkedByName}` : ""}`
                  : `Matched automatically${o.matchPhone ? ` by phone ${fmtPhone(o.matchPhone)}` : " by phone"}`;
                return (
                  <div key={o.id} className={`crm-device crm-lnk-row${isVoid ? " is-void" : ""}`}>
                    <div className="crm-lnk-main">
                      <div className="crm-lnk-line">
                        <span className="crm-mono crm-lnk-ref">#{o.orderRef}</span>
                        <span className={`crm-badge crm-badge-${meta.cls}`} title={meta.tip}>{meta.label}</span>
                      </div>
                      <div className="crm-lnk-line crm-muted sm">
                        <span>{fmtDay(o.orderDate)}</span>
                        <span className="crm-lnk-src" title={srcTip}>{o.matchSource === "manual" ? "manual" : "auto"}</span>
                        {o.omsNo && (
                          <span className="crm-lnk-oms" title={`Tagged to OMS job ${o.omsNo} — counted as that job's cost, not as a sale`}>OMS {o.omsNo}</span>
                        )}
                        {o.ownerName && <span className="crm-lnk-clip" title="Credited salesperson">{o.ownerName}</span>}
                      </div>
                    </div>
                    <div className="crm-lnk-side">
                      <span className={`crm-mono crm-lnk-val${isVoid ? " is-void" : ""}`}>{rm2(o.value)}</span>
                      {canEdit && (
                        <button
                          type="button"
                          className="crm-btn ghost sm crm-lnk-x"
                          title={`Unlink order ${o.orderRef}`}
                          aria-label={`Unlink order ${o.orderRef}`}
                          disabled={busy !== null}
                          onClick={() => void unlink(o)}
                        >
                          {busy === `unlink:${o.orderId}` ? "…" : "✕"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {canEdit && formOpen && (
            <div className="crm-lnk-form" onKeyDown={(e) => { if (e.key === "Escape") closeForm(); }}>
              <form className="crm-lnk-inputrow" onSubmit={(e) => { e.preventDefault(); void link(orderNo, "link"); }}>
                <input
                  className="crm-search crm-lnk-input"
                  placeholder="Order no."
                  aria-label="Order number"
                  value={orderNo}
                  maxLength={64}
                  autoFocus
                  onChange={(e) => { setOrderNo(e.target.value); if (actErr) setActErr(null); }}
                />
                <button type="submit" className="crm-btn primary sm" disabled={!orderNo.trim() || busy !== null}>{busy === "link" ? "Linking…" : "Link"}</button>
                <button type="button" className="crm-btn ghost sm" onClick={closeForm} disabled={busy !== null}>Cancel</button>
              </form>
              {actErr && <div className="crm-err crm-lnk-err">{actErr}</div>}

              <div className="crm-lnk-sugh">Suggestions</div>
              {candErr ? (
                <div className="crm-err crm-lnk-errrow">
                  <span>{candErr}</span>
                  <button type="button" className="crm-btn ghost sm" onClick={() => void loadCands()}>Retry</button>
                </div>
              ) : !cands ? (
                <span className="crm-muted sm">Looking for orders with this lead&apos;s phone number…</span>
              ) : cands.phones && cands.phones.length === 0 ? (
                <span className="crm-muted sm">This lead has no phone number, so there are no suggestions — link by order no.</span>
              ) : cands.data.length === 0 ? (
                <span className="crm-muted sm">
                  No other orders use {cands.phones && cands.phones.length ? cands.phones.map(fmtPhone).join(" / ") : "this lead's phone"} — link by order no.
                </span>
              ) : (
                <div className="crm-devices">
                  {cands.data.map((c) => {
                    const meta = stateMeta(c.state);
                    const isVoid = c.state === "void";
                    return (
                      <div key={c.orderId} className={`crm-device crm-lnk-row${isVoid ? " is-void" : ""}`}>
                        <div className="crm-lnk-main">
                          <div className="crm-lnk-line">
                            <span className="crm-mono crm-lnk-ref">#{c.orderRef}</span>
                            <span className="crm-muted sm">{fmtDay(c.orderDate)}</span>
                            {c.state !== "confirmed" && <span className={`crm-badge crm-badge-${meta.cls}`} title={meta.tip}>{meta.label}</span>}
                          </div>
                          <div className="crm-muted sm crm-lnk-reason">
                            {c.customerName ? `${c.customerName} · ` : ""}{c.reason}
                          </div>
                          {c.linkedLeadNo && <div className="crm-lnk-elsewhere">Already linked to {c.linkedLeadNo}</div>}
                        </div>
                        <div className="crm-lnk-side">
                          <span className={`crm-mono crm-lnk-val${isVoid ? " is-void" : ""}`}>{rm2(c.value)}</span>
                          {!c.linkedLeadNo && (
                            <button
                              type="button"
                              className="crm-btn ghost sm crm-lnk-x"
                              disabled={busy !== null}
                              onClick={() => void link(c.orderRef, `cand:${c.orderId}`)}
                            >
                              {busy === `cand:${c.orderId}` ? "…" : "Link"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {!formOpen && actErr && <div className="crm-err crm-lnk-err">{actErr}</div>}
        </>
      )}
      <style>{LNK_CSS}</style>
    </div>
  );
}

// Overrides are written with two classes (e.g. .crm-btn.crm-lnk-x) so they beat the shared
// two-class rules such as .crm-btn.sm regardless of stylesheet order.
const LNK_CSS = `
.crm-lnk-head{display:flex;justify-content:space-between;align-items:center;gap:8px;}
.crm-btn.crm-lnk-addbtn{padding:2px 9px;font-size:11px;text-transform:none;letter-spacing:0;}
.crm-lnk-totals{font-size:12.5px;line-height:1.5;margin:0 0 8px;}
.crm-lnk-totals b{font-weight:800;}
.crm-lnk-pending{color:#fcd34d;}
.crm-lnk-count{cursor:help;border-bottom:1px dotted var(--muted);}
.crm-lnk-declared{margin:-4px 0 8px;line-height:1.45;}
.crm-lnk-empty{margin:0;line-height:1.5;}
.crm-device.crm-lnk-row{align-items:flex-start;}
.crm-lnk-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;}
.crm-lnk-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;}
.crm-lnk-ref{word-break:break-all;}
.crm-lnk-src{border:1px solid var(--line-soft);border-radius:5px;padding:0 6px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.3px;cursor:help;}
.crm-lnk-oms{cursor:help;white-space:nowrap;}
.crm-lnk-clip{max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.crm-lnk-side{display:flex;align-items:center;gap:6px;flex-shrink:0;}
.crm-lnk-val{white-space:nowrap;}
.crm-lnk-val.is-void{text-decoration:line-through;color:var(--muted);font-weight:600;}
.crm-lnk-row.is-void .crm-lnk-ref{color:var(--muted);}
.crm-btn.crm-lnk-x{padding:2px 8px;}
.crm-lnk-form{background:var(--panel-strong);border:1px solid var(--line-soft);border-radius:10px;padding:9px;margin-top:8px;display:flex;flex-direction:column;gap:8px;}
.crm-lnk-form .crm-device{background:var(--panel);}
.crm-lnk-inputrow{display:flex;gap:6px;flex-wrap:wrap;align-items:center;}
.crm-search.crm-lnk-input{flex:1 1 130px;min-width:0;width:auto;padding:7px 10px;}
.crm-lnk-sugh{font-size:10.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.4px;}
.crm-lnk-reason{line-height:1.4;word-break:break-word;}
.crm-lnk-elsewhere{font-size:11px;font-weight:700;color:#fcd34d;}
.crm-err.crm-lnk-err{margin-top:6px;}
.crm-err.crm-lnk-errrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:0;}
`;
