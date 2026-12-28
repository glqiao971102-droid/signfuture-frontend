"use client";

import { NotifySettingsSection } from "./AdminCrmNotifySettings";
import { AiSettingsSection } from "./AdminCrmAiSettings";
import { DealSettingsSection } from "./AdminCrmDealSettings";
import { KnownContactsSection } from "./AdminCrmKnownContactsSettings";
import { SourceRulesSection } from "./AdminCrmSourceSettings";

/**
 * CRM Settings (view=settings) — SUPER ADMIN ONLY (the tab is hidden for everyone else and
 * every /admin/crm/settings/* endpoint re-checks super-admin on the server).
 * Five independent sections, each owned by its feature:
 *   🔔 Owner Alerts (#3)   🤖 Claude AI (#5)   🧭 Lead Source Detection   👥 Existing Contacts   🔗 Deal Matching (#4)
 * Secrets (API keys / bot tokens) are never entered here — only in the server .env.
 */
export default function SettingsPanel() {
  return (
    // minmax(0,1fr): the single track must not grow to its widest child (the Recent-alerts table),
    // or every card stretches and the whole page scrolls sideways on tablets / phones.
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 18 }}>
      <div className="crm-note"><span>🔒</span><span>Super-admin only. API keys and bot tokens are never stored or shown here — they live only in the server&apos;s <code>.env</code>. Each section shows whether its key is configured.</span></div>
      <NotifySettingsSection />
      <AiSettingsSection />
      <SourceRulesSection />
      <KnownContactsSection />
      <DealSettingsSection />
    </div>
  );
}
