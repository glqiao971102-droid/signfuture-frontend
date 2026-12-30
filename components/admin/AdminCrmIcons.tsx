/** Line icons of the CRM Inbox (drawn at the size of the text around them; decorative, so hidden from screen readers). */
const PATHS = {
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  phone: <path fill="currentColor" stroke="none" d="M6.6 10.8a15.3 15.3 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1z" />,
  whatsapp: <><path d="M3.5 20.5 4.8 16A8.6 8.6 0 1 1 8 19.2z" /><path fill="currentColor" stroke="none" d="M9.2 7.6c.3 0 .5 0 .7.5l.6 1.4c.1.3 0 .5-.1.7l-.5.6c-.1.2-.2.3 0 .6a6 6 0 0 0 2.7 2.4c.3.1.5.1.6-.1l.7-.8c.2-.2.4-.2.6-.1l1.4.7c.3.1.4.3.4.5 0 1-.8 1.8-1.9 1.9-.9 0-2.6-.5-4.3-2.1-1.6-1.5-2.4-3.1-2.4-4.2 0-1 .7-1.9 1.5-2z" /></>,
  dots: <g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></g>,
  sliders: <><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h9M17 18h3" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="15" cy="18" r="2" /></>,
  funnel: <path d="M3.5 4.5h17l-6.7 8v6.2l-3.6 1.8v-8z" />,
  alert: <><path d="M12 3.8 2.8 19.8h18.4z" /><path d="M12 10v4.4M12 17.2v.1" /></>,
  note: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 12.5h8M8 16h4" /></>,
  image: <><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="m4 17 5-5 4 4 3-3 4 4" /><circle cx="15.5" cy="9" r="1.3" /></>,
  video: <><rect x="3" y="6" width="12.5" height="12" rx="2" /><path d="m15.5 11 5.5-3.5v9L15.5 13" /></>,
  file: <><path d="M6 3h8l4.5 4.5V21H6z" /><path d="M14 3v5h4.5" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  sparkle: <path fill="currentColor" d="M10 5.5 11.7 11 17 12.7 11.7 14.4 10 20l-1.7-5.6L3 12.7 8.3 11zM18.5 3l.8 2.4 2.2.8-2.2.8-.8 2.4-.8-2.4-2.2-.8 2.2-.8z" strokeWidth=".6" />,
  card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 9.5h6M7 13h4M16.5 9.5h.5M15 13h2" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3 2" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  send: <path d="M21 3.5 3 10.7l7 2.8 2.8 7zM10 13.5 21 3.5" />,
  chevron: <path d="m6 9.5 6 6 6-6" />,
  refresh: <><path d="M20 11.5a8 8 0 1 0-2.4 5.8" /><path d="M20.5 5.5v6h-6" /></>,
  back: <path d="M19 12H5M11 5.5 4.5 12l6.5 6.5" />,
  user: <><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20c.8-4 3.8-6 7.5-6s6.7 2 7.5 6" /></>,
  wallet: <><path d="M4 7.5V18a2 2 0 0 0 2 2h14V9H5.5A1.5 1.5 0 0 1 5.5 6H18" /><path d="M16.5 14.5h.1" /></>,
  tasks: <><rect x="4" y="4" width="16" height="16" rx="2.5" /><path d="m8 12.3 2.7 2.7L16 9.5" /></>,
  briefcase: <><rect x="3" y="7.5" width="18" height="12" rx="2" /><path d="M9 7.5V5h6v2.5M3 12.5h18" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  play: <path fill="currentColor" stroke="none" d="M8 5.5v13l11-6.5z" />,
  pause: <path fill="currentColor" stroke="none" d="M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8v.1" /></>,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flex: "0 0 auto" }}>
      {PATHS[name]}
    </svg>
  );
}
