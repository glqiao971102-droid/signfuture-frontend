"use client";

import { useEffect, useMemo, useState } from "react";
import { api, type NativeOrderRow } from "@/lib/api";

/**
 * The member's real orders — the NATIVE orders placed through this site's
 * checkout (the ones the customer actually submits). Statuses mirror the
 * backend ORDER_STATUSES.
 */
const STATUS_META: Record<string, { label: string; cls: string; pct: number }> = {
  pending_confirmation: { label: "Pending Confirmation", cls: "rs-pending-confirm", pct: 5 },
  on_hold: { label: "On Hold", cls: "rs-hold", pct: 5 },
  waiting: { label: "Waiting Order", cls: "rs-pending", pct: 10 },
  pending: { label: "Waiting Order", cls: "rs-pending", pct: 10 },
  check_file: { label: "Check File", cls: "rs-checkfile", pct: 20 },
  processing: { label: "Processing", cls: "rs-progress", pct: 35 },
  production: { label: "In Production", cls: "rs-progress", pct: 55 },
  ready: { label: "Available for Collection", cls: "rs-ready", pct: 80 },
  collection: { label: "Collected", cls: "rs-success", pct: 100 },
  delivery: { label: "Delivery Arranged", cls: "rs-progress", pct: 88 },
  shipped: { label: "Ready to Ship", cls: "rs-progress", pct: 88 },
  delivered: { label: "Shipped", cls: "rs-success", pct: 100 },
  completed: { label: "Completed", cls: "rs-success", pct: 100 },
  cancelled: { label: "Cancelled", cls: "rs-fail", pct: 0 },
  refunded: { label: "Refunded", cls: "rs-fail", pct: 0 },
  failed: { label: "Failed", cls: "rs-fail", pct: 0 },
};

// Chip order — only statuses that make sense as customer filters.
const STATUS_ORDER = [
  "pending_confirmation",
  "on_hold",
  "waiting",
  "check_file",
  "processing",
  "production",
  "ready",
  "collection",
  "delivery",
  "delivered",
  "completed",
  "cancelled",
];

/**
 * The full customer-facing status lifecycle, shown as an always-visible guide so
 * customers know exactly what every status means — independent of whether they
 * currently have any orders.
 */
const STATUS_GUIDE: { key: string; label: string; cls: string; desc: string }[] = [
  {
    key: "pending_confirmation",
    label: "Pending Confirmation",
    cls: "rs-pending-confirm",
    desc: "Express / special-request orders await our confirmation. Once approved they move to Processing; otherwise the order is cancelled and you'll be notified.",
  },
  {
    key: "waiting",
    label: "Waiting Order",
    cls: "rs-pending",
    desc: "Order received and queued — waiting to start.",
  },
  {
    key: "on_hold",
    label: "On Hold",
    cls: "rs-hold",
    desc: "Temporarily paused — e.g. awaiting artwork approval, payment, or stock.",
  },
  {
    key: "check_file",
    label: "Check File",
    cls: "rs-checkfile",
    desc: "We're checking your artwork and files before production starts.",
  },
  {
    key: "processing",
    label: "Processing",
    cls: "rs-progress",
    desc: "We're preparing your order for production.",
  },
  {
    key: "ready",
    label: "Available for Collection",
    cls: "rs-ready",
    desc: "Ready — you can collect it at our store.",
  },
  {
    key: "shipped",
    label: "Ready to Ship",
    cls: "rs-progress",
    desc: "Packed and ready to be shipped out.",
  },
  {
    key: "delivered",
    label: "Shipped",
    cls: "rs-success",
    desc: "Shipped out — on its way to you.",
  },
  {
    key: "collection",
    label: "Collected",
    cls: "rs-success",
    desc: "Picked up at our store.",
  },
  {
    key: "cancelled",
    label: "Cancelled",
    cls: "rs-fail",
    desc: "The order was cancelled.",
  },
];

const PER_PAGE = 10;

const money = (n: number) =>
  n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value.includes("T") ? value : value.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric" });
}

const meta = (s: string) => STATUS_META[s] ?? { label: s, cls: "rs-pending", pct: 10 };

// The order's overall status is DERIVED from its jobs — it is as far along as
// its least-advanced ACTIVE (non-cancelled) job. So once every job is
// Processing, the order shows Processing instead of the stale order-level
// "Waiting Order". Old orders whose lines carry no status fall back to o.status.
const PROGRESS: Record<string, number> = {
  pending_confirmation: 0, waiting: 1, pending: 1, on_hold: 1, processing: 2,
  production: 3, shipped: 4, delivery: 4, ready: 4, collection: 5, delivered: 5, completed: 5,
};
// The four milestone boxes shown per job. A job sits in exactly ONE box; that
// box shows the job's real status label, the others show a generic milestone
// label. cancelled/refunded/failed live in box 2 but render as a red stop.
const DEAD = ["cancelled", "refunded", "failed"];
const JOB_STEPS: { key: string; label: string; statuses: string[] }[] = [
  { key: "order", label: "Waiting Order", statuses: ["pending_confirmation", "waiting", "pending"] },
  { key: "processing", label: "Processing", statuses: ["processing", "on_hold", ...DEAD] },
  { key: "ready", label: "Available for Collection", statuses: ["ready", "shipped", "delivery"] },
  { key: "done", label: "Shipped", statuses: ["delivered", "collection", "completed"] },
];
function jobStepIndex(status: string): number {
  const i = JOB_STEPS.findIndex((s) => s.statuses.includes(status));
  return i < 0 ? 0 : i;
}
type StepHistory = { to: string; date: string | null }[];
// When was a milestone box reached? Use the newest history row whose target
// status falls in that box; the first box also falls back to the placed date.
function stepReachedAt(st: (typeof JOB_STEPS)[number], history: StepHistory, placed?: string | null): string | null {
  const hits = history.filter((h) => st.statuses.includes(h.to) && h.date);
  if (hits.length) return hits[hits.length - 1].date;
  if (st.key === "order") return placed ?? null;
  return null;
}
function fmtStepTime(v: string | null): string {
  if (!v) return "";
  const d = new Date(v.includes("T") ? v : v.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-MY", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: true,
  });
}
// Split the delivery note ("Courier: J&T · Tracking No: X · Contact: Y") into
// rows. Robust to any middot variant / newline used as the separator.
function parseDelivery(note: string): { label: string; value: string }[] {
  return note
    .split(new RegExp("\s*[\u00B7\u2022\u2219\u30FB]\s*|\n|;"))
    .map((s) => s.trim())
    .filter(Boolean)
    .map((piece) => {
      const idx = piece.indexOf(":");
      return idx === -1
        ? { label: "", value: piece }
        : { label: piece.slice(0, idx).trim(), value: piece.slice(idx + 1).trim() };
    });
}
function JobSteps({
  status,
  history = [],
  placed,
  delivery,
  photos = [],
  qcPhotos = [],
}: {
  status: string;
  history?: StepHistory;
  placed?: string | null;
  delivery?: string | null;
  photos?: { url: string; name?: string }[];
  qcPhotos?: { url: string; name?: string }[];
}) {
  // Which step's info panel is open (its key), or null. QC photos live on the
  // "ready" box (Available for Collection); delivery details + handover photos
  // live on the final "done" box (Shipped / Collected).
  const [openStep, setOpenStep] = useState<string | null>(null);
  const cur = jobStepIndex(status);
  const dead = DEAD.includes(status);
  const deliveryRows = delivery && delivery.trim() ? parseDelivery(delivery) : null;
  const photoList = Array.isArray(photos) ? photos : [];
  const qcList = Array.isArray(qcPhotos) ? qcPhotos : [];
  const hasHandoverInfo = !!deliveryRows || photoList.length > 0;
  const hasQcInfo = qcList.length > 0;
  return (
    <>
      <div className="job-steps">
        {JOB_STEPS.map((st, i) => {
          // Only reveal boxes up to the stage the job has actually reached; the
          // ones ahead stay blank until it gets there.
          if (i > cur) return <div key={st.key} className="job-step js-empty" aria-hidden />;
          const active = i === cur;
          // A completed box shows the status the job ACTUALLY passed through in
          // that box (from history) — e.g. "Out for Delivery" rather than the
          // generic "Available for Collection" — so the flow reflects reality
          // even after the job has moved on to Delivered.
          const boxStatus = active
            ? status
            : ([...history].reverse().find((h) => st.statuses.includes(h.to))?.to ?? null);
          const label = boxStatus ? meta(boxStatus).label : st.label;
          const cls = active ? (dead ? "js-fail" : "js-active") : "js-done";
          const when = fmtStepTime(stepReachedAt(st, history, placed));
          // QC photos toggle on the "ready" (Available for Collection) box;
          // delivery details + handover photos toggle on the final box.
          const isDoneBox = st.statuses.includes("delivered");
          const isReadyBox = st.key === "ready";
          const showToggleHere = (isDoneBox && hasHandoverInfo) || (isReadyBox && hasQcInfo);
          const toggleTitle = isReadyBox ? "View QC photos" : "View delivery details & photos";
          return (
            <div key={st.key} className={`job-step ${cls}`}>
              <span className="job-step-num">{active ? (dead ? "✕" : i + 1) : "✓"}</span>
              <span className="job-step-text">
                <span className="job-step-label">
                  {label}
                  {showToggleHere && (
                    <button
                      type="button"
                      className="job-step-info"
                      onClick={() => setOpenStep((v) => (v === st.key ? null : st.key))}
                      title={toggleTitle}
                      aria-label={toggleTitle}
                    >
                      <span className="job-step-info-icon">{isReadyBox ? "🔍" : "📦"}</span>
                      <span className="job-step-info-text">{openStep === st.key ? "Hide" : "View"}</span>
                    </button>
                  )}
                </span>
                {when && <span className="job-step-time">{when}</span>}
              </span>
            </div>
          );
        })}
      </div>
      {openStep === "ready" && hasQcInfo && (
        <div className="job-delivery">
          <div className="job-delivery-title">QC photos</div>
          <div className="job-photos">
            {qcList.map((p, i) => (
              <a key={i} href={p.url} target="_blank" rel="noreferrer" className="job-photo">
                <img src={p.url} alt={p.name || "QC photo"} loading="lazy" />
              </a>
            ))}
          </div>
        </div>
      )}
      {openStep !== null && openStep !== "ready" && hasHandoverInfo && (
        <div className="job-delivery">
          {deliveryRows && (
            <>
              <div className="job-delivery-title">Delivery details</div>
              {deliveryRows.map((r, i) => (
                <div key={i} className="job-delivery-row">
                  {r.label && <span className="job-delivery-label">{r.label}</span>}
                  <span className="job-delivery-value">{r.value}</span>
                </div>
              ))}
            </>
          )}
          {photoList.length > 0 && (
            <>
              <div className="job-delivery-title" style={{ marginTop: deliveryRows ? 10 : 0 }}>Handover photos</div>
              <div className="job-photos">
                {photoList.map((p, i) => (
                  <a key={i} href={p.url} target="_blank" rel="noreferrer" className="job-photo">
                    <img src={p.url} alt={p.name || "Handover photo"} loading="lazy" />
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
function deriveStatus(o: NativeOrderRow): string {
  const active = o.items.filter((l) => !["cancelled", "refunded", "failed"].includes(l.status ?? o.status));
  if (active.length === 0) return o.items.length > 0 ? "cancelled" : o.status;
  let best = active[0].status ?? o.status;
  for (const l of active) {
    const s = l.status ?? o.status;
    if ((PROGRESS[s] ?? 1) < (PROGRESS[best] ?? 1)) best = s;
  }
  return best;
}

export default function OrderStatusList() {
  const [orders, setOrders] = useState<NativeOrderRow[]>([]);
  const [status, setStatus] = useState<string | "All">("All");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<number | null>(null);
  // "unauthorized" when the viewer is not signed in to the backend (e.g. the
  // preview session). We never surface a raw error here — the status guide is
  // always shown, and the orders section just falls back to a gentle note.
  const [needsLogin, setNeedsLogin] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .myNativeOrders()
      .then((r) => {
        if (alive) {
          setOrders(r.data);
          setNeedsLogin(false);
        }
      })
      .catch((err) => {
        if (!alive) return;
        setOrders([]);
        const msg = err instanceof Error ? err.message : String(err);
        // Treat auth failures as "not signed in" rather than an error state.
        setNeedsLogin(/unauth|401|forbidden|sign|token/i.test(msg));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  // Which statuses the member actually has — only show those chips (+ All).
  const presentStatuses = useMemo(() => {
    const set = new Set(orders.map((o) => deriveStatus(o)));
    return STATUS_ORDER.filter((s) => set.has(s));
  }, [orders]);

  const filtered = useMemo(
    () => (status === "All" ? orders : orders.filter((o) => deriveStatus(o) === status)),
    [orders, status],
  );

  const lastPage = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const pageRows = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  function changeStatus(s: string | "All") {
    setStatus(s);
    setPage(1);
    setOpenId(null);
  }

  return (
    <>
      {/* Always-visible legend: every status the system uses, and what it means. */}
      <section className="acct-card">
        <div className="acct-card-head">
          <h2>Order Status Guide</h2>
          <span>What each status means — from order to collection or delivery</span>
        </div>
        <div className="status-guide">
          {STATUS_GUIDE.map((s) => (
            <span key={s.key} className={`rec-status ${s.cls} status-guide-chip`}>
              {s.label}
            </span>
          ))}
        </div>
      </section>

      <section className="acct-card order-flow">
        <div className="acct-card-head">
          <h2>Your Orders</h2>
          <span>
            {loading
              ? "Loading your orders…"
              : `${filtered.length.toLocaleString()} order${filtered.length === 1 ? "" : "s"}${
                  presentStatuses.length ? " · click a status to filter" : ""
                }`}
          </span>
        </div>
        {presentStatuses.length > 0 && (
          <div className="flow-chips">
            <button
              type="button"
              onClick={() => changeStatus("All")}
              className={`flow-chip rs-all${status === "All" ? " is-active" : ""}`}
            >
              All
            </button>
            {presentStatuses.map((s) => (
              <button
                type="button"
                key={s}
                onClick={() => changeStatus(s)}
                className={`flow-chip ${meta(s).cls}${status === s ? " is-active" : ""}`}
              >
                {meta(s).label}
              </button>
            ))}
          </div>
        )}
      </section>

      {loading && <div className="quote-empty">Loading orders…</div>}

      {!loading && filtered.length === 0 && (
        <div className="quote-empty">
          {needsLogin
            ? "Sign in to track your own orders here. The statuses above show every stage an order can go through."
            : status === "All"
              ? "You have no orders yet."
              : "No orders with this status."}
        </div>
      )}

      {!loading && pageRows.length > 0 && (
        <>
          <div className="rec-list">
            {pageRows.map((o) => {
              const os = deriveStatus(o);
              const m = meta(os);
              const cancelled = os === "cancelled" || os === "refunded" || os === "failed";
              return (
                <article key={o.id} className="rec-card">
                  <div className="rec-main">
                    <div className="rec-top">
                      <strong className="rec-ref">{o.ref || `#${o.id}`}</strong>
                      <span className={`rec-status ${m.cls}`}>{m.label}</span>
                    </div>
                    <span className="rec-date">{formatDate(o.date)}</span>
                    <p className="rec-desc">
                      {o.items.length} item{o.items.length === 1 ? "" : "s"}
                    </p>

                    {cancelled ? (
                      <p className="rec-need" style={{ color: "#ff6f8b" }}>
                        This order was {m.label.toLowerCase()}.
                      </p>
                    ) : (
                      <div className="rec-progress">
                        <div
                          className={`rec-progress-fill${m.pct === 100 ? " full" : ""}`}
                          style={{ width: `${m.pct}%` }}
                        />
                      </div>
                    )}

                    {openId === o.id && (
                      <div className="order-lines">
                        {o.items.map((l, k) => (
                          <div key={k} className="order-line order-line-job">
                            <div className="order-line-head">
                              <span className="order-line-name">
                                {o.items.length > 1 && (
                                  <strong className="job-no" style={{ marginRight: 8 }}>{o.ref}-{k + 1}</strong>
                                )}
                                {l.name}
                                {l.artworkUrl && (
                                  <>
                                    {" "}
                                    <a href={l.artworkUrl} target="_blank" rel="noreferrer" className="adm-edit-link">↓ Artwork</a>
                                  </>
                                )}
                              </span>
                              <span className="order-line-qty">×{l.qty}</span>
                              <span className="order-line-total">RM {money(l.total)}</span>
                            </div>
                            {Array.isArray(l.options) && l.options.length > 0 && (
                              <div
                                className="order-line-spec"
                                style={{ fontSize: 12, color: "#7c8aa0", margin: "2px 0 6px", lineHeight: 1.5 }}
                              >
                                {l.options.map((o, oi) => (
                                  <span key={oi} style={{ marginRight: 12 }}>
                                    <span style={{ color: "#9fb0c6" }}>{o.label}:</span> {o.value}
                                  </span>
                                ))}
                              </div>
                            )}
                            <JobSteps status={l.status ?? o.status} history={o.history} placed={o.date} delivery={l.deliveryNote} photos={l.handoverPhotos} qcPhotos={l.qcPhotos} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rec-side">
                    <span className="rec-amount">RM {money(o.total)}</span>
                    <button
                      type="button"
                      className="hero-btn ghost rec-btn"
                      onClick={() => setOpenId(openId === o.id ? null : o.id)}
                    >
                      {openId === o.id ? "Hide" : "Details"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {lastPage > 1 && (
            <div className="wallet-tx-pager">
              <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
                ← Prev
              </button>
              <span>Page {page} of {lastPage}</span>
              <button type="button" onClick={() => setPage((p) => Math.min(lastPage, p + 1))} disabled={page >= lastPage}>
                Next →
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
