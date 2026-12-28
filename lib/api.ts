/**
 * Client for the SignFuture AdonisJS backend.
 *
 * Auth is a bearer token issued by POST /api/v1/auth/login and kept in
 * localStorage, since the API lives on a different origin to this app.
 */

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "http://localhost:3333";

const TOKEN_KEY = "signfuture.token";

export type MemberTier = "Silver" | "Gold" | "Diamond";

export type MemberProfile = {
  id: number;
  login: string;
  email: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
  /** null for accounts with no membership role — a plain WordPress customer. */
  tier: MemberTier | null;
  /** The member's tier discount percentage (0 for Normal). */
  tierDiscount: number;
  /** Largest single top-up ever made (unlocks tiers). */
  largestTopup: number;
  /** True when the account is an admin (role or super-admin email). */
  isAdmin: boolean;
  /** True when the account is a Super Admin (full access + manage permissions). */
  isSuperAdmin?: boolean;
  /** Admin sections this account may access, as {section: 'view'|'edit'}
   *  (every section at 'edit' for super admins). */
  adminPermissions?: Record<string, "view" | "edit">;
  memberNo: string;
  registeredAt: string | null;
  roles: string[];
  wallet: { balance: number; currency: string };
  phone: string | null;
  billing: Record<string, string | null>;
  shipping: Record<string, string | null>;
  /** Company registration details shown on Edit Detail (locked once confirmed). */
  company: { regNo: string | null; tin: string | null; confirmed: boolean };
  /** Admin-locked tier held until a date (yyyy-MM-dd), overriding top-ups. */
  tierLock: { tier: string; until: string | null } | null;
  /** Lifetime order count and spend; null for members who never ordered. */
  stats: { orderCount: number; totalSpent: number } | null;
  /** This account's own referral code (admins only), else null. */
  referralCode: string | null;
  /** The admin user id that referred this member, else null. */
  referredBy: number | null;
  /** The member's upline (the agent they registered under). Admin view only. */
  upline?: { id: number; name: string; phone: string | null } | null;
  /** Trades the member selected at sign-up (may be empty). */
  professions: string[];
};

/** Partial member self-update (Edit Detail). Only provided fields are saved. */
export type ProfileUpdate = {
  email?: string;
  phone?: string;
  address?: string;
  postcode?: string;
  city?: string;
  state?: string;
  companyName?: string;
  companyRegNo?: string;
  companyTin?: string;
  companyConfirmed?: boolean;
  password?: string;
  /** The member's trades ("What do you do?"). */
  professions?: string[];
};

/** A reference file attached to a quotation request. */
export type QuotationFile = { url: string; name: string };

/** Payload to submit a quotation request (RFQ). */
export type QuotationInput = {
  category: string;
  title: string;
  quantity?: number;
  width?: number;
  height?: number;
  unit?: "in" | "ft" | "cm" | "mm" | "m";
  targetDate?: string;
  installation?: boolean;
  remark?: string;
  files?: QuotationFile[];
};

/** A member's submitted quotation request. */
export type QuotationRow = {
  id: number;
  category: string;
  title: string;
  quantity: number;
  width: number | null;
  height: number | null;
  unit: string | null;
  targetDate: string | null;
  installation: boolean;
  remark: string | null;
  files: QuotationFile[];
  /** Lead time promised at quote time (working days). */
  workingDays?: number | null;
  status: string;
  /** Tier prices once the admin has quoted (null until then). */
  prices?: { agent: number | null; silver: number | null; gold: number | null; diamond: number | null };
  quotedAt?: string | null;
  /** When the quote lapses (30 days after it was issued). */
  expiresAt?: string | null;
  /** True when a quoted request has passed its validity. */
  expired?: boolean;
  confirmedAt?: string | null;
  /** The native order ref (100xxx) created once the member confirmed. */
  orderRef?: string | null;
  createdAt: string | null;
};

/** Tier prices for a quotation (agent is the base; the rest are −5/6/8%). */
export type QuotationPrices = { agent: number; silver?: number; gold?: number; diamond?: number; workingDays?: number };

/** Admin view of a quotation request (adds the customer's contact details). */
export type AdminQuotationRow = QuotationRow & {
  userId: number;
  customer: string;
  email: string | null;
  phone: string | null;
};

/** Payload for an admin-created quotation (proactively quoting a customer). */
export type AdminQuotationInput = {
  userId: number;
  category: string;
  title: string;
  quantity?: number;
  width?: number;
  height?: number;
  unit?: "in" | "ft" | "cm" | "mm" | "m";
  targetDate?: string;
  installation?: boolean;
  remark?: string;
  files?: QuotationFile[];
  agent?: number;
  workingDays?: number;
};

/** Trades offered at registration (mirrors the backend PROFESSIONS list). */
export const PROFESSIONS = [
  "Offset Printing",
  "Digital Printing",
  "Inkjet Printing",
  "Signage Advertising",
  "Signboard Installation",
  "Graphic Design",
  "Packaging Printing",
  "Material Supplier",
  "Advertising Agency",
  "Exhibition",
] as const;

export type WalletTransaction = {
  id: number;
  type: "credit" | "debit";
  amount: number;
  balance: number;
  currency: string;
  details: string | null;
  date: string;
};

export type Paginated<T> = {
  data: T[];
  meta: {
    total: number;
    perPage: number;
    currentPage: number;
    lastPage: number;
  };
};

/** Orders use `page` where the wallet endpoint uses `currentPage`. */
export type PagedMeta = {
  total: number;
  page: number;
  perPage: number;
  lastPage: number;
};

/** Customer-facing stage, collapsed from the raw WooCommerce status. */
export type OrderStage =
  | "pending_confirmation"
  | "on_hold"
  | "pending"
  | "processing"
  | "production"
  | "ready"
  | "shipped"
  | "completed"
  | "cancelled";

export type OrderSummary = {
  id: number;
  status: string;
  statusLabel: string;
  stage: OrderStage;
  date: string;
  total: number;
  currency: string;
  itemCount: number;
  invoiceNumber: string | null;
  paymentMethod: string | null;
  shippingMethod: string | null;
};

/** A customer's native order (current checkout) with per-line submitted spec. */
export type AdminUserNativeOrder = {
  id: number;
  ref: string;
  status: string;
  statusLabel: string;
  date: string | null;
  total: number;
  currency: string;
  lines: {
    name: string;
    quantity: number;
    total: number;
    options: { label: string; value: string }[];
    artworkUrl: string | null;
    statusLabel: string;
  }[];
};

export type OrderLine = {
  id: number;
  name: string;
  type: string;
  quantity: number;
  total: number;
  subtotal: number;
  /** Configured options for this line (material, finishing, Width, Height…). */
  options: { label: string; value: string }[];
};

export type OrderDetail = OrderSummary & {
  lines: OrderLine[];
  shippingTotal: number;
  billing: Record<string, string | null>;
  shipping: Record<string, string | null>;
  paidAt: string | null;
};

export type PaymentProvider = "ipay88" | "stripe";

/**
 * How to hand the browser over to the gateway.
 *
 * iPay88 needs a real form POST to its entry page; Stripe hosts the checkout
 * and just needs a redirect. `submitToGateway` handles both.
 */
export type PaymentInitiation =
  | { provider: "ipay88"; refNo: string; action: string; fields: Record<string, string> }
  | { provider: "stripe"; refNo: string; redirectUrl: string };

export type PaymentStatus = {
  refNo: string;
  status: "pending" | "paid" | "failed";
  amount: number;
  currency: string;
  purpose: "topup" | "order";
  errDesc: string | null;
  settledAt: string | null;
};

export type InvoiceRow = {
  orderId: number;
  invoiceNumber: string | null;
  invoiceDate: string;
  total: number;
  currency: string;
  status: string;
  statusLabel: string;
};

/**
 * Resolves an image URL for display. Local-storage uploads come back as a
 * relative path ("/uploads/…") and are served by the backend, so prepend the
 * API base. Absolute URLs (S3 in production) are used as-is.
 */
export function resolveImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`;
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable (private mode) — session just won't persist */
  }
}

/** Thrown for any non-2xx response, carrying the backend's message. */
export class ApiError extends Error {
  status: number;
  /** Machine-readable code from the backend, e.g. "PASSWORD_RESET_REQUIRED". */
  code: string | null;
  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "ApiError";
  }
}

/**
 * Returned by login when the member has never set a password on this site —
 * every account migrated from WordPress starts in this state.
 */
export const PASSWORD_RESET_REQUIRED = "PASSWORD_RESET_REQUIRED";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    // fetch only rejects on network-level failures — the API being down, DNS,
    // or CORS. Surface that as something a user can act on.
    throw new ApiError(0, "Cannot reach the server. Is the backend running?");
  }

  const text = await res.text();
  const body = text ? safeJson(text) : null;

  if (!res.ok) {
    const message =
      body?.message ??
      body?.errors?.[0]?.message ??
      body?.error ??
      `Request failed (${res.status})`;
    throw new ApiError(res.status, message, body?.error ?? null);
  }

  return body as T;
}

function safeJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

type SessionResponse = {
  token: { type: string; value: string; expiresAt: string | null };
  user: MemberProfile;
};

// ==== CRM lead-capture core: types ====
export type CrmLinkedDevice = { name: string; platform: string; lastActive: string | null; status: string };
export type CrmNumber = {
  id: number; phoneNumber: string; displayName: string | null;
  assignedEmployeeId: number | null; assignedEmployeeName: string | null; department: string | null;
  connectionStatus: string; apiStatus: string; apiProvider: string | null;
  linkedDevices: CrmLinkedDevice[]; unansweredCount: number; avgResponseMinutes: number | null;
  lastSyncAt: string | null; active: boolean; notes: string | null;
  totalLeads: number; linkedOmsJobs: number; monthlyRevenue: number;
};
export type CrmEmployee = { id: number | null; name: string };
export type CrmNumberList = {
  data: CrmNumber[];
  summary: { total: number; connected: number; disconnected: number; integrated: number; unanswered: number; totalLeads: number };
  options: { connection: string[]; apiStatus: string[] };
  syncNote: string;
};
export type CrmNumberAssignmentRow = {
  id: number; action: string; employeeName: string | null; department: string | null;
  reason: string | null; previousEmployeeName: string | null; authorizedByName: string | null; at: string | null;
};
export type CrmNumberDetail = {
  data: CrmNumber;
  history: CrmNumberAssignmentRow[];
  leads: { id: number; leadNo: string; customerName: string; status: string; owner: string | null; linkedOmsNo: string | null }[];
  syncNote: string;
};
export type CrmLead = {
  id: number; leadNo: string; customerName: string; customerPhone: string | null; company: string | null;
  source: string | null; status: string; whatsappNumberId: number | null;
  originalOwnerId: number | null; originalOwnerName: string | null;
  currentOwnerId: number | null; currentOwnerName: string | null;
  assignedAt: string | null; lastContactAt: string | null; nextFollowupAt: string | null;
  estValue: number | null; linkedOmsNo: string | null; notes: string | null;
  grade?: string | null; campaignId?: number | null; wonAt?: string | null; wonAmount?: number | null;
  marketingConsent?: string; consentAt?: string | null; consentSource?: string | null;
  /** #6 — when / why the deal was lost (reason = a CrmLostReason key; null = unspecified). */
  lostAt?: string | null; lostReason?: string | null; lostNote?: string | null;
  /** #6 — furthest pipeline stage ever reached (new | contacted | quoted | negotiating | won). */
  furthestStatus?: string | null;
  createdAt?: string | null;
  /** How the source was detected ("Facebook ad · <headline>", "Google · pre-filled message"); null = set by a person / unknown. */
  sourceDetail?: string | null;
  /** The Facebook / Instagram ad or post the customer clicked from (http/https only). */
  sourceUrl?: string | null;
  /** false = not in Leads any more; inactiveReason says why: "existing" (someone we already knew) | "merged" (into another lead). */
  active?: boolean; inactiveReason?: string | null;
};
export type CrmLostReason = { key: string; label: string };
export type CrmLeadOptions = {
  statuses: { key: string; label: string }[]; sources: string[];
  numbers: { id: number; phoneNumber: string; owner: string | null }[]; employees: CrmEmployee[];
  lostReasons?: CrmLostReason[];
};
export type CrmLeadList = {
  data: CrmLead[]; summary: { total: number; byStatus: Record<string, number> }; options: CrmLeadOptions;
  /** ACTIVE leads in this view (same status / owner / number / search filters) whose source is still Unknown — the salesperson confirms it with the customer. */
  unknownSourceCount?: number;
  /** People taken OUT of Leads as existing contacts, under the same status / owner / number / search filters (list them with `removed`). */
  removedCount?: number;
};
export type CrmDuplicateCluster = { key: string; by: string; value: string | null; leads: { id: number; leadNo: string; customer: string; phone: string | null; owner: string | null; status: string; source: string | null; linkedOmsNo: string | null; createdAt: string | null }[] };
export type CrmDuplicateList = { data: CrmDuplicateCluster[]; count: number };
export type CrmLeadEvent = {
  id: number; type: string; from: string | null; to: string | null;
  previousOwnerName: string | null; newOwnerName: string | null; reason: string | null;
  authorizedByName: string | null; handoverNotes: string | null; actorName: string | null; at: string | null;
};
export type CrmLeadFile = { id: number; kind: string; name: string | null; url: string; at: string | null };
export type CrmLeadDetail = {
  data: CrmLead;
  number: { id: number; phoneNumber: string; owner: string | null } | null;
  conversationId?: number | null;
  jobs: { omsNo: string; customerName: string; sales: number; status: string; orderDate: string | null }[];
  files?: CrmLeadFile[];
  events: CrmLeadEvent[];
  tasks?: CrmTask[];
};
export type CrmSearchGroup = { type: string; label: string; view: string; items: { id: number | string; title: string; sub: string }[] };
export type CrmSearchResult = { groups: CrmSearchGroup[] };

// ---- CRM Phase 2: Mobile Inbox + tasks ----
/** Why a chat is not in Leads: we already knew the number (ordered before, imported contact, marked by a person…). */
export type CrmKnown = {
  /** marked | order | old_order | job | installation | imported | quoted — or, only a hint: account | staff_first. */
  reason: string; label: string; detail: string | null; at: string | null;
  /** true = not sure, a person has to say whether this is a new enquiry ("To check"). */
  needsCheck: boolean;
};
export type CrmConversationRow = {
  id: number; leadId: number | null; whatsappNumberId: number | null;
  customerName: string; customerPhone: string | null;
  assignedEmployeeId: number | null; assignedEmployeeName: string | null;
  status: string; lastMessageAt: string | null; lastMessagePreview: string | null;
  lastMessageDirection: string | null; unreadCount: number; leadStatus: string | null;
  ownerId: number | null; ownerName: string | null;
  /** Existing contact, kept out of Leads. null while there is an active lead; missing on a server without the feature. */
  known?: CrmKnown | null;
};
export type CrmInboxList = { data: CrmConversationRow[]; summary: { total: number; open: number; unread: number; toCheck?: number }; employees: CrmEmployee[] };
export type CrmChatAttachment = { name: string; url: string; type: string };
export type CrmChatMessage = {
  id: number; direction: string; body: string | null; attachments: CrmChatAttachment[];
  channel: string; senderType: string; senderEmployeeId: number | null; senderName: string | null;
  senderVerified: boolean; at: string | null;
  transcript?: string | null; transcriptStatus?: string | null; transcriptLang?: string | null;
  // ③ Deleted on WhatsApp — the text is retained, just tagged.
  isDeleted?: boolean; deletedAt?: string | null; deletedSource?: string | null;
  // Management Risk Monitor flags matched on this message (diversion, phone-excuse, off-system, …).
  riskFlags?: { category: string; label: string; severity: string }[];
  /** The Click-to-WhatsApp Facebook / Instagram ad or post this inbound message came from. */
  referral?: CrmWaReferral | null;
};
/** Meta Click-to-WhatsApp referral (server-sanitised: sourceUrl http/https; image / video / thumbnail URLs https on a Meta CDN only). */
export type CrmWaReferral = {
  sourceType: string | null; sourceId: string | null; sourceUrl: string | null;
  headline: string | null; body: string | null;
  mediaType: string | null; imageUrl: string | null; videoUrl: string | null; thumbnailUrl: string | null;
  ctwaClid: string | null;
};
export type CrmTask = {
  id: number; leadId: number | null; conversationId: number | null; title: string;
  dueDate: string | null; status: string; assignedEmployeeId: number | null;
  assignedEmployeeName: string | null; notes: string | null; completedAt: string | null;
  // ④ The lead/customer this task belongs to (resolved server-side).
  leadNo?: string | null; customerName?: string | null;
};
export type CrmThread = {
  data: CrmConversationRow;
  lead: {
    id: number; leadNo: string; status: string; source: string | null;
    sourceDetail?: string | null; sourceUrl?: string | null;
    currentOwnerName: string | null; estValue: number | null; nextFollowupAt: string | null;
  } | null;
  /** The chat's lead when it was taken out of Leads (`lead` is the ACTIVE one only). */
  removedLead?: { id: number; leadNo: string } | null;
  number: { id: number; phoneNumber: string } | null;
  messages: CrmChatMessage[];
  jobs: { omsNo: string; sales: number; status: string; orderDate: string | null }[];
  quotations: { id: number; title: string; category: string; status: string; price: number | null; orderRef: string | null; quotedAt: string | null }[];
  tasks: CrmTask[];
};
export type CrmTaskList = { data: CrmTask[]; employees: CrmEmployee[] };
/** Gupshup prepaid wallet (CRM Inbox header). configured=false → creds not in BE .env yet. */
export type CrmGupshupBalance = {
  configured: boolean;
  ok: boolean;
  balance: number | null;
  currency: string | null;
  overDraftLimit: number | null;
  fetchedAt: string | null;
  error: string | null;
};

export type CrmNotifications = {
  summary: { unreadConversations: number; openTasks: number; overdueTasks: number; dueToday: number; toCheck?: number };
  items: { kind: string; severity: string; title: string; detail: string | null; at: string | null; conversationId?: number; taskId?: number }[];
};

// ---- CRM Sales Audit (read-only analytics over stored chat history) ----
export type CrmSalesAuditAgent = {
  id: number | null; name: string;
  conversations: number; inbound: number; replies: number; waiting: number;
  avgFirstResponseMin: number | null; responseRatePct: number | null;
  leadsOwned: number; leadsWon: number;
};
export type CrmSalesAuditWaiting = {
  conversationId: number; customerName: string; salesperson: string;
  lastMessageAt: string | null; waitingHours: number | null; preview: string;
};
export type CrmSalesAudit = {
  period: { from: string | null; to: string | null; days: number; label: string };
  kpis: {
    conversations: number; waiting: number; inbound: number; outbound: number;
    avgFirstResponseMin: number | null; responseRatePct: number | null;
    newLeads: number; wonLeads: number; activeLeads: number;
  };
  salespeople: CrmSalesAuditAgent[];
  waitingList: CrmSalesAuditWaiting[];
  bySource: { source: string; count: number }[];
  byStatus: { status: string; count: number }[];
  generatedAt: string | null;
  note: string;
};

// ---- CRM Phase 3: AI Conversation Risk Monitoring ----
export type CrmRiskAlert = {
  id: number; alertNo: string; category: string; categoryLabel: string; severity: string; language: string | null;
  reviewStatus: string; reviewStatusLabel: string; customerName: string | null; whatsappNumber: string | null;
  whatsappNumberId: number | null; assignedEmployeeId: number | null; assignedEmployeeName: string | null;
  actualSenderName: string | null; actualSenderVerified: boolean; evidence: string | null; explanation: string | null;
  matchedTerms: string[]; conversationId: number | null; leadId: number | null; messageId: number | null;
  reviewedByName: string | null; reviewedAt: string | null; reviewNotes: string | null; at: string | null;
  /** #5 — what raised it: rule (keyword engine) | ai (Claude reviewer) | aggregate (pattern). */
  source?: "rule" | "ai" | "aggregate";
  /** #5 — AI second opinion: likely_real | uncertain | likely_false_positive (null = not AI-reviewed). */
  aiVerdict?: string | null; aiConfidence?: number | null; aiReason?: string | null;
  aiReviewedAt?: string | null; aiModel?: string | null;
};
export type CrmRiskList = {
  data: CrmRiskAlert[];
  summary: { total: number; pending: number; byCategory: Record<string, number>; bySeverity: Record<string, number>; byStatus: Record<string, number>; bySource?: Record<string, number> };
  categories: { key: string; label: string; severity: string; desc: string }[];
  severities: string[];
  statuses: { key: string; label: string }[];
  disclaimer: string;
  /** #5 — whether the AI reviewer is switched on and has an API key. */
  ai?: { enabled: boolean; configured: boolean };
};
export type CrmRiskDetail = {
  data: CrmRiskAlert;
  messages: { id: number; direction: string; body: string | null; channel: string; senderName: string | null; senderVerified: boolean; at: string | null; flagged: boolean }[];
  lead: { id: number; leadNo: string; status: string; owner: string | null } | null;
  disclaimer: string;
};

// ---- CRM Phase 4: Company Devices + Offboarding ----
export type CrmDevice = {
  id: number; deviceCode: string; deviceName: string; companyPhone: string | null; whatsappNumberId: number | null;
  assignedEmployeeId: number | null; assignedEmployeeName: string | null; department: string | null; deviceModel: string | null;
  assetStatus: string; registeredLinkedDevices: { name: string; platform: string; status: string }[];
  handoverDate: string | null; returnDate: string | null; accessRevoked: boolean; revokedAt: string | null; notes: string | null; active: boolean;
};
export type CrmDeviceList = {
  data: CrmDevice[];
  summary: { total: number; inUse: number; inStorage: number; revoked: number; unassigned: number };
  options: { assetStatus: string[] };
  note: string;
};
export type CrmDeviceOptions = { employees: CrmEmployee[]; numbers: { id: number; phoneNumber: string }[] };
export type CrmChecklistItem = { key: string; label: string; done: boolean; note: string | null; doneByName: string | null; doneAt: string | null };
export type CrmOffboardingRow = {
  id: number; offboardingNo: string; employeeName: string; department: string | null; reason: string | null;
  lastWorkingDay: string | null; status: string; progress: string; progressPct: number; leadsReassigned: number; reassignToName: string | null; at: string | null;
};
export type CrmOffboarding = {
  id: number; offboardingNo: string; employeeId: number | null; employeeName: string; department: string | null; reason: string | null;
  lastWorkingDay: string | null; reassignToId: number | null; reassignToName: string | null; status: string;
  checklist: CrmChecklistItem[]; progress: string; progressPct: number; leadsReassigned: number;
  initiatedByName: string | null; completedAt: string | null; completedByName: string | null; notes: string | null; at: string | null;
};
export type CrmOffboardingList = {
  data: CrmOffboardingRow[];
  summary: { total: number; inProgress: number; completed: number };
  checklist: { key: string; label: string }[]; reasons: string[]; employees: CrmEmployee[];
};
export type CrmOffboardingDetail = {
  data: CrmOffboarding;
  leads: { id: number; leadNo: string; customerName: string; status: string }[];
  devices: { id: number; deviceCode: string; deviceName: string; companyPhone: string | null; assetStatus: string; returnDate: string | null; accessRevoked: boolean }[];
  employees: CrmEmployee[];
};

// ---- CRM Phase 5: Overview (ERP integration dashboard) ----
export type CrmOverview = {
  sections: { leads: boolean; inbox: boolean; numbers: boolean; risk: boolean; devices: boolean };
  pipeline?: { byStatus: Record<string, { count: number; value: number }>; totalLeads: number; totalValue: number; wonValue: number; openValue: number; openLeads?: number };
  inbox?: { conversations: number; open: number; unread: number; openTasks: number; overdueTasks: number; dueToday: number };
  numbers?: { total: number; connected: number; unanswered: number };
  risk?: { total: number; pending: number; bySeverity: Record<string, number>; recent: { id: number; alertNo: string; category: string; severity: string; customerName: string | null; employee: string | null; reviewStatus: string }[] };
  devices?: { total: number; inUse: number; revoked: number; offboardingsInProgress: number };
  integration?: { linkedOmsJobs: number; linkedRevenue: number; monthRevenue: number };
  /** #4 — actual (order / OMS) revenue this Malaysia month + real conversion. */
  deals?: CrmOverviewDeals;
};
export type CrmOverviewDeals = {
  month: string; // 'YYYY-MM'
  revenue: number; // confirmed order + OMS revenue dated this month (declared won amounts excluded)
  declared: number; // won-amount fallback for won leads with no order / OMS evidence, this month
  pending: number; // orders awaiting sales confirmation, this month
  orders: number; // linked storefront orders this month (non-void)
  newLeads: number; // leads created this month
  convertedLeads: number; // of those, now won OR with a confirmed linked order
  conversionPct: number | null;
  byOwner: { ownerName: string; revenue: number; orders: number }[];
};

// ---- CRM #3: Owner instant alerts (settings are super-admin only) ----
export type CrmNotifySettings = {
  enabled: boolean; enabledAt: string | null;
  emailEnabled: boolean; emailRecipients: string[];
  telegramEnabled: boolean; telegramChatIds: string[];
  riskEnabled: boolean; riskMinSeverity: "low" | "medium" | "high" | "critical";
  waitForAi: boolean; skipAiFalsePositive: boolean;
  bigLeadEnabled: boolean; bigLeadMin: number;
  bigWinEnabled: boolean; bigWinMin: number;
  bigOrderEnabled: boolean; bigOrderMin: number;
  hourlyCap: number;
};
/** Which server-side secrets are configured (booleans only — never the values). */
export type CrmIntegrationEnv = { anthropicKey: boolean; anthropicBaseUrl: boolean; telegramToken: boolean; resendKey: boolean; mailFrom: string | null; superAdmins: string[] };
export type CrmNotifyChannelResult = { ok: boolean; error?: string; to?: string[]; chats?: string[] };
export type CrmNotifyLogRow = {
  id: number; kind: string; refId: number | null; title: string;
  status: "pending" | "sending" | "sent" | "failed" | "skipped" | "capped" | string;
  attempts: number; lastError: string | null; notBefore: string | null; nextRetryAt?: string | null;
  channels: { email?: CrmNotifyChannelResult; telegram?: CrmNotifyChannelResult } | null;
  url: string | null; createdAt: string | null; sentAt: string | null;
};
export type CrmNotifySettingsResponse = {
  data: CrmNotifySettings; env: CrmIntegrationEnv; recent: CrmNotifyLogRow[];
  stats: { pending: number; last24h: Record<string, number> };
};
export type CrmNotifyTestResult = { email?: CrmNotifyChannelResult; telegram?: CrmNotifyChannelResult };
export type CrmTelegramChat = { id: string; title: string; type: string };

// ---- CRM #5: Claude AI (settings are super-admin only) ----
export type CrmAiModel = { id: string; label: string; inputPerM: number; outputPerM: number };
export type CrmAiSettings = {
  enabled: boolean; model: string; monthlyBudgetUsd: number; autoScan: boolean;
  scope: "all" | "flagged_only"; minConfidence: number; quietMinutes: number; maxWaitMinutes: number;
  outputLanguage: "zh" | "en";
};
export type CrmAiUsage = {
  month: string; spentUsd: number; budgetUsd: number; calls: number;
  byFeature: Record<string, { calls: number; usd: number }>;
  byModel: Record<string, { calls: number; usd: number }>;
  /** by = who made the call (admin name); null = the background reviewer. */
  recent: { id: number; feature: string; model: string | null; status: string; costUsd: number; error: string | null; conversationId: number | null; by?: string | null; at: string | null }[];
};
export type CrmAiSettingsResponse = {
  data: CrmAiSettings; env: CrmIntegrationEnv; models: CrmAiModel[]; usage: CrmAiUsage;
  status: { pendingConversations: number; lastScanAt: string | null };
};
export type CrmAiTestResult = { ok: boolean; model: string | null; latencyMs: number | null; costUsd: number | null; error?: string };
export type CrmAiSummary = {
  headline: string; customer: string; needs: string[]; quotesAndPrices: string[]; status: string;
  objections: string[]; nextSteps: string[]; riskNotes: string[];
};
export type CrmAiSummaryResponse = {
  data: CrmAiSummary | null; generatedAt: string | null; model: string | null;
  coversMessageId: number | null; newMessages: number; stale: boolean;
  enabled: boolean; configured: boolean;
  /** Why no summary could be produced (budget reached, AI off, no key, empty thread…). */
  reason?: string | null;
};
export type CrmAiScanResult = {
  scanned: number; created: number; annotated: number; skipped: number; costUsd?: number;
  /** Conversations marked for the background reviewer to finish (scan-now only processes a couple inline). */
  queued?: number; message?: string;
};

// ---- CRM #4: Deal-closure loop (lead ↔ storefront orders) ----
export type CrmLeadOrder = {
  id: number; orderId: number; orderRef: string; orderCreatedAt: string | null; orderDate: string | null;
  value: number; state: "confirmed" | "pending" | "void"; omsNo: string | null;
  matchSource: "auto" | "manual"; status: "linked" | "rejected"; matchPhone: string | null;
  ownerName: string | null; linkedByName: string | null; customerName: string | null; itemCount: number;
};
export type CrmLeadOrdersResponse = {
  data: CrmLeadOrder[];
  totals: { revenue: number; pending: number; orders: number; byKind: { order: number; oms: number; declared: number } };
};
export type CrmOrderCandidate = {
  orderId: number; orderRef: string; orderDate: string | null; value: number; state: string;
  customerName: string | null; phone: string | null; reason: string; linkedLeadNo: string | null;
};
export type CrmDealSettings = { autoMatch: boolean; windowDays: number; graceDaysBefore: number };
export type CrmDealSettingsResponse = {
  data: CrmDealSettings;
  stats: { linked: number; auto: number; manual: number; rejected: number; ordersTotal: number; ordersLinked: number; lastRunAt: string | null };
};
export type CrmRematchResult = { scanned: number; linked: number; skipped: number };

// ---- CRM: lead source detection (WhatsApp → Facebook / Google / Unknown) ----
export type CrmSourceRules = { googlePhrases: string[]; facebookPhrases: string[] };
export type CrmSourceRulesResponse = {
  data: CrmSourceRules;
  defaults: CrmSourceRules;
  limits: { maxPhrases: number; maxChars: number; minChars: number };
  /** Active leads by bucket (unknown = not yet confirmed). */
  counts: { unknown: number; facebook: number; google: number; total: number };
};

// ---- CRM: existing contacts (numbers we already know are kept out of Leads) ----
export type CrmKnownContactsInfo = {
  /** Distinct phone numbers per kind of evidence. */
  counts: { orders: number; oldOrders: number; accounts: number; installations: number; imported: number; marked: number; staffFirst: number };
  lastImport: { at: string | null; by: string | null } | null;
  limits: { maxMb: number; maxNumbers: number };
};
export type CrmKnownImportResult = {
  added: number; already: number; invalid: number; total: number;
  /** "To check" chats whose number is in the list → now existing contacts. */
  confirmed: number;
  /** Current leads whose number is in the list (the first 50) — only reported, never removed. */
  matchingLeads: { id: number; leadNo: string; customerName: string; customerPhone: string | null }[];
  matchingCount: number;
};

// ---- CRM #6: Pipeline & forecast ----
export type CrmPipelineReport = {
  range: { months: number; from: string; to: string };
  owners: { id: number | null; name: string }[];
  funnel: { stage: string; label: string; reached: number; pctOfTotal: number; convFromPrev: number | null }[];
  totals: { leads: number; open: number; won: number; lost: number; onHold: number; winRate: number | null };
  cycle: { avgDays: number | null; medianDays: number | null; samples: number };
  lostReasons: { reason: string; label: string; count: number; pct: number }[];
  forecast: {
    month: string; expected: number; low: number; high: number;
    fromPipeline: number; fromNewLeads: number; runRate: number;
    byStage: { stage: string; label: string; open: number; value: number; probability: number; expected: number }[];
    method: string[]; usedDefaults: boolean;
    /** Open leads left out of the pipeline because an order / OMS job is already linked. */
    alreadyOrdered?: number;
  };
  trend: { month: string; label: string; newLeads: number; won: number; lost: number; revenue: number; pendingRevenue: number; declaredRevenue: number }[];
  bySalesperson: {
    ownerId: number | null; ownerName: string; leads: number; open: number; won: number; lost: number;
    winRate: number | null; revenue: number; pipelineValue: number; avgDaysToClose: number | null;
  }[];
  notes: string[];
};

// ---- CRM Phase 6: Lead Source Attribution & Marketing ROI ----
export type CrmChannelStat = { leads: number; spend: number; clicks: number; impressions: number; cpc: number; ctr: number; clickToLeadPct: number; costPerLead: number; won: number; wonAmount: number; roas: number; conversionPct: number };
export type CrmSourceReport = {
  month: string;
  totals: { leads: number; won: number; wonAmount: number; spend: number; clicks: number; impressions: number; costPerLead: number; cpc: number; roas: number };
  bySource: { source: string; count: number; won: number; wonAmount: number }[];
  channels: Record<string, CrmChannelStat>;
  bySalesperson: { name: string; leads: number; won: number; wonAmount: number; sources: Record<string, number> }[];
  cohortRevenue: { leads: number; wonThisMonth: number; wonLater: number; wonTotal: number; openValue: number };
  followUp: { openLeads: number; neverFollowed: number; stale3: number; stale7: number; avgFollowUps: number; stale: { id: number; leadNo: string; customer: string; owner: string | null; source: string | null; grade: string | null; status: string; daysSince: number; followUps: number }[] };
  note: string;
};
export type CrmSourceLeadRow = {
  id: number; leadNo: string; customer: string; phone: string | null; source: string | null; campaign: string | null; campaignId: number | null;
  grade: string | null; owner: string | null; status: string; createdAt: string | null; estValue: number | null;
  wonAt: string | null; wonAmount: number | null; followUps: number; daysSinceFollowUp: number; lastFollowUpAt: string | null; neverFollowed: boolean;
};
export type CrmSourceLeadList = { data: CrmSourceLeadRow[]; options: { sources: string[]; grades: string[]; statuses: string[]; employees: CrmEmployee[] } };
export type CrmCampaign = { id: number; name: string; channel: string; externalRef: string | null; objective: string | null; status: string; active: boolean; leads: number };
export type CrmCampaignList = { data: CrmCampaign[]; channels: string[] };
export type CrmAdSpendRow = { id: number; channel: string; campaignId: number | null; campaign: string | null; spend: number; impressions: number | null; clicks: number | null; leadsReported: number | null; notes: string | null };
export type CrmAdSpendList = { month: string; data: CrmAdSpendRow[]; channels: string[] };
export type CrmSourceMeta = { sources: string[]; grades: string[]; statuses: string[]; channels: string[]; campaigns: { id: number; name: string; channel: string }[]; employees: CrmEmployee[] };
export type CrmTargetRow = { id: number | null; employeeName: string; employeeId: number | null; targetAmount: number; targetLeads: number | null; notes: string | null; actualRevenue: number; actualLeads: number; attainmentPct: number | null };
export type CrmTargetList = { month: string; data: CrmTargetRow[]; team: { target: number; actual: number; attainmentPct: number | null }; employees: CrmEmployee[] };

// ---- CRM: Customer 360 ----
export type CrmCustomerRow = {
  name: string; phone: string | null; leadCount: number; openLeads: number; wonCount: number; wonAmount: number;
  sources: string[]; owners: string[]; grade: string | null; conversations: number; unread: number;
  omsJobs: number; omsSales: number; orders: number; orderTotal: number; revenue: number; lastActivityAt: string | null;
};
export type CrmCustomerList = { data: CrmCustomerRow[]; summary: { customers: number; totalRevenue: number } };
// ---- CRM: Calendar + Audit log ----
export type CrmCalendarEvent = { kind: string; id: number; title: string; owner: string | null; status: string; done?: boolean; leadNo?: string; date: string };
export type CrmCalendar = { month: string; events: Record<string, CrmCalendarEvent[]>; summary: { overdue: number; today: number; upcoming7: number }; upcoming: CrmCalendarEvent[]; today: string };
export type CrmAuditRow = { id: string; type: string; at: string | null; actor: string; action: string; entity: string; entitySub: string | null; detail: string | null };
export type CrmAuditList = { data: CrmAuditRow[]; types: string[] };

export type CrmCustomerDetail = {
  customer: { name: string; phone: string | null; company: string | null };
  totals: { leads: number; openLeads: number; wonAmount: number; omsSales: number; orderTotal: number; conversations: number };
  leads: { id: number; leadNo: string; source: string | null; status: string; grade: string | null; owner: string | null; estValue: number | null; wonAmount: number | null; wonAt: string | null; nextFollowupAt: string | null; lastContactAt: string | null; createdAt: string | null }[];
  conversations: { id: number; status: string; owner: string | null; preview: string | null; lastMessageAt: string | null; unread: number }[];
  omsJobs: { omsNo: string; sales: number; status: string; orderDate: string | null; paymentStatus: string | null }[];
  orders: { ref: string; total: number; status: string; omsNo: string | null; createdAt: string | null }[];
  timeline: { type: string; label: string; at: string | null }[];
};

export const api = {
  /**
   * Throws ApiError with code PASSWORD_RESET_REQUIRED when the member still has
   * to set a password — call firstTimeReset() next.
   */
  async login(identifier: string, password: string) {
    const res = await request<SessionResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    });
    setToken(res.token.value);
    return res.user;
  },

  /** DEV ONLY: sign in as an admin without a password (404s in production). */
  async devLogin() {
    const res = await request<SessionResponse>("/api/v1/auth/dev-login", { method: "POST" });
    setToken(res.token.value);
    return res.user;
  },

  /** Sends a 6-digit email verification code for registration. */
  sendRegisterOtp(email: string) {
    return request<{ success: boolean; message: string }>(
      "/api/v1/auth/register/send-otp",
      { method: "POST", body: JSON.stringify({ email }) },
    );
  },

  /**
   * Creates a brand-new customer account and signs them straight in.
   * Requires a verified email (otp) and a valid admin referral code.
   */
  async register(input: {
    name: string;
    email: string;
    password: string;
    referralCode?: string;
    otp: string;
    phone?: string;
    professions?: string[];
  }) {
    const res = await request<SessionResponse>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
    setToken(res.token.value);
    return res.user;
  },

  /**
   * Checks a referral code exists and belongs to an admin, before the OTP step.
   * Returns { valid, referrer } — referrer is the admin's display name.
   */
  checkReferral(referralCode: string) {
    return request<{ valid: boolean; referrer?: string | null }>(
      "/api/v1/auth/referral/check",
      { method: "POST", body: JSON.stringify({ referralCode }) },
    );
  },

  /** Sets the password on a first-time login and signs the member straight in. */
  async firstTimeReset(identifier: string, password: string) {
    const res = await request<SessionResponse>("/api/v1/auth/first-time-reset", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    });
    setToken(res.token.value);
    return res.user;
  },

  /**
   * Forgot / first-time password: e-mails a 6-digit code to the account owner.
   * Returns a masked address so the UI can say where it went. Works whether the
   * member is setting a password for the first time or has genuinely forgotten.
   */
  forgotPassword(identifier: string) {
    return request<{ success: boolean; email?: string }>(
      "/api/v1/auth/password/forgot",
      { method: "POST", body: JSON.stringify({ identifier }) },
    );
  },

  /** Verifies the emailed code, sets the new password, and signs the member in. */
  async resetPassword(identifier: string, otp: string, password: string) {
    const res = await request<SessionResponse>("/api/v1/auth/password/reset", {
      method: "POST",
      body: JSON.stringify({ identifier, otp, password }),
    });
    setToken(res.token.value);
    return res.user;
  },

  me() {
    return request<MemberProfile>("/api/v1/auth/me");
  },

  /**
   * Updates the signed-in member's own Edit Detail. Only the provided fields
   * are written; returns the fresh profile. Persisted to the account, so it
   * follows the member across every device.
   */
  updateProfile(patch: ProfileUpdate) {
    return request<MemberProfile>("/api/v1/profile", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  // ----- Agent (proxy) login -----

  /** Requests the agent-login OTP (sent to the authorising inbox). */
  agentRequestOtp(masterPassword: string) {
    return request<{ success: boolean; message: string }>("/api/v1/auth/agent/request-otp", {
      method: "POST",
      body: JSON.stringify({ masterPassword }),
    });
  },

  /** Logs in AS a customer (proxy). Stores the target's session token. */
  async agentLogin(input: { masterPassword: string; otp: string; targetIdentifier: string; agentLabel: string }) {
    const res = await request<{ token: { value: string }; user: MemberProfile; agentMode: boolean; agentLabel: string }>(
      "/api/v1/auth/agent/login",
      { method: "POST", body: JSON.stringify(input) },
    );
    setToken(res.token.value);
    return res;
  },

  // ----- Admin: visitor activity -----

  adminActivity(date?: string) {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    return request<AdminActivity>(`/api/v1/admin/activity${qs}`);
  },
  /** Which members were active in a month (YYYY-MM), ranked by activity. */
  adminActivityMonthly(month?: string) {
    const qs = month ? `?month=${encodeURIComponent(month)}` : "";
    return request<AdminActivityMonthly>(`/api/v1/admin/activity/monthly${qs}`);
  },

  // ----- Super admin: permissions -----

  adminAccessSections() {
    return request<{ sections: { key: string; editable: boolean }[] }>("/api/v1/admin/access/sections");
  },
  adminAccessAdmins() {
    return request<{ data: { id: number; login: string; email: string; level: "super" | "admin"; permissions: Record<string, "view" | "edit"> }[] }>(
      "/api/v1/admin/access/admins",
    );
  },
  adminSetAccess(id: number, permissions: Record<string, "view" | "edit">) {
    return request<{ success: boolean; permissions: Record<string, "view" | "edit"> }>(
      `/api/v1/admin/access/admins/${id}`,
      { method: "PUT", body: JSON.stringify({ permissions }) },
    );
  },

  // ----- Product pricing config (admin-editable calculator numbers) -----
  adminGetPricing(key: string) {
    return request<{ key: string; config: Record<string, unknown>; isOverride: boolean; defaults: Record<string, unknown> }>(
      `/api/v1/admin/pricing/${key}`,
    );
  },
  adminSavePricing(key: string, config: Record<string, unknown>) {
    return request<{ success: boolean; key: string; config: Record<string, unknown> }>(
      `/api/v1/admin/pricing/${key}`,
      { method: "PUT", body: JSON.stringify({ config }) },
    );
  },
  adminResetPricing(key: string) {
    return request<{ success: boolean; key: string; config: Record<string, unknown> }>(
      `/api/v1/admin/pricing/${key}`,
      { method: "DELETE" },
    );
  },

  /** Admin: the agent-login audit trail. */
  adminAgentLogins(page = 1) {
    return request<{
      data: { id: number; agent: string; targetUserId: number; targetEmail: string; targetLogin: string; ip: string | null; at: string }[];
      meta: PagedMeta;
    }>(`/api/v1/admin/agent-logins?page=${page}`);
  },

  /** Membership tier config (thresholds + discounts) — public. */
  membershipConfig() {
    return request<{ tiers: { key: string; threshold: number; discount: number }[] }>(
      "/api/v1/membership/config",
    );
  },

  /**
   * The signed-in member's consultant = the admin whose referral QR/code they
   * registered under. `consultant` is null when the member has no referrer.
   */
  myConsultant() {
    return request<{
      consultant: { id: number; name: string; phone: string | null } | null;
    }>("/api/v1/membership/consultant", { cache: "no-store" });
  },

  /** Join under an agent's referral code (only if you have no consultant yet). */
  joinConsultant(referralCode: string) {
    return request<{
      success: boolean;
      consultant: { id: number; name: string; phone: string | null } | null;
    }>("/api/v1/membership/consultant/join", {
      method: "POST",
      body: JSON.stringify({ referralCode }),
    });
  },

  /** Tier discount settings (admin). */
  adminTierDiscounts() {
    return request<{ discounts: Record<string, number> }>("/api/v1/admin/settings/tier-discounts");
  },
  adminSetTierDiscounts(discounts: { Silver: number; Gold: number; Diamond: number }) {
    return request<{ success: boolean; discounts: Record<string, number> }>(
      "/api/v1/admin/settings/tier-discounts",
      { method: "PUT", body: JSON.stringify(discounts) },
    );
  },

  async logout() {
    try {
      await request("/api/v1/auth/logout", { method: "POST" });
    } finally {
      // Drop the local token even if the revoke call fails, so the user is
      // signed out of this browser regardless.
      setToken(null);
    }
  },

  wallet() {
    return request<{ balance: number; currency: string }>("/api/v1/wallet");
  },

  transactions(
    page = 1,
    perPage = 20,
    type?: "credit" | "debit",
    // Reload Status passes this to list genuine top-ups only, hiding
    // order-derived credits (refunds / reversed charges / cancellations).
    topupOnly = false,
  ) {
    const qs = new URLSearchParams({ page: String(page), perPage: String(perPage) });
    if (type) qs.set("type", type);
    if (topupOnly) qs.set("topupOnly", "1");
    return request<Paginated<WalletTransaction>>(`/api/v1/wallet/transactions?${qs}`);
  },

  orders(page = 1, perPage = 20, stage?: OrderStage) {
    const qs = new URLSearchParams({ page: String(page), perPage: String(perPage) });
    if (stage) qs.set("stage", stage);
    return request<{ data: OrderSummary[]; meta: PagedMeta }>(`/api/v1/orders?${qs}`);
  },

  order(id: number) {
    return request<OrderDetail>(`/api/v1/orders/${id}`);
  },

  invoices(page = 1, perPage = 20) {
    const qs = new URLSearchParams({ page: String(page), perPage: String(perPage) });
    return request<{ data: InvoiceRow[]; meta: PagedMeta }>(`/api/v1/invoices?${qs}`);
  },

  /** Places a native order. Returns the created order (with ref + status). */
  createOrder(input: {
    items: {
      productSlug?: string;
      productName: string;
      qty: number;
      unitPrice: number;
      options?: { label: string; value: string }[];
      artworkUrl?: string;
      artworks?: { url: string; name?: string }[];
      spec?: Record<string, unknown>;
      requiresConfirmation?: boolean;
      boxupRecords?: { bbox: { xIn: number; yIn: number; wIn: number; hIn: number }; finishing?: string; color?: string }[];
    }[];
    billing?: Record<string, string>;
    shipping?: Record<string, string>;
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    deliveryMethod?: string;
    collectDate?: string;
    notes?: string;
    paymentMethod: "wallet" | "pending";
    voucherCode?: string;
    tier?: number;
    artworks?: { url: string; name?: string }[];
  }) {
    return request<{ id: number; ref: string; status: string; statusLabel: string; total: number }>(
      "/api/v1/orders",
      { method: "POST", body: JSON.stringify(input) },
    );
  },

  /** Uploads an artwork file for an order, returns its stored URL. */
  async uploadArtwork(file: File) {
    const form = new FormData();
    form.append("artwork", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/orders/artwork`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : {},
      body: form,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, body?.message ?? "Upload failed", body?.error ?? null);
    return body as { success: boolean; url: string };
  },

  /** Opens the member's invoice PDF for a native order in a new tab. */
  async openNativeInvoice(id: number) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/orders/native/${id}/invoice`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Could not load the invoice.", null);
    const url = URL.createObjectURL(await res.blob());
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },

  /**
   * Fetches the member's native-order invoice PDF as a Blob — the SAME
   * server-rendered invoice the admin gets, so the downloaded file is identical.
   */
  async nativeInvoiceBlob(id: number): Promise<Blob> {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/orders/native/${id}/invoice`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      let msg = "Could not build the invoice PDF.";
      try {
        const j = await res.json();
        if (j?.message) msg = j.message;
      } catch { /* non-JSON body */ }
      throw new ApiError(res.status, msg, null);
    }
    return res.blob();
  },

  /** Admin: open any native order's invoice PDF. */
  async openAdminNativeInvoice(id: number) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/orders/native/${id}/invoice`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Could not load the invoice.", null);
    const url = URL.createObjectURL(await res.blob());
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },

  /**
   * Admin: download a native order's invoice PDF under a chosen filename
   * (e.g. "Sign Future INV-100045.pdf"), via a temporary <a download> so the
   * saved file has a clean name instead of a garbled blob-URL name.
   */
  async downloadAdminNativeInvoice(id: number, filename: string) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/orders/native/${id}/invoice`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Could not load the invoice.", null);
    const url = URL.createObjectURL(await res.blob());
    const name = filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },

  /**
   * Downloads the production Job Order PDF for a native order under a chosen
   * filename (e.g. "20 Aug 2026 Job File 100045.pdf"). Fetches the blob and
   * saves it via a temporary <a download> so the file has a clean name — a
   * plain window.open on a blob URL would save a random/garbled name.
   */
  async downloadAdminNativeJobOrder(id: number, filename: string) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/orders/native/${id}/job-order`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Could not load the job order.", null);
    const url = URL.createObjectURL(await res.blob());
    const name = filename.toLowerCase().endsWith(".pdf") ? filename : `${filename}.pdf`;
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },

  /** The member's own native orders. */
  myNativeOrders() {
    return request<{ data: NativeOrderRow[] }>("/api/v1/orders/native");
  },

  /** Creates a pending top-up and returns how to reach the chosen gateway. */
  startTopup(amount: number, provider: PaymentProvider = "ipay88") {
    return request<PaymentInitiation>("/api/v1/payments/topup", {
      method: "POST",
      body: JSON.stringify({ amount, provider }),
    });
  },

  /** Uploads a bank-transfer receipt and returns its stored URL. */
  async uploadReceipt(file: File) {
    const form = new FormData();
    form.append("file", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/uploads/artwork`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, body?.message ?? "Upload failed", body?.error ?? null);
    return body as { url: string };
  },

  /** Uploads any reference file (artwork/photo/PDF) and returns its stored URL. */
  async uploadFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/uploads/artwork`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, body?.message ?? "Upload failed", body?.error ?? null);
    return body as { url: string };
  },

  /** Submits a quotation request (RFQ). */
  createQuotation(input: QuotationInput) {
    return request<{ ok: boolean; id: number }>("/api/v1/quotations", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** The member's own quotation requests, newest first. */
  myQuotations() {
    return request<{ data: QuotationRow[] }>("/api/v1/quotations");
  },

  /** The member confirms the order at the quoted price — places a real order
   *  paid from the wallet. Throws ApiError("INSUFFICIENT_WALLET") if short. */
  confirmQuotation(id: number) {
    return request<{ success: boolean; status: string; orderRef?: string }>(
      `/api/v1/quotations/${id}/confirm`,
      { method: "POST" },
    );
  },

  /** Repeat a confirmed quotation as a new order at the same quoted price. */
  reorderQuotation(id: number) {
    return request<{ success: boolean; status: string; orderRef?: string }>(
      `/api/v1/quotations/${id}/reorder`,
      { method: "POST" },
    );
  },

  /** Admin: list all quotation requests. */
  adminQuotations(opts: { page?: number; perPage?: number; status?: string; search?: string; month?: string } = {}) {
    const qs = new URLSearchParams();
    if (opts.page) qs.set("page", String(opts.page));
    if (opts.perPage) qs.set("perPage", String(opts.perPage));
    if (opts.status) qs.set("status", opts.status);
    if (opts.search) qs.set("search", opts.search);
    if (opts.month) qs.set("month", opts.month);
    return request<{ data: AdminQuotationRow[]; meta: PagedMeta; counts: { status: string; count: number }[] }>(
      `/api/v1/admin/quotations?${qs}`,
    );
  },

  /** Admin: proactively create a quotation for a customer (optionally quoted). */
  adminCreateQuotation(input: AdminQuotationInput) {
    return request<{ ok: boolean; id: number; status: string }>("/api/v1/admin/quotations", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  /** Admin: change a quotation request's status. */
  adminUpdateQuotationStatus(id: number, status: string) {
    return request<{ success: boolean; status: string }>(
      `/api/v1/admin/quotations/${id}/status`,
      { method: "PATCH", body: JSON.stringify({ status }) },
    );
  },

  /** Admin: set the tier prices (quotes the request). Agent is the base. */
  adminSetQuotationPrices(id: number, prices: QuotationPrices) {
    return request<{
      success: boolean;
      status: string;
      workingDays: number | null;
      prices: { agent: number; silver: number; gold: number; diamond: number };
    }>(`/api/v1/admin/quotations/${id}/prices`, {
      method: "PATCH",
      body: JSON.stringify(prices),
    });
  },

  /** Submits a MANUAL bank-transfer top-up with an uploaded receipt. The wallet
   *  is credited only after an admin verifies the receipt and marks it Collected. */
  manualTopup(amount: number, receiptUrl: string) {
    return request<{ ok: boolean; refNo: string }>("/api/v1/payments/topup/manual", {
      method: "POST",
      body: JSON.stringify({ amount, receiptUrl }),
    });
  },

  paymentStatus(refNo: string) {
    return request<PaymentStatus>(`/api/v1/payments/${encodeURIComponent(refNo)}`);
  },

  // ----- Admin (requires the administrator role; 403 otherwise) -----

  adminUsers(opts: { page?: number; perPage?: number; search?: string; role?: string } = {}) {
    const qs = new URLSearchParams();
    if (opts.page) qs.set("page", String(opts.page));
    if (opts.perPage) qs.set("perPage", String(opts.perPage));
    if (opts.search) qs.set("search", opts.search);
    if (opts.role) qs.set("role", opts.role);
    return request<{ data: AdminUserRow[]; meta: PagedMeta }>(`/api/v1/admin/users?${qs}`);
  },

  adminUser(id: number) {
    return request<MemberProfile>(`/api/v1/admin/users/${id}`);
  },

  /** Admin: a customer's recorded installations (optionally one year). */
  adminInstallations(userId: number, year?: string) {
    const qs = new URLSearchParams({ userId: String(userId) });
    if (year) qs.set("year", year);
    return request<{ customer: { id: number; name: string; email: string } | null; data: InstallationRow[] }>(
      `/api/v1/admin/installations?${qs}`,
    );
  },

  /** Admin: record a new installation for a customer. */
  adminCreateInstallation(body: InstallationInput & { userId: number }) {
    return request<InstallationRow>(`/api/v1/admin/installations`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  /** Admin: delete an installation record. */
  adminDeleteInstallation(id: number) {
    return request<{ success: boolean }>(`/api/v1/admin/installations/${id}`, { method: "DELETE" });
  },

  /** The signed-in member's own installation records (My Installation). */
  myInstallations() {
    return request<{ data: InstallationRow[] }>("/api/v1/installations/mine");
  },
  addMyInstallation(body: InstallationInput) {
    return request<InstallationRow>("/api/v1/installations", { method: "POST", body: JSON.stringify(body) });
  },
  completeMyInstallation(id: number, completed: boolean) {
    return request<{ success: boolean }>(`/api/v1/installations/${id}/complete`, {
      method: "PATCH",
      body: JSON.stringify({ completed }),
    });
  },
  deleteMyInstallation(id: number) {
    return request<{ success: boolean }>(`/api/v1/installations/${id}`, { method: "DELETE" });
  },

  /** Admin: edit a member's contact details (email / phone / name). */
  adminUpdateUserContact(id: number, patch: { email?: string; phone?: string; name?: string }) {
    return request<{ success: boolean; profile: MemberProfile }>(
      `/api/v1/admin/users/${id}`,
      { method: "PATCH", body: JSON.stringify(patch) },
    );
  },

  adminProducts() {
    return request<{ data: AdminProductRow[] }>("/api/v1/admin/products");
  },

  adminCategories() {
    return request<{ data: { name: string; count: number }[] }>("/api/v1/admin/categories");
  },

  adminStats() {
    return request<AdminStats>("/api/v1/admin/stats/overview");
  },

  adminCreateProduct(name: string, category: string) {
    return request<{ slug: string; name: string; category: string }>("/api/v1/admin/products", {
      method: "POST",
      body: JSON.stringify({ name, category }),
    });
  },

  adminDeleteProduct(slug: string) {
    return request<{ success: boolean }>(`/api/v1/admin/products/${slug}`, { method: "DELETE" });
  },

  adminProduct(slug: string) {
    return request<AdminProductDetail>(`/api/v1/admin/products/${slug}`);
  },

  adminSaveProduct(slug: string, body: { name?: string; active?: boolean; config: unknown }) {
    return request<{ success: boolean; slug: string; previewPrice: number | null }>(
      `/api/v1/admin/products/${slug}`,
      { method: "PUT", body: JSON.stringify(body) },
    );
  },

  /** Uploads a product image (multipart). Returns the stored public URL. */
  async adminUploadProductImage(slug: string, file: File) {
    const form = new FormData();
    form.append("image", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/products/${slug}/image`, {
      method: "POST",
      // Do NOT set Content-Type — the browser adds the multipart boundary.
      headers: token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : {},
      body: form,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      throw new ApiError(res.status, body?.message ?? "Upload failed", body?.error ?? null);
    }
    return body as { success: boolean; imageUrl: string; storage: "s3" | "local" };
  },

  adminRemoveProductImage(slug: string) {
    return request<{ success: boolean }>(`/api/v1/admin/products/${slug}/image`, {
      method: "DELETE",
    });
  },

  // ----- Admin: orders -----

  adminOrders(
    opts: { page?: number; perPage?: number; status?: string; search?: string; month?: string } = {},
  ) {
    const qs = new URLSearchParams();
    if (opts.page) qs.set("page", String(opts.page));
    if (opts.perPage) qs.set("perPage", String(opts.perPage));
    if (opts.status) qs.set("status", opts.status);
    if (opts.search) qs.set("search", opts.search);
    if (opts.month) qs.set("month", opts.month);
    return request<{ data: AdminOrderRow[]; meta: PagedMeta }>(`/api/v1/admin/orders?${qs}`);
  },

  adminOrderStatuses() {
    return request<{ data: { value: string; label: string }[] }>(
      "/api/v1/admin/orders/statuses",
    );
  },

  /** Per-status order counts (legacy), respecting search + month filters. */
  adminOrderStatusCounts(opts: { search?: string; month?: string } = {}) {
    const qs = new URLSearchParams();
    if (opts.search) qs.set("search", opts.search);
    if (opts.month) qs.set("month", opts.month);
    const q = qs.toString();
    return request<{ data: { value: string; label: string; count: number }[]; extraFee?: number }>(
      `/api/v1/admin/orders/status-counts${q ? `?${q}` : ""}`,
    );
  },

  /** Reload (top-up) reconciliation list — Pending Confirmation → Collected. */
  adminReloads(
    opts: { page?: number; perPage?: number; status?: "pending" | "collected"; search?: string } = {},
  ) {
    const qs = new URLSearchParams();
    if (opts.page) qs.set("page", String(opts.page));
    if (opts.perPage) qs.set("perPage", String(opts.perPage));
    if (opts.status) qs.set("status", opts.status);
    if (opts.search) qs.set("search", opts.search);
    return request<{ data: AdminReloadRow[]; meta: PagedMeta }>(`/api/v1/admin/reloads?${qs}`);
  },

  /** Mark a reload Collected (money verified in the bank), or undo it. */
  adminSetReloadCollected(id: number, collected: boolean) {
    return request<{ success: boolean; collected: boolean; status: string }>(
      `/api/v1/admin/reloads/${id}/collect`,
      { method: "PATCH", body: JSON.stringify({ collected }) },
    );
  },

  /** Reject a manual bank-transfer top-up (fake/unmatched receipt), or undo it.
   *  Rejecting never credits the wallet. */
  adminSetReloadRejected(id: number, rejected: boolean) {
    return request<{ success: boolean; rejected: boolean; status: string }>(
      `/api/v1/admin/reloads/${id}/reject`,
      { method: "PATCH", body: JSON.stringify({ rejected }) },
    );
  },

  adminNativeStatuses() {
    return request<{ data: { value: string; label: string }[] }>(
      "/api/v1/admin/orders/native/statuses",
    );
  },

  adminOrder(id: number) {
    return request<OrderDetail>(`/api/v1/admin/orders/${id}`);
  },

  adminNativeOrder(id: number) {
    return request<NativeOrderDetail>(`/api/v1/admin/orders/native/${id}`);
  },

  adminUpdateOrderStatus(id: number, status: string) {
    return request<{ success: boolean; status: string }>(
      `/api/v1/admin/orders/${id}/status`,
      { method: "PATCH", body: JSON.stringify({ status }) },
    );
  },

  /** Changes a native order's status (writes history + emails the customer). */
  adminUpdateNativeStatus(id: number, status: string, note?: string) {
    return request<{ success: boolean; status: string; statusLabel: string }>(
      `/api/v1/admin/orders/native/${id}/status`,
      { method: "PATCH", body: JSON.stringify({ status, note }) },
    );
  },

  /** Change one line item's status (per-item cancel/refund). */
  adminUpdateNativeItemStatus(id: number, itemId: number, status: string, note?: string) {
    return request<{ success: boolean; status: string; statusLabel: string }>(
      `/api/v1/admin/orders/native/${id}/items/${itemId}/status`,
      { method: "PATCH", body: JSON.stringify({ status, note }) },
    );
  },
  /** Set ALL items in a native order to one status (one combined customer email). */
  adminUpdateAllNativeItemsStatus(id: number, status: string, note?: string) {
    return request<{ success: boolean }>(
      `/api/v1/admin/orders/native/${id}/items/status`,
      { method: "PATCH", body: JSON.stringify({ status, note }) },
    );
  },
  /** Edit an already-shipped item's delivery details (courier/tracking/phone). */
  adminUpdateNativeItemDelivery(id: number, itemId: number, note: string) {
    return request<{ success: boolean }>(
      `/api/v1/admin/orders/native/${id}/items/${itemId}/delivery`,
      { method: "PATCH", body: JSON.stringify({ note }) },
    );
  },
  /** Swap a same-price option on an item (e.g. filament colour). Price unchanged. */
  adminUpdateNativeItemOption(id: number, itemId: number, label: string, value: string) {
    return request<{ success: boolean }>(
      `/api/v1/admin/orders/native/${id}/items/${itemId}/option`,
      { method: "PATCH", body: JSON.stringify({ label, value }) },
    );
  },

  // ----- Admin: post-order extra charges (delivery / wood packing / …) -----

  /** Add an extra charge: deduct wallet now, OR record manually (paidManual) with an uploaded bill (documentUrl), OR leave unpaid. */
  adminAddOrderCharge(id: number, body: { label: string; amount: number; deductWallet?: boolean; paidManual?: boolean; documentUrl?: string | null }) {
    return request<NativeOrderDetail>(
      `/api/v1/admin/orders/native/${id}/charges`,
      { method: "POST", body: JSON.stringify(body) },
    );
  },
  /** Collect a still-unpaid charge from the customer's wallet (after a top-up). */
  adminCollectOrderCharge(id: number, chargeId: number) {
    return request<NativeOrderDetail>(
      `/api/v1/admin/orders/native/${id}/charges/${chargeId}/collect`,
      { method: "POST" },
    );
  },
  /** Void a charge (credits the wallet back if it was collected), then removes it. */
  adminVoidOrderCharge(id: number, chargeId: number) {
    return request<NativeOrderDetail>(
      `/api/v1/admin/orders/native/${id}/charges/${chargeId}`,
      { method: "DELETE" },
    );
  },

  // ----- Admin: Production board -----

  adminProduction() {
    return request<{ jobs: ProductionJob[]; holidays: ProductionHoliday[]; serverDate: string }>(
      "/api/v1/admin/production",
    );
  },
  adminSetProductionStage(orderId: number, itemId: number, stage: string) {
    return request<{ success: boolean }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}/stage`,
      { method: "PATCH", body: JSON.stringify({ stage }) },
    );
  },
  /** Create an ad-hoc / temporary job (repair, rework, …) — lands in Check File. */
  adminCreateAdhocJob(data: {
    title: string;
    orderRef?: string | null;
    jobType?: string | null;
    dueDate?: string | null;
    customerName?: string | null;
    note?: string | null;
  }) {
    return request<{ success: boolean; id: number }>("/api/v1/admin/production/adhoc", {
      method: "POST",
      body: JSON.stringify(data),
    });
  },
  /** Move an ad-hoc job to a board stage. */
  adminSetAdhocStage(id: number, stage: string) {
    return request<{ success: boolean }>(`/api/v1/admin/production/adhoc/${id}/stage`, {
      method: "PATCH",
      body: JSON.stringify({ stage }),
    });
  },
  /** Save the description on an ad-hoc job. */
  adminSaveAdhocNote(id: number, note: string) {
    return request<{ success: boolean }>(`/api/v1/admin/production/adhoc/${id}/note`, {
      method: "PATCH",
      body: JSON.stringify({ note }),
    });
  },
  /** Delete an ad-hoc job (temporary jobs are disposable). */
  adminDeleteAdhocJob(id: number) {
    return request<{ success: boolean }>(`/api/v1/admin/production/adhoc/${id}`, { method: "DELETE" });
  },
  adminProductionStats(months = 12) {
    return request<{
      monthly: { month: string; completed: number; onTime: number; late: number; noDue: number; onTimeRate: number | null }[];
      currentlyOverdue: number;
    }>(`/api/v1/admin/production/stats?months=${months}`);
  },
  adminProductionJob(orderId: number, itemId: number) {
    return request<{ productionNote: string | null; separateOrders?: SeparateOrderMap; activity: { actor: string; text: string | null; at: string | null }[] }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}`,
    );
  },
  /** Mark (or un-mark) a box-up add-on's separate supplier order as placed (purchase). */
  adminSetSeparateOrder(orderId: number, itemId: number, key: string, done: boolean) {
    return request<{ success: boolean; separateOrders: SeparateOrderMap }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}/separate-order`,
      { method: "PATCH", body: JSON.stringify({ key, done }) },
    );
  },
  adminSaveProductionNote(orderId: number, itemId: number, note: string) {
    return request<{ success: boolean }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}/note`,
      { method: "PATCH", body: JSON.stringify({ note }) },
    );
  },
  /** Park a job in "Ready for AC / RS" with an auto-release time + destination. */
  adminScheduleRelease(orderId: number, itemId: number, releaseAt: string, releaseTo: "ready" | "shipped") {
    return request<{ success: boolean }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}/schedule`,
      { method: "PATCH", body: JSON.stringify({ releaseAt, releaseTo }) },
    );
  },
  /** Save the handover / proof photos array on a job. */
  adminSaveProductionPhotos(orderId: number, itemId: number, photos: { url: string; name?: string }[]) {
    return request<{ success: boolean }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}/photos`,
      { method: "PATCH", body: JSON.stringify({ photos }) },
    );
  },
  /** Save the QC-stage photos on a job. */
  adminSaveProductionQcPhotos(orderId: number, itemId: number, photos: { url: string; name?: string }[]) {
    return request<{ success: boolean }>(
      `/api/v1/admin/production/orders/${orderId}/items/${itemId}/qc-photos`,
      { method: "PATCH", body: JSON.stringify({ photos }) },
    );
  },
  /** Upload one handover photo; returns its public URL. */
  async adminUploadPhoto(file: File) {
    const form = new FormData();
    form.append("file", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/uploads/artwork`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}`, Accept: "application/json" } : {},
      body: form,
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, body?.message ?? "Upload failed", body?.error ?? null);
    return body as { url: string; key?: string };
  },
  adminAddHoliday(day: string, label?: string) {
    return request<{ success: boolean; id: number }>("/api/v1/admin/production/holidays", {
      method: "POST",
      body: JSON.stringify({ day, label }),
    });
  },
  adminDeleteHoliday(id: number) {
    return request<{ success: boolean }>(`/api/v1/admin/production/holidays/${id}`, { method: "DELETE" });
  },

  // ----- Admin: SF Dropbox (internal file library) -----

  adminDropboxStatus() {
    return request<{ settings: DropboxSettings; folders: DropboxFolderRow[] }>("/api/v1/admin/dropbox");
  },
  adminDropboxSaveConfig(cfg: { rootPath?: string; donePath?: string; autoPush?: boolean }) {
    return request<{ success: boolean; settings: DropboxSettings }>("/api/v1/admin/dropbox/config", {
      method: "PUT",
      body: JSON.stringify(cfg),
    });
  },
  adminDropboxFolder(orderId: number) {
    return request<{ order: DropboxFolderMeta | null; files: DropboxFileRow[] }>(
      `/api/v1/admin/dropbox/orders/${orderId}`,
    );
  },
  adminDropboxPush(orderId: number) {
    return request<{ success: boolean; status: string; error: string | null; filesCount: number }>(
      `/api/v1/admin/dropbox/push/${orderId}`,
      { method: "POST" },
    );
  },
  adminDropboxRemove(orderId: number) {
    return request<{ success: boolean }>(`/api/v1/admin/dropbox/remove/${orderId}`, { method: "POST" });
  },
  /** Download one SF Dropbox file (bearer-authed → blob → save under its name). */
  async adminDropboxDownload(fileId: number, filename: string) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/dropbox/file/${fileId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Could not download the file.", null);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "file";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  /** Download a whole order folder as one ZIP (all files inside). */
  async adminDropboxDownloadZip(orderId: number, zipName: string) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/dropbox/orders/${orderId}/zip`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new ApiError(res.status, body?.message ?? "Could not download the folder.", null);
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = (zipName || "folder").toLowerCase().endsWith(".zip") ? zipName : `${zipName}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  /** Download a whole month of SF Dropbox as one ZIP (per-order folders kept). */
  async adminDropboxDownloadMonthZip(month: string) {
    const token = getToken();
    const res = await fetch(
      `${API_BASE}/api/v1/admin/dropbox/zip-month?month=${encodeURIComponent(month)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new ApiError(res.status, body?.message ?? "Could not download that month.", null);
    }
    const filename = `SF Dropbox ${month}.zip`;
    // Stream to disk when supported (a month can be large); else buffer to a blob.
    type Picker = (o: {
      suggestedName?: string;
    }) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>;
    const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
    if (picker && res.body) {
      let handle: { createWritable: () => Promise<WritableStream<Uint8Array>> } | null = null;
      try {
        handle = await picker({ suggestedName: filename });
      } catch (e) {
        if ((e as { name?: string }).name === "AbortError") return;
      }
      if (handle) {
        const writable = await handle.createWritable();
        await res.body.pipeTo(writable);
        return;
      }
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },

  // ----- Admin: customer detail -----

  adminUserOrders(id: number, page = 1) {
    return request<{ data: OrderSummary[]; meta: PagedMeta }>(
      `/api/v1/admin/users/${id}/orders?page=${page}`,
    );
  },

  /** A customer's native orders with each line's full submitted spec. */
  adminUserNativeOrders(id: number) {
    return request<{ data: AdminUserNativeOrder[] }>(
      `/api/v1/admin/users/${id}/native-orders`,
    );
  },

  adminUserWallet(id: number, page = 1) {
    return request<{ data: WalletTransaction[]; meta: PagedMeta }>(
      `/api/v1/admin/users/${id}/wallet?page=${page}`,
    );
  },

  /**
   * Change a member's tier. Pass `until` (yyyy-MM-dd) to LOCK the tier until
   * that date (top-ups can't change it); omit it for a plain change the
   * member's next qualifying top-up can override.
   */
  adminUpdateUserTier(
    id: number,
    tier: "Silver" | "Gold" | "Diamond" | "customer",
    until?: string,
  ) {
    return request<{ success: boolean; tier: string | null }>(
      `/api/v1/admin/users/${id}/tier`,
      { method: "PATCH", body: JSON.stringify(until ? { tier, until } : { tier }) },
    );
  },

  /** Set (consultantId) or clear (0) the member's consultant / referrer. */
  adminSetConsultant(id: number, consultantId: number) {
    return request<{ success: boolean }>(
      `/api/v1/admin/users/${id}/consultant`,
      { method: "PATCH", body: JSON.stringify({ consultantId }) },
    );
  },

  /** Promotes a member to administrator and returns their new referral code. */
  adminMakeAdmin(id: number) {
    return request<{ success: boolean; isAdmin: boolean; referralCode: string }>(
      `/api/v1/admin/users/${id}/make-admin`,
      { method: "POST" },
    );
  },

  /**
   * Revokes a member's admin role (they become a normal member; orders, wallet,
   * tier and referral code are kept). `reassignTo`, when given, hands their
   * downline (members referred by them) to that admin.
   */
  adminRemoveAdmin(id: number, reassignTo?: number) {
    return request<{ success: boolean; isAdmin: boolean; reassigned: number }>(
      `/api/v1/admin/users/${id}/remove-admin`,
      { method: "POST", body: JSON.stringify(reassignTo ? { reassignTo } : {}) },
    );
  },

  /** Members referred by this admin (their downline). */
  adminDownline(id: number, page = 1) {
    return request<{
      data: { id: number; login: string; email: string; name: string; registeredAt: string | null }[];
      meta: PagedMeta;
      referralCode: string | null;
    }>(`/api/v1/admin/users/${id}/downline?page=${page}`);
  },

  // ----- Admin: uploaded-artwork storage (backup / cleanup) -----

  /** Uploaded calculator/product artwork grouped by month (Malaysia time). */
  adminArtworkMonths() {
    return request<{
      months: { month: string; files: number; sizeMB: number }[];
      totalMB: number;
    }>("/api/v1/admin/artwork/months");
  },

  /** Fetches a month's artwork as a .zip (authed); the caller streams/saves it. */
  adminArtworkArchive(month: string) {
    const token = getToken();
    return fetch(
      `${API_BASE}/api/v1/admin/artwork/archive?month=${encodeURIComponent(month)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
  },

  // ----- Admin: wallet audit -----

  adminWalletSummary() {
    return request<AdminWalletSummary>("/api/v1/admin/wallet/summary");
  },

  adminAdjustWallet(body: {
    email?: string;
    userId?: number;
    amount: number;
    type: "credit" | "debit";
    reason: string;
  }) {
    return request<{
      success: boolean;
      transactionId: number;
      balance: number;
      userId: number;
      email: string;
      name: string;
    }>("/api/v1/admin/wallet/adjust", { method: "POST", body: JSON.stringify(body) });
  },

  // ----- Admin: invoices, coupons -----

  adminInvoices(opts: { page?: number; perPage?: number; search?: string } = {}) {
    const qs = new URLSearchParams();
    if (opts.page) qs.set("page", String(opts.page));
    if (opts.perPage) qs.set("perPage", String(opts.perPage));
    if (opts.search) qs.set("search", opts.search);
    return request<{ data: AdminInvoiceRow[]; meta: PagedMeta }>(
      `/api/v1/admin/invoices?${qs}`,
    );
  },

  adminCoupons() {
    return request<{ data: AdminCouponRow[] }>("/api/v1/admin/coupons");
  },

  // ----- Vouchers -----

  adminVouchers() {
    return request<{ data: VoucherRow[] }>("/api/v1/admin/vouchers");
  },

  adminCreateVoucher(input: {
    code: string;
    title: string;
    description?: string;
    discountType: "fixed" | "percent";
    discountValue: number;
    scopeType: "all" | "product" | "category";
    scopeValues?: string[];
    minSpend?: number;
    expiresAt?: string;
  }) {
    return request<{ id: number; code: string }>("/api/v1/admin/vouchers", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  adminGrantVoucher(id: number, target: { userIds?: number[]; registeredFrom?: string; registeredTo?: string }) {
    return request<{ success: boolean; granted: number; emailed: number; skipped: number; matched?: number }>(
      `/api/v1/admin/vouchers/${id}/grant`,
      { method: "POST", body: JSON.stringify(target) },
    );
  },

  adminVoucherGrants(id: number) {
    return request<{ data: { userId: number; login: string; email: string; status: string; usedAt: string | null }[] }>(
      `/api/v1/admin/vouchers/${id}/grants`,
    );
  },

  /** Re-send the voucher email to a picked set of already-granted users. */
  adminResendVoucher(id: number, userIds: number[]) {
    return request<{ success: boolean; requested: number; emailed: number }>(
      `/api/v1/admin/vouchers/${id}/resend`,
      { method: "POST", body: JSON.stringify({ userIds }) },
    );
  },

  /** The signed-in member's available vouchers. */
  myVouchers() {
    return request<{ data: MemberVoucher[] }>("/api/v1/vouchers/mine");
  },

  /** Previews the discount a code gives for a set of cart items. */
  previewVoucher(code: string, items: { productName: string; productSlug?: string; lineTotal: number }[]) {
    return request<{ code: string; title: string; discount: number; eligibleNames: string[]; minSpend: number; applicable: boolean }>(
      "/api/v1/vouchers/preview",
      { method: "POST", body: JSON.stringify({ code, items }) },
    );
  },

  // ----- Admin: dashboard stats (with optional date range) -----

  adminStatsRanged(range?: { from?: string; to?: string }) {
    const qs = new URLSearchParams();
    if (range?.from) qs.set("from", range.from);
    if (range?.to) qs.set("to", range.to);
    const suffix = qs.toString() ? `?${qs}` : "";
    return request<AdminStats>(`/api/v1/admin/stats/overview${suffix}`);
  },

  /** Downloads a CSV report and triggers a browser save. */
  async adminDownloadReport(kind: "orders" | "sales" | "products") {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/reports/${kind}.csv`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Report download failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `signfuture-${kind}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  /** Download the (filtered) customer list as a CSV (opens in Excel). */
  async adminDownloadUsers(opts: { search?: string; role?: string } = {}) {
    const qs = new URLSearchParams();
    if (opts.search) qs.set("search", opts.search);
    if (opts.role) qs.set("role", opts.role);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/users.csv?${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, "Download failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "signfuture-customers.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // ---- CRM Phase 1 ----
  adminCrmNumbers() {
    return request<CrmNumberList>("/api/v1/admin/crm/numbers");
  },
  adminCrmNumber(id: number) {
    return request<CrmNumberDetail>(`/api/v1/admin/crm/numbers/${id}`);
  },
  adminCrmCreateNumber(payload: Record<string, unknown>) {
    return request<{ data: CrmNumber }>("/api/v1/admin/crm/numbers", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmUpdateNumber(id: number, payload: Record<string, unknown>) {
    return request<{ data: CrmNumber }>(`/api/v1/admin/crm/numbers/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  },
  adminCrmAssignNumber(id: number, payload: Record<string, unknown>) {
    return request<{ data: CrmNumber }>(`/api/v1/admin/crm/numbers/${id}/assign`, { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmEmployees() {
    return request<{ data: CrmEmployee[] }>("/api/v1/admin/crm/numbers/meta/employees");
  },
  /** removed = list the people taken out of Leads as existing contacts instead of the leads. */
  adminCrmLeads(params?: { status?: string; owner?: number; number?: number; search?: string; source?: string; removed?: boolean }) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.owner) qs.set("owner", String(params.owner));
    if (params?.number) qs.set("number", String(params.number));
    if (params?.search) qs.set("search", params.search);
    if (params?.source) qs.set("source", params.source);
    if (params?.removed) qs.set("removed", "1");
    const s = qs.toString();
    return request<CrmLeadList>(`/api/v1/admin/crm/leads${s ? `?${s}` : ""}`);
  },
  adminCrmLead(id: number) {
    return request<CrmLeadDetail>(`/api/v1/admin/crm/leads/${id}`);
  },
  adminCrmLeadOptions() {
    return request<CrmLeadOptions>("/api/v1/admin/crm/leads/meta/options");
  },
  adminCrmCreateLead(payload: Record<string, unknown>) {
    return request<{ data: CrmLead }>("/api/v1/admin/crm/leads", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmUpdateLead(id: number, payload: Record<string, unknown>) {
    return request<{ data: CrmLead }>(`/api/v1/admin/crm/leads/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  },
  adminCrmReassignLead(id: number, payload: Record<string, unknown>) {
    return request<{ data: CrmLead }>(`/api/v1/admin/crm/leads/${id}/reassign`, { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmConvertToOms(id: number, payload: { omsNo: string; fulfilmentType?: string; salesAmount?: number | null; installAddress?: string | null }) {
    return request<{ omsNo: string; jobId: number; data: CrmLead }>(`/api/v1/admin/crm/leads/${id}/convert-to-oms`, { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmDuplicates() {
    return request<CrmDuplicateList>("/api/v1/admin/crm/leads/duplicates");
  },
  adminCrmMergeLead(id: number, intoId: number) {
    return request<{ merged: string; into: string }>(`/api/v1/admin/crm/leads/${id}/merge`, { method: "POST", body: JSON.stringify({ intoId }) });
  },
  /**
   * "existing" takes a lead out of Leads: the person is an existing contact. Chat and history stay; "restore" undoes it.
   * 409 ACTIVE_LEAD_EXISTS = another lead with the number is in the way; 409 OTHER_LEADS = other leads with the number would
   * leave too, repeat with `together` to take them all. Both errors also carry that lead's leadId / leadNo.
   */
  async adminCrmMoveLead(id: number, to: "existing" | "restore", together = false) {
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/crm/leads/${id}/${to}`, { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ together }) });
    const b = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new ApiError(res.status, b?.message || (to === "restore" ? "Could not put this lead back." : "Could not remove this lead."), b?.error ?? null), { leadId: b?.leadId, leadNo: b?.leadNo });
    return b as { data: CrmLead };
  },
  adminCrmAutoAssign(employees?: string[]) {
    return request<{ assigned: number; distribution: Record<string, number> }>("/api/v1/admin/crm/leads/auto-assign", { method: "POST", body: JSON.stringify({ employees: employees ?? null }) });
  },
  async adminCrmUploadLeadFile(id: number, file: File, kind?: string) {
    const form = new FormData();
    form.append("file", file);
    if (kind) form.append("kind", kind);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/crm/leads/${id}/files`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    const b = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, b?.message || "Upload failed.", b);
    return b as { data: CrmLeadFile };
  },
  adminCrmDeleteLeadFile(id: number, fileId: number) {
    return request<{ success: boolean }>(`/api/v1/admin/crm/leads/${id}/files/${fileId}`, { method: "DELETE" });
  },
  adminCrmGlobalSearch(q: string) {
    return request<CrmSearchResult>(`/api/v1/admin/crm/search?q=${encodeURIComponent(q)}`);
  },
  adminCrmSalesAudit(params?: { days?: number; from?: string; to?: string }) {
    const qs = new URLSearchParams();
    if (params?.days) qs.set("days", String(params.days));
    if (params?.from) qs.set("from", params.from);
    if (params?.to) qs.set("to", params.to);
    const s = qs.toString();
    return request<CrmSalesAudit>(`/api/v1/admin/crm/sales-audit${s ? `?${s}` : ""}`);
  },
  adminCrmSeedLeads() {
    return request<{ success: boolean; created: number }>("/api/v1/admin/crm/leads/seed-demo", { method: "POST", body: "{}" });
  },
  /** known = the number was already known (a CrmKnown reason) → a chat but no lead, so leadId / leadNo are missing. */
  adminCrmSimulateWhatsapp(payload: { phone: string; name?: string; text?: string }) {
    return request<{ leadId?: number; leadNo?: string; conversationId: number; created: boolean; known?: string }>(
      "/api/v1/admin/crm/leads/simulate-whatsapp",
      { method: "POST", body: JSON.stringify(payload) }
    );
  },

  // ---- CRM Phase 2: Inbox + tasks ----
  /** type: leads | existing (every chat without a lead) | check (only those a person still has to confirm). */
  adminCrmConversations(params?: { status?: string; assigned?: number; search?: string; owner?: number | string; type?: string }) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.assigned) qs.set("assigned", String(params.assigned));
    if (params?.search) qs.set("search", params.search);
    if (params?.owner) qs.set("owner", String(params.owner));
    if (params?.type) qs.set("type", params.type);
    const s = qs.toString();
    return request<CrmInboxList>(`/api/v1/admin/crm/inbox/conversations${s ? `?${s}` : ""}`);
  },
  adminCrmThread(id: number) {
    return request<CrmThread>(`/api/v1/admin/crm/inbox/conversations/${id}`);
  },
  adminCrmSendMessage(id: number, body: string, channel?: string) {
    return request<{ message: CrmChatMessage; conversation: CrmConversationRow }>(`/api/v1/admin/crm/inbox/conversations/${id}/messages`, { method: "POST", body: JSON.stringify({ body, channel }) });
  },
  async adminCrmUploadAttachment(id: number, file: File) {
    const form = new FormData();
    form.append("file", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/crm/inbox/conversations/${id}/attachments`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const b = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, b?.message || "Upload failed.", b);
    return b as { message: CrmChatMessage; conversation: CrmConversationRow };
  },
  adminCrmSimulateInbound(id: number, body?: string) {
    return request<{ message: CrmChatMessage; conversation: CrmConversationRow }>(`/api/v1/admin/crm/inbox/conversations/${id}/simulate-inbound`, { method: "POST", body: JSON.stringify({ body }) });
  },
  adminCrmMarkRead(id: number) {
    return request<{ conversation: CrmConversationRow }>(`/api/v1/admin/crm/inbox/conversations/${id}/read`, { method: "PATCH", body: "{}" });
  },
  adminCrmUpdateConversation(id: number, payload: Record<string, unknown>) {
    return request<{ conversation: CrmConversationRow }>(`/api/v1/admin/crm/inbox/conversations/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  },
  adminCrmSetConvLeadStatus(id: number, status: string, extra?: { lostReason?: string | null; lostNote?: string | null }) {
    return request<{ leadStatus: string; lostReason?: string | null; lostNote?: string | null }>(`/api/v1/admin/crm/inbox/conversations/${id}/lead-status`, { method: "POST", body: JSON.stringify({ status, ...(extra ?? {}) }) });
  },
  /** Set the conversation's lead source (e.g. after asking an Unknown customer how they found us). */
  adminCrmSetConvLeadSource(id: number, source: string) {
    return request<{ source: string | null; sourceDetail: string | null; sourceUrl: string | null }>(`/api/v1/admin/crm/inbox/conversations/${id}/lead-source`, { method: "POST", body: JSON.stringify({ source }) });
  },
  /** "Existing contact": confirms a chat that has no lead, or takes its lead out of Leads (409 OTHER_LEADS as in adminCrmMoveLead). */
  adminCrmMarkConvExisting(id: number, together = false) {
    return request<{ leadId: number | null; leadNo: string | null }>(`/api/v1/admin/crm/inbox/conversations/${id}/existing`, { method: "POST", body: JSON.stringify({ together }) });
  },
  /** "Add to Leads": creates a lead for the chat, brings its removed lead back, or links the active lead that already has the number. */
  adminCrmAddConvToLeads(id: number) {
    return request<{ leadId: number; leadNo: string; action: "already" | "linked" | "restored" | "created" }>(`/api/v1/admin/crm/inbox/conversations/${id}/lead`, { method: "POST", body: "{}" });
  },
  /** #5 Cached AI summary of a conversation (never calls the model). */
  adminCrmAiSummary(conversationId: number) {
    return request<CrmAiSummaryResponse>(`/api/v1/admin/crm/inbox/conversations/${conversationId}/ai-summary`);
  },
  /** #5 Generate / refresh the AI summary (calls Claude; costs money; budget-guarded server-side). */
  /** force (super admins only, enforced by the server) regenerates a summary that is already up to date. */
  adminCrmGenerateAiSummary(conversationId: number, force = false) {
    return request<CrmAiSummaryResponse>(`/api/v1/admin/crm/inbox/conversations/${conversationId}/ai-summary`, { method: "POST", body: JSON.stringify(force ? { force: true } : {}) });
  },
  adminCrmTasks(params?: { status?: string; assigned?: number }) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.assigned) qs.set("assigned", String(params.assigned));
    const s = qs.toString();
    return request<CrmTaskList>(`/api/v1/admin/crm/inbox/tasks${s ? `?${s}` : ""}`);
  },
  adminCrmCreateTask(payload: Record<string, unknown>) {
    return request<{ data: CrmTask }>("/api/v1/admin/crm/inbox/tasks", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmUpdateTask(id: number, payload: Record<string, unknown>) {
    return request<{ data: CrmTask }>(`/api/v1/admin/crm/inbox/tasks/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  },
  adminCrmSeedInbox() {
    return request<{ success: boolean; created: number }>("/api/v1/admin/crm/inbox/seed-demo", { method: "POST", body: "{}" });
  },
  adminCrmNotifications() {
    return request<CrmNotifications>("/api/v1/admin/crm/inbox/notifications");
  },
  /** Remaining Gupshup wallet credits (USD, 1 USD = 1 credit). Read-only; 60s server cache. */
  adminCrmGupshupBalance(force = false) {
    return request<{ data: CrmGupshupBalance }>(`/api/v1/admin/crm/inbox/gupshup-balance${force ? "?force=1" : ""}`);
  },

  // ---- CRM Phase 3: Risk Monitoring ----
  adminCrmRiskAlerts(params?: { category?: string; severity?: string; status?: string; search?: string; source?: string }) {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.severity) qs.set("severity", params.severity);
    if (params?.status) qs.set("status", params.status);
    if (params?.search) qs.set("search", params.search);
    if (params?.source) qs.set("source", params.source);
    const s = qs.toString();
    return request<CrmRiskList>(`/api/v1/admin/crm/risk/alerts${s ? `?${s}` : ""}`);
  },
  adminCrmRiskAlert(id: number) {
    return request<CrmRiskDetail>(`/api/v1/admin/crm/risk/alerts/${id}`);
  },
  adminCrmReviewAlert(id: number, payload: { status: string; notes?: string }) {
    return request<{ data: CrmRiskAlert }>(`/api/v1/admin/crm/risk/alerts/${id}/review`, { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmScanRisk() {
    return request<{ success: boolean; created: number; scanned: number }>("/api/v1/admin/crm/risk/scan", { method: "POST", body: "{}" });
  },
  adminCrmSeedRisk() {
    return request<{ success: boolean; injected: number; created: number }>("/api/v1/admin/crm/risk/seed-demo", { method: "POST", body: "{}" });
  },
  /** #5 Ask Claude for a second opinion on one alert (updates aiVerdict / aiConfidence / aiReason). */
  adminCrmAiReviewAlert(id: number) {
    return request<{ data: CrmRiskAlert }>(`/api/v1/admin/crm/risk/alerts/${id}/ai-review`, { method: "POST", body: "{}" });
  },
  /** #5 Run the AI conversation reviewer now (queues conversations active in the last `days` days). */
  adminCrmAiScanNow(days?: number) {
    return request<CrmAiScanResult>("/api/v1/admin/crm/risk/ai-scan", { method: "POST", body: JSON.stringify(days ? { days } : {}) });
  },

  // ---- CRM #3 / #5 / #4 settings (super admin only) ----
  adminCrmNotifySettings() {
    return request<CrmNotifySettingsResponse>("/api/v1/admin/crm/settings/notify");
  },
  adminCrmSaveNotifySettings(patch: Partial<CrmNotifySettings>) {
    return request<{ data: CrmNotifySettings }>("/api/v1/admin/crm/settings/notify", { method: "PUT", body: JSON.stringify(patch) });
  },
  adminCrmTestNotify() {
    return request<CrmNotifyTestResult>("/api/v1/admin/crm/settings/notify/test", { method: "POST", body: "{}" });
  },
  adminCrmTelegramChats() {
    return request<{ data: CrmTelegramChat[]; error?: string }>("/api/v1/admin/crm/settings/notify/telegram-chats");
  },
  adminCrmAiSettings() {
    return request<CrmAiSettingsResponse>("/api/v1/admin/crm/settings/ai");
  },
  adminCrmSaveAiSettings(patch: Partial<CrmAiSettings>) {
    return request<{ data: CrmAiSettings }>("/api/v1/admin/crm/settings/ai", { method: "PUT", body: JSON.stringify(patch) });
  },
  adminCrmTestAi() {
    return request<CrmAiTestResult>("/api/v1/admin/crm/settings/ai/test", { method: "POST", body: "{}" });
  },
  adminCrmDealSettings() {
    return request<CrmDealSettingsResponse>("/api/v1/admin/crm/settings/deal");
  },
  adminCrmSaveDealSettings(patch: Partial<CrmDealSettings>) {
    return request<{ data: CrmDealSettings }>("/api/v1/admin/crm/settings/deal", { method: "PUT", body: JSON.stringify(patch) });
  },
  adminCrmRematchDeals() {
    return request<CrmRematchResult>("/api/v1/admin/crm/settings/deal/rematch", { method: "POST", body: "{}" });
  },
  /** Lead source detection phrases (super admin). */
  adminCrmSourceRules() {
    return request<CrmSourceRulesResponse>("/api/v1/admin/crm/settings/source");
  },
  adminCrmSaveSourceRules(patch: Partial<CrmSourceRules>) {
    return request<{ data: CrmSourceRules }>("/api/v1/admin/crm/settings/source", { method: "PUT", body: JSON.stringify(patch) });
  },
  /** Existing contacts: what we already know, and the owner's imported contact list (super admin). */
  adminCrmKnownContacts() {
    return request<CrmKnownContactsInfo>("/api/v1/admin/crm/settings/known-contacts");
  },
  /** A contact file (.vcf / .csv / .txt), or pasted numbers. Only the phone numbers are saved, never the names. */
  async adminCrmImportKnownContacts(input: File | string) {
    const form = new FormData();
    if (typeof input === "string") form.append("text", input);
    else form.append("file", input);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/crm/settings/known-contacts/import`, { method: "POST", headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: form });
    const b = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, b?.message || "Could not import the contacts — please try again.", b?.error ?? null);
    return b as CrmKnownImportResult;
  },
  adminCrmClearImportedContacts() {
    return request<{ removed: number }>("/api/v1/admin/crm/settings/known-contacts/imported", { method: "DELETE" });
  },

  // ---- CRM #4: lead ↔ storefront orders ----
  adminCrmLeadOrders(leadId: number) {
    return request<CrmLeadOrdersResponse>(`/api/v1/admin/crm/leads/${leadId}/orders`);
  },
  adminCrmLinkLeadOrder(leadId: number, orderRef: string) {
    return request<{ data: CrmLeadOrder }>(`/api/v1/admin/crm/leads/${leadId}/orders`, { method: "POST", body: JSON.stringify({ orderRef }) });
  },
  adminCrmUnlinkLeadOrder(leadId: number, orderId: number) {
    return request<{ success: boolean }>(`/api/v1/admin/crm/leads/${leadId}/orders/${orderId}`, { method: "DELETE" });
  },
  adminCrmLeadOrderCandidates(leadId: number) {
    /** phones = the lead's normalised phone numbers the candidates were matched against. */
    return request<{ data: CrmOrderCandidate[]; phones?: string[] }>(`/api/v1/admin/crm/leads/${leadId}/order-candidates`);
  },

  // ---- CRM #6: Pipeline & forecast ----
  /**
   * owner: an `owners[].id` from a previous report — a real user id, or a NEGATIVE name-based handle for
   * salespeople recorded by name only; -1 = Unassigned; omit / 0 = everyone.
   */
  adminCrmPipeline(params?: { months?: number; owner?: number }) {
    const qs = new URLSearchParams();
    if (params?.months) qs.set("months", String(params.months));
    if (params?.owner) qs.set("owner", String(params.owner));
    const s = qs.toString();
    return request<CrmPipelineReport>(`/api/v1/admin/crm/sales-audit/pipeline${s ? `?${s}` : ""}`);
  },

  // ---- CRM Phase 4: Devices + Offboarding ----
  adminCrmDevices() {
    return request<CrmDeviceList>("/api/v1/admin/crm/devices");
  },
  adminCrmDevice(id: number) {
    return request<{ data: CrmDevice; number: { id: number; phoneNumber: string } | null; note: string }>(`/api/v1/admin/crm/devices/${id}`);
  },
  adminCrmDeviceOptions() {
    return request<CrmDeviceOptions>("/api/v1/admin/crm/devices/meta/options");
  },
  adminCrmCreateDevice(payload: Record<string, unknown>) {
    return request<{ data: CrmDevice }>("/api/v1/admin/crm/devices", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmUpdateDevice(id: number, payload: Record<string, unknown>) {
    return request<{ data: CrmDevice }>(`/api/v1/admin/crm/devices/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  },
  adminCrmReturnDevice(id: number, revoke = true) {
    return request<{ data: CrmDevice }>(`/api/v1/admin/crm/devices/${id}/return`, { method: "POST", body: JSON.stringify({ revoke }) });
  },
  adminCrmSeedDevices() {
    return request<{ success: boolean; created: number }>("/api/v1/admin/crm/devices/seed-demo", { method: "POST", body: "{}" });
  },
  adminCrmOffboardings() {
    return request<CrmOffboardingList>("/api/v1/admin/crm/offboarding");
  },
  adminCrmOffboarding(id: number) {
    return request<CrmOffboardingDetail>(`/api/v1/admin/crm/offboarding/${id}`);
  },
  adminCrmCreateOffboarding(payload: Record<string, unknown>) {
    return request<{ data: CrmOffboarding }>("/api/v1/admin/crm/offboarding", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmToggleChecklist(id: number, payload: { key: string; done: boolean; note?: string }) {
    return request<{ data: CrmOffboarding }>(`/api/v1/admin/crm/offboarding/${id}/checklist`, { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmReassignOffboardLeads(id: number, payload: { reassignToId?: number | null; reassignToName?: string }) {
    return request<{ data: CrmOffboarding; reassigned: number }>(`/api/v1/admin/crm/offboarding/${id}/reassign-leads`, { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmCompleteOffboarding(id: number) {
    return request<{ data: CrmOffboarding }>(`/api/v1/admin/crm/offboarding/${id}/complete`, { method: "POST", body: "{}" });
  },

  // ---- CRM Phase 5: Overview ----
  adminCrmOverview() {
    return request<CrmOverview>("/api/v1/admin/crm/overview");
  },

  // ---- CRM Phase 6: Lead Source Attribution ----
  adminCrmSourceReport(month?: string) {
    return request<CrmSourceReport>(`/api/v1/admin/crm/source/report${month ? `?month=${month}` : ""}`);
  },
  adminCrmSourceLeads(params?: { month?: string; source?: string; owner?: number; grade?: string; status?: string }) {
    const qs = new URLSearchParams();
    if (params?.month) qs.set("month", params.month);
    if (params?.source) qs.set("source", params.source);
    if (params?.owner) qs.set("owner", String(params.owner));
    if (params?.grade) qs.set("grade", params.grade);
    if (params?.status) qs.set("status", params.status);
    const s = qs.toString();
    return request<CrmSourceLeadList>(`/api/v1/admin/crm/source/leads${s ? `?${s}` : ""}`);
  },
  adminCrmSourceMeta() {
    return request<CrmSourceMeta>("/api/v1/admin/crm/source/meta");
  },
  adminCrmCampaigns() {
    return request<CrmCampaignList>("/api/v1/admin/crm/source/campaigns");
  },
  adminCrmCreateCampaign(payload: Record<string, unknown>) {
    return request<{ data: { id: number } }>("/api/v1/admin/crm/source/campaigns", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmUpdateCampaign(id: number, payload: Record<string, unknown>) {
    return request<{ data: { id: number } }>(`/api/v1/admin/crm/source/campaigns/${id}`, { method: "PATCH", body: JSON.stringify(payload) });
  },
  adminCrmSpend(month?: string) {
    return request<CrmAdSpendList>(`/api/v1/admin/crm/source/spend${month ? `?month=${month}` : ""}`);
  },
  adminCrmSaveSpend(payload: Record<string, unknown>) {
    return request<{ data: { id: number } }>("/api/v1/admin/crm/source/spend", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmDeleteSpend(id: number) {
    return request<{ success: boolean }>(`/api/v1/admin/crm/source/spend/${id}`, { method: "DELETE" });
  },
  adminCrmImportGoogleCsv(payload: { month: string; rows: { campaign: string; clicks: number; impressions: number; cost: number }[] }) {
    return request<{ success: boolean; month: string; campaigns: number; totals: { clicks: number; impressions: number; cost: number } }>(
      "/api/v1/admin/crm/source/import-google",
      { method: "POST", body: JSON.stringify(payload) }
    );
  },
  adminCrmSeedSource() {
    return request<{ success: boolean; campaigns: number; leadsAttributed: number; month: string; prev: string }>("/api/v1/admin/crm/source/seed-demo", { method: "POST", body: "{}" });
  },
  adminCrmTargets(month?: string) {
    return request<CrmTargetList>(`/api/v1/admin/crm/source/targets${month ? `?month=${month}` : ""}`);
  },
  adminCrmSaveTarget(payload: Record<string, unknown>) {
    return request<{ data: { id: number } }>("/api/v1/admin/crm/source/targets", { method: "POST", body: JSON.stringify(payload) });
  },
  adminCrmDeleteTarget(id: number) {
    return request<{ success: boolean }>(`/api/v1/admin/crm/source/targets/${id}`, { method: "DELETE" });
  },

  // ---- CRM: Customer 360 ----
  adminCrmCustomers(search?: string) {
    return request<CrmCustomerList>(`/api/v1/admin/crm/customers${search ? `?search=${encodeURIComponent(search)}` : ""}`);
  },
  adminCrmCustomer(name: string) {
    return request<CrmCustomerDetail>(`/api/v1/admin/crm/customers/detail?name=${encodeURIComponent(name)}`);
  },
  adminCrmCalendar(month?: string) {
    return request<CrmCalendar>(`/api/v1/admin/crm/calendar${month ? `?month=${month}` : ""}`);
  },
  adminCrmAudit(params?: { search?: string; type?: string }) {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.type) qs.set("type", params.type);
    const s = qs.toString();
    return request<CrmAuditList>(`/api/v1/admin/crm/audit${s ? `?${s}` : ""}`);
  },

  // ---- CRM: Lead CSV import / export ----
  async adminCrmExportLeads(params?: { status?: string; owner?: number; search?: string; source?: string }) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.owner) qs.set("owner", String(params.owner));
    if (params?.search) qs.set("search", params.search);
    if (params?.source) qs.set("source", params.source);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/crm/leads/export${qs.toString() ? `?${qs}` : ""}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new ApiError(res.status, "Export failed.");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `crm-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  async adminCrmImportLeads(file: File) {
    const form = new FormData();
    form.append("file", file);
    const token = getToken();
    const res = await fetch(`${API_BASE}/api/v1/admin/crm/leads/import`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
    const b = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, b?.message || "Import failed.", b);
    return b as { success: boolean; created: number; rows: number; errors: string[] };
  },
};

/** A row in the admin all-orders table (native orders carry source + ref). */
export type AdminOrderRow = OrderSummary & {
  customer: string;
  customerId: number | null;
  /** The customer's account e-mail. */
  email?: string | null;
  source?: "native" | "legacy" | "reload";
  ref?: string;
  /** Per-job statuses (native orders) so the list can show the mix. */
  jobStatuses?: string[];
  /** Reload rows only: whether the top-up has been marked Collected. */
  collected?: boolean;
  /** Reload rows only: a manual bank-transfer top-up (uploaded receipt). */
  manual?: boolean;
  /** Reload rows only: the member's uploaded transfer receipt URL. */
  receiptUrl?: string | null;
  /** Reload rows only: a manual top-up the admin rejected (fake receipt). */
  rejected?: boolean;
  /** Native rows only: post-order extra charges, surfaced in the list for accounting. */
  charges?: { id: number; label: string; amount: number; paidFromWallet: boolean; paidManual: boolean }[];
};

/** A reload (top-up) slip in the admin reconciliation list. */
export type AdminReloadRow = {
  id: number;
  refNo: string;
  userId: number;
  customer: string;
  email: string | null;
  amount: number;
  currency: string;
  provider: string;
  date: string | null;
  collected: boolean;
  collectedAt: string | null;
  status: string;
  statusLabel: string;
};

export type ProductionJob = {
  id: number;
  orderId: number;
  ref: string;
  jobNo: number;
  jobRef: string;
  productName: string;
  qty: number;
  status: string;
  statusLabel: string;
  productionStage: string | null;
  options: { label: string; value: string }[];
  customerName: string | null;
  deliveryMethod: string | null;
  selfCollect: boolean;
  orderDate: string | null;
  completedAt: string | null;
  finishedAt: string | null;
  scheduledReleaseAt: string | null;
  scheduledReleaseTo: string | null;
  collect: string | null;
  workingDays: number | null;
  dueDate: string | null;
  artworkUrl: string | null;
  artworks: { url: string; name?: string }[] | null;
  deliveryNote: string | null;
  productionNote: string | null;
  handoverPhotos: { url: string; name?: string }[];
  qcPhotos: { url: string; name?: string }[];
  // Purchase-task completion for box-up add-ons ordered separately from a supplier
  // (sticker / spray / acrylic). Keyed by add-on; present = ordered (who + when).
  separateOrders?: Record<string, { at: string; by: number; byName: string }>;
  // When the job entered its current production stage (ISO) — for time-in-stage / stuck.
  stageSince?: string | null;
  // Ad-hoc / temporary job (repair, rework, …) added straight onto the board — not
  // an order item, never in the Orders list. These fields are only set when adhoc.
  adhoc?: boolean;
  jobType?: string | null;
  orderRef?: string | null;
  createdByName?: string | null;
};
export type SeparateOrderMap = Record<string, { at: string; by: number; byName: string }>;
export type ProductionHoliday = { id: number; day: string; label: string | null };

export type DropboxSettings = {
  rootPath: string;
  donePath: string;
  autoPush: boolean;
};
export type DropboxFolderRow = {
  orderId: number;
  orderRef: string | null;
  folderLabel: string | null;
  status: "synced" | "failed" | "pending";
  error: string | null;
  filesCount: number;
  sizeBytes: number;
  done: boolean;
  lastPushedAt: string | null;
};
export type DropboxFolderMeta = {
  orderId: number;
  orderRef: string | null;
  folderLabel: string | null;
  status: "synced" | "failed" | "pending";
  error: string | null;
  done: boolean;
  lastPushedAt: string | null;
};
export type DropboxFileRow = {
  id: number;
  name: string;
  jobNo: number | null;
  subFolder: string | null;
  kind: "artwork" | "job_order" | "cnc";
  sizeBytes: number;
};

export type NativeOrderRow = {
  id: number;
  ref: string;
  status: string;
  statusLabel: string;
  total: number;
  currency: string;
  date: string | null;
  items: { name: string; qty: number; unitPrice: number; total: number; options: { label: string; value: string }[]; artworkUrl: string | null; status?: string; statusLabel?: string; deliveryNote?: string | null; handoverPhotos?: { url: string; name?: string }[]; qcPhotos?: { url: string; name?: string }[] }[];
  history?: { to: string; date: string | null }[];
};

export type NestingSummary = {
  cnc: { sheetWIn: number; sheetHIn: number; sheets: { wIn: number; hIn: number; pieces: number }[] } | null;
  uv: { boardWIn: number; boardHIn: number; pieces: number } | null;
};

export type NativeOrderDetail = {
  id: number;
  ref: string;
  source: "native";
  status: string;
  statusLabel: string;
  subtotal: number;
  shipping: number;
  discount?: number;
  minAdjustment: number;
  voucherCode?: string | null;
  artworks?: { url: string; name?: string }[];
  total: number;
  currency: string;
  paymentMethod: string;
  paidAt: string | null;
  customer: string | null;
  customerId: number;
  billing: Record<string, string> | null;
  shipping_address: Record<string, string> | null;
  deliveryMethod: string | null;
  collectDate: string | null;
  notes: string | null;
  placedByAgent?: boolean;
  agentLabel?: string | null;
  date: string | null;
  lines: { id: number; name: string; quantity: number; total: number; options: { label: string; value: string }[]; specialFinishing?: string[]; artworkUrl: string | null; artworks?: { url: string; name?: string }[]; status: string; statusLabel: string; refundedAt: string | null; deliveryNote?: string | null; nestingSummary?: NestingSummary | null }[];
  history: { to: string; date: string | null; from?: string | null; note?: string | null; by?: string | null }[];
  dropbox?: {
    status: "synced" | "failed" | "pending";
    folderLabel: string | null;
    filesCount: number;
    sizeBytes: number;
    done: boolean;
    error: string | null;
    lastPushedAt: string | null;
  } | null;
  // Post-order extra charges (delivery / wood packing / …) added after checkout.
  charges?: {
    id: number;
    label: string;
    amount: number;
    paidFromWallet: boolean;
    paidManual: boolean;
    documentUrl: string | null;
    walletTransactionId: number | null;
    createdBy: string | null;
    date: string | null;
  }[];
};

export type ActivityVisitor = {
  visitorId: string;
  isMember: boolean;
  userId: number | null;
  name: string;
  email: string | null;
  firstSeen: string;
  lastSeen: string;
  durationMs: number;
  durationLabel: string;
  pageviews: number;
  pages: { path: string; visits: number; dwellMs: number; dwellLabel: string }[];
  actions: { action: string; label: string; meta: unknown; at: string }[];
  uploads: number;
};
export type AdminActivity = {
  summary: { date: string; visitors: number; members: number; guests: number; pageviews: number; actions: number };
  visitors: ActivityVisitor[];
};

export type ActiveMember = {
  userId: number;
  name: string;
  email: string | null;
  days: number;
  pageviews: number;
  actions: number;
  uploads: number;
  firstSeen: string;
  lastSeen: string;
};
export type AdminActivityMonthly = {
  summary: { month: string; activeMembers: number; pageviews: number; actions: number };
  members: ActiveMember[];
};

export type AdminWalletSummary = {
  totals: { topups: number; spent: number; liability: number };
  topBalances: { userId: number; login: string; email: string; balance: number }[];
  recent: {
    id: number;
    userId: number;
    type: "credit" | "debit";
    amount: number;
    details: string | null;
    date: string;
  }[];
};

export type AdminInvoiceRow = {
  orderId: number;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  total: number;
  email: string | null;
  paid: boolean;
};

export type VoucherRow = {
  id: number;
  code: string;
  title: string;
  discountType: "fixed" | "percent";
  discountValue: number;
  scopeType: "all" | "product" | "category";
  scopeValues: string[];
  minSpend: number;
  expiresAt: string | null;
  active: boolean;
  granted: number;
  used: number;
};

export type MemberVoucher = {
  code: string;
  title: string;
  description: string | null;
  discountType: "fixed" | "percent";
  discountValue: number;
  scopeType: "all" | "product" | "category";
  scopeValues: string[];
  minSpend: number;
  expiresAt: string | null;
};

export type AdminCouponRow = {
  id: number;
  code: string;
  active: boolean;
  description: string | null;
  type: string;
  amount: number;
  used: number;
  usageLimit: number | null;
  minSpend: number | null;
  freeShipping: boolean;
  expiry: string | null;
};

export type AdminStats = {
  kpis: {
    revenue: number;
    orders: number;
    avgOrderValue: number;
    itemsSold: number;
    customers: number;
    walletLiability: number;
    walletTopups: number;
    walletSpent: number;
    thisMonthRevenue: number;
    lastMonthRevenue: number;
  };
  revenueByMonth: { month: string; orders: number; revenue: number }[];
  statusBreakdown: { status: string; orders: number; revenue: number }[];
  /** Native orders placed by agents in the range, grouped by agent (revenue desc). */
  agentBreakdown: { agent: string; orders: number; revenue: number }[];
  /** Sales per customer: every order grouped by the ordering user (high→low); all customers listed. */
  customerSales?: { customer: string; orders: number; revenue: number }[];
  topProducts: { name: string; orders: number; qty: number; revenue: number }[];
  /** Native revenue grouped by product category, each with its products (drill-down). */
  categoryBreakdown: {
    category: string;
    revenue: number;
    qty: number;
    products: { name: string; revenue: number; qty: number; orders: number }[];
  }[];
  /** Monthly production volume per product — area products in sq ft, others in pcs. */
  productionVolume: { name: string; area: boolean; sqft: number; pcs: number; count: number }[];
  topCustomers: { name: string; email: string | null; orders: number; spend: number }[];
  recentOrders: { id: number; ref?: string; status: string; statusLabel?: string; total: number; items: number; date: string; customer: string }[];
  /** Present when the overview was requested with a date range. */
  range?: { from: string | null; to: string | null };
  /** Membership tier headcount, ordered high → low. */
  tiers: { tier: string; members: number }[];
  /** Wallet reloads (member top-ups) in the range + the biggest reloaders. */
  reloads: {
    users: number;
    count: number;
    amount: number;
    top: { name: string; email: string | null; reloads: number; amount: number }[];
  };
  /** 3D-printer Box Up items (auto-nested) in the range, for the profit box. */
  boxUpItems?: { name: string; total: number; options: { label: string; value: string }[]; nestingSummary: NestingSummary | null }[];
};

export type AdminProductRow = {
  id: number;
  slug: string;
  name: string;
  category: string;
  active: boolean;
  imageUrl: string | null;
  inputCount: number;
  optionCount: number;
  updatedAt: string | null;
};

export type AdminProductDetail = {
  id: number;
  slug: string;
  name: string;
  category: string;
  active: boolean;
  imageUrl: string | null;
  config: import("@/lib/formula").ProductConfig;
  previewPrice: number | null;
};

/** A row in the admin users table. */
export type InstallationRow = {
  id: number;
  userId: number;
  installDate: string | null;
  startTime: string | null;
  endTime: string | null;
  invoiceNo: string | null;
  customerPhone: string | null;
  installerName: string | null;
  installerPhone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  completed: boolean;
  createdAt: string | null;
};

export type InstallationInput = {
  installDate?: string;
  startTime?: string;
  endTime?: string;
  invoiceNo?: string;
  customerPhone?: string;
  installerName?: string;
  installerPhone?: string;
  address?: string;
  lat?: number;
  lng?: number;
};

export type AdminUserRow = {
  id: number;
  login: string;
  email: string;
  registeredAt: string | null;
  tier: MemberTier | null;
  isAdmin: boolean;
  roles: string[];
  memberNo: string;
  walletBalance: number;
  /** The member's consultant (referrer admin); null for admins / no referrer. */
  consultant?: string | null;
};

/**
 * Hands the browser over to whichever gateway was chosen.
 *
 * Stripe hosts its own checkout page, so a plain redirect is enough. iPay88
 * requires a real browser form POST from the registered Request URL — a
 * fetch/XHR will not do, since the gateway then renders its own payment page.
 */
export function submitToGateway(initiation: PaymentInitiation) {
  if (initiation.provider === "stripe") {
    window.location.href = initiation.redirectUrl;
    return;
  }

  const form = document.createElement("form");
  form.method = "POST";
  form.action = initiation.action;
  form.style.display = "none";

  for (const [name, value] of Object.entries(initiation.fields)) {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value ?? "";
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
}
