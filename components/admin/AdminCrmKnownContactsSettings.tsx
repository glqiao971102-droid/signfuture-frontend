"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type CrmKnownContactsInfo, type CrmKnownImportResult } from "@/lib/api";

/**
 * Existing contacts (a section of the super-admin CRM Settings view). Only a completely new number becomes a lead;
 * a number we already know stays in the Inbox only. We know it from our own records, from a person who marked it, or
 * from the owner's phone contacts imported here.
 * An import never takes anyone out of Leads: current leads that are in the list are shown, and a person decides.
 * Every /admin/crm/settings/* endpoint re-checks super-admin on the server (403 SUPER_ADMIN_ONLY).
 */

type Counts = CrmKnownContactsInfo["counts"];
type Limits = CrmKnownContactsInfo["limits"];
type Msg = { ok: boolean; text: string };

const FALLBACK_LIMITS: Limits = { maxMb: 20, maxNumbers: 20000 };

/** Sure → never a lead. */
const SURE: { key: keyof Counts; text: string }[] = [
  { key: "orders", text: "Has ordered on this website" },
  { key: "oldOrders", text: "Ordered on the old website" },
  { key: "installations", text: "Is on an installation job" },
  { key: "imported", text: "Is in the contact list you import below" },
  { key: "marked", text: "Was marked “Existing contact” by one of us" },
];
/** Only a hint → no lead either, but the Inbox asks a person. */
const UNSURE: { key: keyof Counts; text: string }[] = [
  { key: "accounts", text: "Has a website account but no order yet" },
  { key: "staffFirst", text: "We messaged the number before it messaged us" },
];

const num = (n: number | null | undefined) => (Number(n) || 0).toLocaleString("en-MY");
const count = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
const dateTime = (iso: string) => new Date(iso).toLocaleString("en-MY", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

const errText = (e: unknown, fallback: string) => {
  if (!(e instanceof ApiError)) return fallback;
  if (e.status === 403) return "Super admin only.";
  if (e.status === 413) return "That file is too big for the server. Export the contacts as CSV (without photos), or paste the numbers.";
  return e.message || fallback;
};

export function KnownContactsSection() {
  const [info, setInfo] = useState<CrmKnownContactsInfo | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"file" | "text" | "clear" | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [result, setResult] = useState<CrmKnownImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async (first: boolean) => {
    if (first) setLoadErr(null);
    try {
      const r = await api.adminCrmKnownContacts();
      if (alive.current) setInfo(r);
    } catch (e) {
      if (!alive.current || !first) return; // a failed refresh keeps the last numbers
      if (e instanceof ApiError && e.status === 403) setForbidden(true);
      else setLoadErr(e instanceof ApiError && e.status === 404 ? "Not available on this server yet." : errText(e, "Could not load the existing contacts."));
    }
  }, []);
  useEffect(() => { void load(true); }, [load]);

  const limits = info?.limits ?? FALLBACK_LIMITS;

  const run = async (what: "file" | "text", input: File | string) => {
    if (busy) return;
    setBusy(what); setMsg(null); setResult(null);
    try {
      const r = await api.adminCrmImportKnownContacts(input);
      if (!alive.current) return;
      setResult(r);
      if (what === "text") setText("");
      await load(false);
    } catch (e) {
      if (alive.current) setMsg({ ok: false, text: errText(e, "Could not import the contacts — please try again.") });
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // so the same file can be picked again
    if (!f) return;
    let bad: string | null = null;
    if (!/\.(vcf|csv|txt)$/i.test(f.name)) bad = "Please choose a .vcf, .csv or .txt file. (Excel file? Save it as CSV first.)";
    else if (f.size > limits.maxMb * 1024 * 1024) bad = `That file is ${Math.ceil(f.size / 1024 / 1024)} MB — the limit is ${limits.maxMb} MB. Export the contacts as CSV (without photos), or in two parts.`;
    if (bad) { setResult(null); setMsg({ ok: false, text: bad }); return; }
    void run("file", f);
  };

  const imported = info?.counts.imported ?? 0;
  const clear = async () => {
    if (busy) return;
    if (!confirm(`Clear the imported contact list (${count(imported, "number", "numbers")})?\n\nThe next message from one of these numbers can then become a lead again. Customers who have ordered and contacts marked by hand stay known, and chats already in the Inbox don't change.`)) return;
    setBusy("clear"); setMsg(null); setResult(null);
    try {
      const r = await api.adminCrmClearImportedContacts();
      if (!alive.current) return;
      setMsg({ ok: true, text: `Cleared — ${count(r.removed, "number", "numbers")} removed from the imported list.` });
      await load(false);
    } catch (e) {
      if (alive.current) setMsg({ ok: false, text: errText(e, "Could not clear the list.") });
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const header = (
    <div className="crm-ov-card-h">
      <span>👥 Existing contacts (kept out of Leads)</span>
    </div>
  );

  if (forbidden) {
    return (
      <section className="crm-ov-card crm-kcs">
        {header}
        <span className="crm-muted sm">Super admin only.</span>
      </section>
    );
  }
  if (loadErr) {
    return (
      <section className="crm-ov-card crm-kcs">
        {header}
        <div className="crm-err crm-kcs-errrow">
          <span>{loadErr}</span>
          <button type="button" className="crm-btn ghost sm" onClick={() => void load(true)}>Retry</button>
        </div>
        <style>{KCS_CSS}</style>
      </section>
    );
  }
  if (!info) {
    return (
      <section className="crm-ov-card crm-kcs">
        {header}
        <span className="crm-muted sm">Loading…</span>
      </section>
    );
  }

  const rule = ({ key, text: t }: { key: keyof Counts; text: string }) => (
    <li key={key}><span>{t}</span><b>{num(info.counts[key])}</b></li>
  );
  const matching = result?.matchingLeads ?? [];

  return (
    <section className="crm-ov-card crm-kcs">
      {header}
      <p className="crm-kcs-p">
        Only completely new enquiries go into Leads. When a number we already know messages us, the chat shows in the Inbox as an
        existing contact and no lead is made. Anyone can still be put in Leads there with one click.
      </p>

      <div className="crm-kcs-h"><b>We know a number when it…</b><span className="crm-muted sm">numbers</span></div>
      <ul className="crm-kcs-rules">{SURE.map(rule)}</ul>
      <div className="crm-kcs-h"><b>Not sure → the Inbox asks “To check”</b></div>
      <ul className="crm-kcs-rules">
        {UNSURE.map(rule)}
        <li><span>None of these, and the first messages carry on with something (“is my order ready?”, “deposit paid”) or don’t say what they want (“Hi”, a photo, a voice note, a file)</span></li>
      </ul>
      <p className="crm-muted sm crm-kcs-p">
        A reply to a message from before this CRM, or an OMS job with that number, also counts as known. A “not sure” number that
        comes from a Facebook or Google ad does become a lead, and so does someone who only said “Hi”, if they ask for something new within a
        week. The words can be misread, so do look at the chats “To check”. Nobody is ever taken out of Leads automatically, and no
        message is ever sent.
      </p>

      <div className="crm-kcs-imp">
        <b>Import your phone contacts</b>
        <p className="crm-muted sm crm-kcs-p">
          Old customers who are only in your phone still look new to us. Export the contacts of the phone that runs the company
          WhatsApp and upload the file here. A customer list saved as CSV works too. Only the numbers are saved, not the names.
        </p>
        <p className="crm-muted sm crm-kcs-p">
          People who wrote to you but were never saved as a contact are not in that file: if their next message asks for a price, it still makes a lead.
          Press “Existing contact — remove from Leads” once and they stay out.
        </p>
        <ul className="crm-kcs-how">
          <li><b>Android</b> — Contacts app → Fix &amp; manage (or Settings) → Export to file (.vcf)</li>
          <li><b>iPhone</b> — iCloud.com → Contacts → select all → Export vCard</li>
          <li><b>Google Contacts</b> — contacts.google.com → Export → CSV or vCard</li>
        </ul>
        <div className="crm-kcs-actions">
          <input ref={fileRef} type="file" hidden accept=".vcf,.csv,.txt,text/vcard,text/x-vcard,text/csv,text/plain" onChange={onFile} />
          <button type="button" className="crm-btn primary sm" onClick={() => fileRef.current?.click()} disabled={busy !== null}>{busy === "file" ? "Importing…" : "⤒ Upload contact file"}</button>
          <span className="crm-muted sm">.vcf, .csv or .txt — up to {limits.maxMb} MB, {num(limits.maxNumbers)} numbers</span>
        </div>
        <label className="crm-field crm-kcs-paste">
          <span>…or paste numbers (one per line)</span>
          <textarea value={text} disabled={busy !== null} onChange={(e) => { setText(e.target.value); setMsg(null); }} placeholder={"012-345 6789\n+60 16-777 8888"} />
        </label>
        <button type="button" className="crm-btn ghost sm" onClick={() => void run("text", text)} disabled={busy !== null || !text.trim()}>{busy === "text" ? "Adding…" : "Add these numbers"}</button>
      </div>

      {msg && <div className={`crm-kcs-msg${msg.ok ? " is-ok" : " is-bad"}`}>{msg.text}</div>}
      {result && (
        <div className="crm-kcs-result">
          <div className="crm-kcs-msg is-ok">
            ✓ {count(result.added, "number", "numbers")} added
            {result.already > 0 && ` · ${num(result.already)} already in the list`}
            {result.invalid > 0 && ` · ${num(result.invalid)} skipped (not a full phone number)`}
          </div>
          {result.confirmed > 0 && <div className="crm-kcs-line">{count(result.confirmed, "chat", "chats")} that {result.confirmed === 1 ? "was" : "were"} “To check” in the Inbox {result.confirmed === 1 ? "is" : "are"} now marked as existing.</div>}
          {matching.length === 0 ? (
            <div className="crm-muted sm">None of your current leads is in this list.</div>
          ) : (
            <>
              <div className="crm-kcs-line">
                <b>{count(result.matchingCount, "current lead is", "current leads are")} in this list.</b> Nothing was removed. Open each one — if it is
                not a new enquiry, press “Existing contact — remove from Leads”.
              </div>
              <div className="crm-kcs-leads">
                {matching.map((l) => (
                  <a key={l.id} className="crm-device" href={`/admin/crm?view=leads&lead=${l.id}`} target="_blank" rel="noreferrer" title="Open this lead in a new tab">
                    <span className="crm-kcs-lead">{l.customerName}<span className="crm-muted sm">{l.leadNo}{l.customerPhone ? ` · ${l.customerPhone}` : ""}</span></span>
                    <span className="crm-kcs-open">Open ↗</span>
                  </a>
                ))}
              </div>
              {result.matchingCount > matching.length && <div className="crm-muted sm">Showing the first {matching.length}. Import the same file again later to see the rest.</div>}
            </>
          )}
        </div>
      )}

      <div className="crm-kcs-actions crm-kcs-foot">
        <span className="crm-muted sm">
          {info.lastImport?.at ? `Last import ${dateTime(info.lastImport.at)}${info.lastImport.by ? ` by ${info.lastImport.by}` : ""}.` : "No contacts imported yet."}
        </span>
        {imported > 0 && <button type="button" className="crm-btn ghost sm" onClick={() => void clear()} disabled={busy !== null}>{busy === "clear" ? "Clearing…" : `Clear the imported list (${num(imported)})`}</button>}
      </div>
      <style>{KCS_CSS}</style>
    </section>
  );
}

const KCS_CSS = `
.crm-kcs-p{margin:0 0 12px;font-size:12.5px;line-height:1.55;}
.crm-kcs-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font-size:12.5px;}
.crm-kcs-rules{list-style:none;margin:2px 0 12px;padding:0;font-size:12.5px;line-height:1.45;}
.crm-kcs-rules li{display:flex;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px solid var(--line-soft);}
.crm-kcs-rules b{font-weight:800;font-variant-numeric:tabular-nums;}
.crm-kcs-imp{padding-top:14px;border-top:1px solid var(--line-soft);font-size:13px;}
.crm-kcs-imp .crm-kcs-p{margin:4px 0 8px;}
.crm-kcs-how{margin:0 0 12px;padding-left:18px;font-size:12px;line-height:1.6;}
.crm-kcs-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
.crm-field.crm-kcs-paste{margin:14px 0 8px;}
.crm-kcs-msg{font-size:12.5px;font-weight:600;line-height:1.45;margin-top:12px;}
.crm-kcs-msg.is-ok{color:#6ee7b7;}
.crm-kcs-msg.is-bad{color:#fda4af;}
.crm-kcs-result{display:flex;flex-direction:column;gap:7px;}
.crm-kcs-line{font-size:12.5px;line-height:1.5;}
.crm-kcs-leads{display:flex;flex-direction:column;gap:6px;max-height:280px;overflow-y:auto;}
.crm-kcs-leads .crm-device{color:inherit;text-decoration:none;flex-wrap:wrap;}
.crm-kcs-leads .crm-device:hover{border-color:var(--cyan);}
.crm-kcs-lead{flex:1 1 150px;display:flex;flex-direction:column;min-width:0;overflow-wrap:anywhere;}
.crm-kcs-open{flex:0 0 auto;color:var(--cyan);font-weight:600;font-size:12px;}
.crm-kcs-foot{justify-content:space-between;margin-top:16px;padding-top:12px;border-top:1px solid var(--line-soft);}
.crm-err.crm-kcs-errrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:0;}
`;
