"use client"

import {
  Activity,
  BarChart3,
  BrainCircuit,
  Building2,
  CalendarDays,
  Coins,
  Copy,
  Database,
  Download,
  FileCheck2,
  Gauge,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Mail,
  RefreshCw,
  Send,
  Trash2,
  Users,
  Wrench,
  X,
} from "lucide-react"
import {
  UserButton,
  useClerk,
  useUser,
} from "@clerk/nextjs"
import { Fragment, useEffect, useId, useRef, useState } from "react"
import { MetricBar } from "@/components/charts/metric-bar"
import { MarketingAdmin } from "@/features/marketing/marketing-admin"
import { WhiteLabelSetup } from "@/features/white-label/setup"
import { WhiteLabelAvailabilityPanel } from "@/features/white-label/availability"
import { UserEmailRepair } from "@/features/platform-admin/user-email-repair"
import { UserEmailMapping } from "@/features/platform-admin/user-email-mapping"
import { ConnectorUsagePanel } from "@/features/platform-admin/connector-usage"
import { adminSections, sectionNeedsPermission, visibleAdminSections, type AdminSection } from "@/features/platform-admin/sections"
import { AUTH_REDIRECTS } from "@/features/auth/lib/auth-redirects"

import {
  addPlatformAdminOrganizationInvite,
  addPlatformAdminAdministrators,
  addPlatformAdminMember,
  createPlatformAdminOrganization,
  deletePlatformAdminOrganization,
  deletePlatformAdminUser,
  getAIStatus,
  getPlatformAdminAlertDeliveries,
  getPlatformAdminAccessDetails,
  getPlatformAdminAuditEvents,
  getPlatformAdminCreditSettings,
  getPlatformAdminEmailSettings,
  getPlatformAdminMaintenance,
  getPlatformAdminOrganizationInvites,
  getPlatformAdminOrganizationMembers,
  getPlatformAdminOrganizations,
  getPlatformAdminOverview,
  getPlatformAdminUsageActivity,
  getPlatformAdminUsers,
  linkPlatformAdminIdentity,
  removePlatformAdminOrganizationInvite,
  removePlatformAdminMember,
  type PlatformAdminMember,
  type PlatformAdminInvite,
  type PlatformAdminAuditEvent,
  type PlatformAdminAlertDelivery,
  type PlatformAdminAccessDetails,
  type PlatformAdminCreditSettings,
  type PlatformAdminEmailSettings,
  type MaintenanceNotice,
  type PlatformAdminOrganization,
  type PlatformAdminOverview,
  type PlatformAdminUsage,
  type PlatformAdminUser,
  updatePlatformAdminEmailSettings,
  updatePlatformAdminMaintenance,
  completePlatformAdminMaintenance,
  updatePlatformAdminOrganizationSubscription,
  updatePlatformAdminCreditSettings,
  updatePlatformAdminMemberRole,
} from "@/lib/api"

function formatCount(value: number) {
  return value.toLocaleString()
}

const USER_PAGE_SIZE = 100

function AdminReference({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle")
  useEffect(() => {
    if (status === "idle") return
    const timer = window.setTimeout(() => setStatus("idle"), 2000)
    return () => window.clearTimeout(timer)
  }, [status])
  async function copyReference() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus("copied")
    } catch {
      setStatus("error")
    }
  }
  const message = status === "copied" ? "Copied" : status === "error" ? "Could not copy reference" : `Copy ${label}`
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-mono text-xs" title={value}>{value}</span>
      <button type="button" title={message} aria-label={`Copy ${label}: ${value}`} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-gray-900" onClick={() => void copyReference()}>
        {status === "copied" ? <CheckCircle2 size={14} /> : <Copy size={14} />}
      </button>
      <span role="status" className="sr-only">{status === "idle" ? "" : message}</span>
    </span>
  )
}

function displayAdminValue(value?: string | null) {
  return value?.trim() || "Not provided"
}

function formatAdminLabel(value?: string | null) {
  const normalized = value?.trim().replaceAll("_", " ") || ""
  return normalized
    ? normalized.charAt(0).toUpperCase() + normalized.slice(1)
    : "Not provided"
}

function formatAdminDate(value?: string | null) {
  if (!value) {
    return "Not provided"
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? "Not provided"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(parsed)
}

function WorkspaceConnectors({ organization, selectedSource }: { organization: PlatformAdminOrganization; selectedSource?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const connectors = organization.connectors || []
  if (!connectors.length) return <span className="text-xs text-gray-500">No connections</span>

  // Keep the directory row height independent of the number of connections.
  // The modal retains every connector/status group and its latest sync date.
  const connectionCount = connectors.reduce((total, connector) => total + connector.connection_count, 0)
  const preview = selectedSource ? connectors.filter(connector => connector.source_type === selectedSource) : connectors
  return (
    <>
      <ul className="space-y-0.5">
        {preview.slice(0, 2).map(connector => (
          <li key={`${connector.source_type}:${connector.status}`} className="flex min-w-0 items-baseline gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-medium" title={connector.label}>
              {connector.label}{connector.connection_count > 1 ? ` (${connector.connection_count})` : ""}
            </span>
            <span className="max-w-[45%] truncate text-gray-500" title={formatAdminLabel(connector.status)}>{formatAdminLabel(connector.status)}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`View connectors for ${organization.name} (${connectionCount})`}
        onClick={() => dialog.current?.showModal()}
        className="mt-1 text-xs font-medium text-blue-700 hover:underline"
      >
        View connectors ({connectionCount})
      </button>
      <dialog ref={dialog} aria-labelledby={titleId} className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-lg border border-gray-200 bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/40">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="min-w-0 break-words text-base font-semibold">Connectors for {organization.name}</h2>
          <button type="button" autoFocus title="Close connectors" aria-label="Close connectors" onClick={() => dialog.current?.close()} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-300 text-gray-700 hover:bg-gray-50">
            <X size={15} />
          </button>
        </div>
        <ul className="mt-3 divide-y divide-gray-100">
          {connectors.map(connector => (
            <li key={`${connector.source_type}:${connector.status}`} className="py-2.5 break-words">
              <span className="block font-medium">{connector.label}{connector.connection_count > 1 ? ` (${connector.connection_count})` : ""}</span>
              <span className="block text-xs text-gray-500">{formatAdminLabel(connector.status)}{connector.last_synced_at ? ` · Last sync ${formatAdminDate(connector.last_synced_at)}` : " · Not synced"}</span>
              {!!connector.reconnect_required_count && <span className="block text-xs font-medium text-amber-700">Reconnect required: {formatCount(connector.reconnect_required_count)}</span>}
            </li>
          ))}
        </ul>
      </dialog>
    </>
  )
}

function formatAdminDateTime(value?: string | null) {
  if (!value) {
    return "Not available"
  }
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? "Not available"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(parsed)
}

function getCustomerAccountStatus(
  customer: PlatformAdminOrganization,
) {
  const accountStatus = customer.account_status?.trim().toLowerCase()
  if (accountStatus) {
    return accountStatus
  }

  const subscriptionStatus = customer.subscription_status.trim().toLowerCase()
  if (subscriptionStatus === "trialing") {
    return "trial"
  }
  if (
    customer.plan !== "free" &&
    ["active", "canceling", "checkout_completed", "grace_period", "past_due"].includes(subscriptionStatus)
  ) {
    return "paid"
  }
  return "free"
}

function customerStatusClasses(status: string) {
  if (status === "paid") {
    return "border-green-200 bg-green-50 text-green-800"
  }
  if (status === "trial") {
    return "border-blue-200 bg-blue-50 text-blue-800"
  }
  if (status === "trial_expired") {
    return "border-amber-200 bg-amber-50 text-amber-800"
  }
  return "border-gray-200 bg-gray-50 text-gray-700"
}

function formatCustomerStatus(status: string) {
  if (status === "trial") {
    return "Free trial"
  }
  if (status === "trial_expired") {
    return "Trial expired"
  }
  return formatAdminLabel(status)
}

function dateInputValue(value?: string | null) {
  return value ? value.slice(0, 10) : ""
}

function dateExpiryPayload(value: string) {
  return value
    ? new Date(`${value}T23:59:59`).toISOString()
    : null
}

function localMaintenanceDateTimeParts(value?: string | null) {
  if (!value) {
    return { date: "", time: "" }
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return { date: "", time: "" }
  }

  const pad = (part: number) => String(part).padStart(2, "0")
  return {
    date: `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`,
    time: `${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`,
  }
}

function formatMaintenanceLocalTime(value: string) {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return "Scheduled time unavailable"
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "full",
    timeStyle: "short",
  }).format(parsed)
}

function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
) {
  const escapeCell = (value: unknown) => {
    const text = String(value ?? "")
    return `"${text.replaceAll('"', '""')}"`
  }
  const csv = [headers, ...rows]
    .map(row => row.map(escapeCell).join(","))
    .join("\n")
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" })
  )
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

const creditSettingFields = [
  { key: "free_ai_credits", label: "Free" },
  { key: "professional_ai_credits", label: "Professional" },
  { key: "agency_ai_credits", label: "All agency plans" },
  {
    key: "additional_client_workspace_ai_credits",
    label: "Additional client workspace",
  },
  { key: "ai_credit_pack_size", label: "AI credit pack" },
] as const

const billingPriceSettingFields = [
  { key: "professional_monthly_price_cents", label: "Professional monthly price (CAD cents)" },
  { key: "professional_annual_price_cents", label: "Professional annual price (CAD cents)" },
  { key: "agency_subdomain_monthly_price_cents", label: "Agency monthly price (CAD cents)" },
  { key: "agency_subdomain_annual_price_cents", label: "Agency annual price (CAD cents)" },
  { key: "agency_custom_domain_monthly_price_cents", label: "Custom Domain White Label Agency monthly price (CAD cents)" },
  { key: "agency_custom_domain_annual_price_cents", label: "Custom Domain White Label Agency annual price (CAD cents)" },
  {
    key: "additional_client_workspace_monthly_price_cents",
    label: "Additional workspace monthly price (CAD cents)",
  },
  {
    key: "additional_client_workspace_annual_price_cents",
    label: "Additional workspace annual price (CAD cents)",
  },
  { key: "ai_credit_pack_price_cents", label: "Monthly AI pack price (CAD cents)" },
  { key: "ai_credit_topup_price_cents", label: "One-time top-up price (CAD cents)" },
] as const

const billingStripePriceFields = [
  { key: "professional_price_id", label: "Professional monthly Stripe price ID" },
  { key: "professional_annual_price_id", label: "Professional annual Stripe price ID" },
  { key: "agency_subdomain_price_id", label: "Agency monthly Stripe price ID" },
  { key: "agency_subdomain_annual_price_id", label: "Agency annual Stripe price ID" },
  { key: "agency_custom_domain_price_id", label: "Custom Domain White Label Agency monthly Stripe price ID" },
  { key: "agency_custom_domain_annual_price_id", label: "Custom Domain White Label Agency annual Stripe price ID" },
  {
    key: "client_workspace_addon_price_id",
    label: "Additional workspace monthly Stripe price ID",
  },
  {
    key: "client_workspace_addon_annual_price_id",
    label: "Additional workspace annual Stripe price ID",
  },
  { key: "ai_credit_pack_price_id", label: "Monthly AI pack Stripe price ID" },
  { key: "ai_credit_topup_price_id", label: "One-time top-up Stripe price ID" },
] as const

const subscriptionPriceRows = [
  { key: "professional", name: "Professional" },
  { key: "agency_subdomain", name: "Agency" },
  { key: "agency_custom_domain", name: "Custom Domain White Label Agency" },
] as const

function MetricCard({
  label,
  value,
  icon,
}: {
  label: string
  value: number
  icon: React.ReactNode
}) {
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-gray-500">{label}</p>
        <span className="text-blue-600">{icon}</span>
      </div>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-gray-900">
        {formatCount(value)}
      </p>
    </section>
  )
}

export default function PlatformAdminPage() {
  const { signOut } = useClerk()
  const { user } = useUser()
  const currentUserEmail =
    user?.primaryEmailAddress?.emailAddress ??
    user?.emailAddresses?.[0]?.emailAddress
  const [overview, setOverview] =
    useState<PlatformAdminOverview | null>(null)
  const [aiStatusRefreshing, setAiStatusRefreshing] = useState(false)
  const [aiStatusError, setAiStatusError] = useState("")
  const [aiStatusRefreshKey, setAiStatusRefreshKey] = useState(0)
  const [organizations, setOrganizations] =
    useState<PlatformAdminOrganization[]>([])
  const [provisionForm, setProvisionForm] = useState({
    name: "",
    owner_email: "",
    plan: "free",
    billing_expires_at: "",
    member_emails: "",
  })
  const [provisioning, setProvisioning] = useState(false)
  const [provisionError, setProvisionError] = useState("")
  const [provisionMessage, setProvisionMessage] = useState("")
  const [platformUsers, setPlatformUsers] =
    useState<PlatformAdminUser[]>([])
  const [platformUsersLoading, setPlatformUsersLoading] =
    useState(true)
  const [platformUsersError, setPlatformUsersError] =
    useState("")
  const [userPage, setUserPage] = useState(0)
  const [userDirectoryRevision, setUserDirectoryRevision] = useState(0)
  const [adminAccess, setAdminAccess] =
    useState<PlatformAdminAccessDetails | null>(null)
  const [adminAccessLoading, setAdminAccessLoading] =
    useState(true)
  const [adminAccessError, setAdminAccessError] =
    useState("")
  const [adminTargetReference, setAdminTargetReference] =
    useState("")
  const [adminPermissionDraft, setAdminPermissionDraft] =
    useState<string[]>([])
  const [adminGranting, setAdminGranting] =
    useState(false)
  const [adminGrantError, setAdminGrantError] =
    useState("")
  const [adminGrantMessage, setAdminGrantMessage] =
    useState("")
  const [identityLinkTarget, setIdentityLinkTarget] =
    useState("")
  const [identityLinking, setIdentityLinking] =
    useState(false)
  const [identityLinkError, setIdentityLinkError] =
    useState("")
  const [destructiveActionId, setDestructiveActionId] =
    useState<string | null>(null)
  const [destructiveError, setDestructiveError] =
    useState("")
  const [destructiveMessage, setDestructiveMessage] =
    useState("")
  const [deleteConfirmationId, setDeleteConfirmationId] =
    useState<number | null>(null)
  const [deleteConfirmationText, setDeleteConfirmationText] =
    useState("")
  const [deleteModalOrganization, setDeleteModalOrganization] =
    useState<PlatformAdminOrganization | null>(null)
  const [selectedOrganizationId, setSelectedOrganizationId] =
    useState<number | null>(null)
  const [members, setMembers] =
    useState<PlatformAdminMember[]>([])
  const [invites, setInvites] =
    useState<PlatformAdminInvite[]>([])
  const [memberSearch, setMemberSearch] = useState("")
  const [inviteSearch, setInviteSearch] = useState("")
  const [auditEvents, setAuditEvents] =
    useState<PlatformAdminAuditEvent[]>([])
  const [auditLoading, setAuditLoading] =
    useState(true)
  const [auditError, setAuditError] =
    useState("")
  const [auditSearch, setAuditSearch] = useState("")
  const [alertDeliveries, setAlertDeliveries] =
    useState<PlatformAdminAlertDelivery[]>([])
  const [alertDeliveriesLoading, setAlertDeliveriesLoading] =
    useState(true)
  const [alertDeliveriesError, setAlertDeliveriesError] =
    useState("")
  const [alertDeliveryFilter, setAlertDeliveryFilter] =
    useState<"all" | "failed" | "sent">("all")
  const [alertSearch, setAlertSearch] = useState("")
  const [usageActivity, setUsageActivity] =
    useState<PlatformAdminUsage | null>(null)
  const [usageActivityLoading, setUsageActivityLoading] =
    useState(true)
  const [usageActivityError, setUsageActivityError] =
    useState("")
  const [usagePeriodDays, setUsagePeriodDays] =
    useState("30")
  const [usageCreditSearch, setUsageCreditSearch] = useState("")
  const [routeSearch, setRouteSearch] = useState("")
  const [recentActivitySearch, setRecentActivitySearch] = useState("")
  const [membersLoading, setMembersLoading] =
    useState(false)
  const [membersError, setMembersError] =
    useState("")
  const [memberRoleDrafts, setMemberRoleDrafts] =
    useState<Record<number, "member" | "client">>({})
  const [memberActionId, setMemberActionId] =
    useState<number | null>(null)
  const [memberUserId, setMemberUserId] =
    useState("")
  const [memberRole, setMemberRole] =
    useState<"member" | "client">("member")
  const [addingMember, setAddingMember] =
    useState(false)
  const [inviteEmail, setInviteEmail] =
    useState("")
  const [inviteRole, setInviteRole] =
    useState<"member" | "client">("client")
  const [addingInvite, setAddingInvite] =
    useState(false)
  const [inviteError, setInviteError] =
    useState("")
  const [inviteActionId, setInviteActionId] =
    useState<number | null>(null)
  const [billingPlan, setBillingPlan] = useState("free")
  const [billingExpiresAt, setBillingExpiresAt] = useState("")
  const [billingSaving, setBillingSaving] = useState(false)
  const [billingError, setBillingError] = useState("")
  const [billingMessage, setBillingMessage] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [emailSettings, setEmailSettings] =
    useState<PlatformAdminEmailSettings | null>(null)
  const [emailSettingsLoading, setEmailSettingsLoading] =
    useState(true)
  const [emailSettingsError, setEmailSettingsError] =
    useState("")
  const [emailSettingsMessage, setEmailSettingsMessage] =
    useState("")
  const [emailSettingsSaving, setEmailSettingsSaving] =
    useState(false)
  const [maintenanceNotice, setMaintenanceNotice] =
    useState<MaintenanceNotice | null>(null)
  const [maintenanceLoading, setMaintenanceLoading] =
    useState(true)
  const [maintenanceError, setMaintenanceError] =
    useState("")
  const [maintenanceFeedback, setMaintenanceFeedback] =
    useState("")
  const [maintenanceSaving, setMaintenanceSaving] =
    useState(false)
  const [maintenanceForm, setMaintenanceForm] = useState({
    message: "",
    date: "",
    time: "",
  })
  const [creditSettings, setCreditSettings] =
    useState<PlatformAdminCreditSettings | null>(null)
  const [creditSettingsLoading, setCreditSettingsLoading] =
    useState(true)
  const [creditSettingsError, setCreditSettingsError] =
    useState("")
  const [creditSettingsMessage, setCreditSettingsMessage] =
    useState("")
  const [creditSettingsSaving, setCreditSettingsSaving] =
    useState(false)
  const [creditForm, setCreditForm] = useState({
    free_ai_credits: "1000",
    professional_ai_credits: "5000",
    agency_ai_credits: "25000",
    additional_client_workspace_ai_credits: "2500",
    ai_credit_pack_size: "5000",
    professional_monthly_price_cents: "7900",
    professional_annual_price_cents: "79000",
    agency_monthly_price_cents: "19900",
    agency_annual_price_cents: "199000",
    agency_subdomain_monthly_price_cents: "0",
    agency_subdomain_annual_price_cents: "0",
    agency_custom_domain_monthly_price_cents: "0",
    agency_custom_domain_annual_price_cents: "0",
    additional_client_workspace_monthly_price_cents: "2000",
    additional_client_workspace_annual_price_cents: "20000",
    ai_credit_pack_price_cents: "750",
    ai_credit_topup_price_cents: "1000",
    professional_price_id: "",
    professional_annual_price_id: "",
    agency_price_id: "",
    agency_annual_price_id: "",
    agency_subdomain_price_id: "",
    agency_subdomain_annual_price_id: "",
    agency_custom_domain_price_id: "",
    agency_custom_domain_annual_price_id: "",
    client_workspace_addon_price_id: "",
    client_workspace_addon_annual_price_id: "",
    ai_credit_pack_price_id: "",
    ai_credit_topup_price_id: "",
  })
  const [emailForm, setEmailForm] = useState({
    provider: "smtp" as "smtp" | "resend",
    resend_api_key: "",
    clear_resend_api_key: false,
    resend_from_email: "",
    resend_from_name: "Decisionate",
    smtp_host: "",
    smtp_port: "587",
    smtp_username: "",
    smtp_password: "",
    clear_password: false,
    smtp_from_email: "",
    smtp_from_name: "Decisionate",
    smtp_use_tls: true,
    smtp_use_ssl: false,
  })
  const [retryKey, setRetryKey] = useState(0)
  const [selectedSection, setSelectedSection] = useState<AdminSection>("overview")
  const [operatorSetupOpen, setOperatorSetupOpen] = useState(false)
  const [operatorNavigation, setOperatorNavigation] = useState({ dirty: false, busy: false })
  const [marketingNavigation, setMarketingNavigation] = useState({ dirty: false, busy: false })
  const [customerView, setCustomerView] = useState<"accounts" | "workspaces" | "connectors" | "create">("accounts")
  const [connectorFilter, setConnectorFilter] = useState<{ sourceType: string; label: string; inUseOnly: boolean } | null>(null)
  const loadedSections = useRef(new Map<string, string>())
  const availableSections = visibleAdminSections(adminAccess)
  const activeSection = availableSections.find(section => section.id === selectedSection)?.id
    ?? availableSections[0]?.id ?? "overview"
  const customDomainEnabled = adminAccess?.custom_domain_enabled === true
  const visibleSubscriptionPriceRows = subscriptionPriceRows.filter(plan => plan.key !== "agency_custom_domain" || customDomainEnabled)
  const visiblePriceFields = billingPriceSettingFields.filter(field => !field.key.startsWith("agency_custom_domain_") || customDomainEnabled)
  const visibleStripeFields = billingStripePriceFields.filter(field => !field.key.startsWith("agency_custom_domain_") || customDomainEnabled)
  const planLabel = (plan: string) => ["agency", "agency_subdomain"].includes(plan) || (plan === "agency_custom_domain" && !customDomainEnabled)
    ? "Agency" : subscriptionPriceRows.find(item => item.key === plan)?.name || formatAdminLabel(plan)
  const [organizationSearch, setOrganizationSearch] =
    useState("")
  const [customerSearch, setCustomerSearch] =
    useState("")
  const [customerStatusFilter, setCustomerStatusFilter] =
    useState<"all" | "trial" | "trial_expired" | "paid" | "free">("all")
  const [userSearch, setUserSearch] =
    useState("")
  const canRefreshAIStatus = Boolean(
    overview && !loading && adminAccess?.allowed &&
    activeSection === "overview" &&
    (adminAccess.full_access || adminAccess.permissions.includes("overview"))
  )
  const canReadUsage = Boolean(adminAccess?.allowed && (adminAccess.full_access || adminAccess.permissions.includes("analytics")))
  const canReadUsers = Boolean(adminAccess?.allowed && (adminAccess.full_access || adminAccess.permissions.includes("users")))
  const editorBusy = activeSection === "white_label" ? operatorNavigation.busy : activeSection === "marketing" && marketingNavigation.busy

  function canLeaveEditor() {
    const editor = activeSection === "white_label" ? operatorNavigation : activeSection === "marketing" ? marketingNavigation : null
    if (editor?.busy) return false
    if (editor?.dirty && !window.confirm("Discard unsaved changes in this section?")) return false
    setOperatorNavigation({ dirty: false, busy: false })
    setMarketingNavigation({ dirty: false, busy: false })
    return true
  }

  function selectSection(section: AdminSection) {
    if (section !== activeSection && canLeaveEditor()) setSelectedSection(section)
  }

  function refreshSection() {
    if (!canLeaveEditor()) return
    for (const key of loadedSections.current.keys()) {
      if (key.startsWith(`${user?.id}:${activeSection}:`)) loadedSections.current.delete(key)
    }
    setRetryKey(value => value + 1)
  }

  useEffect(() => {
    if (!user?.id) {
      return
    }

    let ignoreResult = false

    getPlatformAdminAccessDetails(user.id)
      .then((access) => {
        if (ignoreResult) {
          return
        }
        setLoading(true)
        setAdminAccessError("")
        setAdminAccess(access)
        setAdminAccessLoading(false)
        if (!access.allowed) {
          setError("Platform admin access is unavailable.")
          setLoading(false)
          return
        }

        const sections = visibleAdminSections(access)
        const section = sections.find(item => item.id === selectedSection)?.id ?? sections[0]?.id ?? "overview"
        setError("")
        const loadKey = `${user.id}:${section}:${access.full_access}:${access.permissions.join(",")}`
        if (loadedSections.current.has(loadKey)) {
          setError(loadedSections.current.get(loadKey) || "")
          setLoading(false)
          return
        }
        let sectionError = ""
        const canView = (permission: string) =>
          (access.full_access || access.permissions.includes(permission)) && sectionNeedsPermission(section, permission)
        const tasks: Promise<unknown>[] = []

        if (canView("overview")) {
          tasks.push(
            getPlatformAdminOverview(user.id)
              .then((overviewData) => {
                if (!ignoreResult) {
                  setOverview(overviewData)
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setOverview(null)
                  sectionError = loadError instanceof Error ? loadError.message : "Platform overview could not be loaded. Refresh to try again."
                  setError(sectionError)
                }
              })
          )
        }

        if (canView("workspaces")) {
          tasks.push(
            getPlatformAdminOrganizations(user.id)
              .then((organizationData) => {
                if (!ignoreResult) {
                  setOrganizations(organizationData)
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setOrganizations([])
                  sectionError = loadError instanceof Error ? loadError.message : "Customer workspaces could not be loaded. Refresh to try again."
                  setError(sectionError)
                }
              })
          )
        }

        if (canView("audit")) {
          setAuditLoading(true)
          tasks.push(
            getPlatformAdminAuditEvents(user.id)
              .then((auditData) => {
                if (!ignoreResult) {
                  setAuditEvents(auditData)
                  setAuditError("")
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setAuditError(
                    loadError instanceof Error
                      ? loadError.message
                      : "Platform admin audit history is unavailable."
                  )
                }
              })
              .finally(() => {
                if (!ignoreResult) {
                  setAuditLoading(false)
                }
              })
          )
        } else {
          setAuditLoading(false)
        }

        if (canView("alerts")) {
          setAlertDeliveriesLoading(true)
          tasks.push(
            getPlatformAdminAlertDeliveries(user.id)
              .then((deliveryData) => {
                if (!ignoreResult) {
                  setAlertDeliveries(deliveryData)
                  setAlertDeliveriesError("")
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setAlertDeliveriesError(
                    loadError instanceof Error
                      ? loadError.message
                      : "Platform alert delivery history is unavailable."
                  )
                }
              })
              .finally(() => {
                if (!ignoreResult) {
                  setAlertDeliveriesLoading(false)
                }
              })
          )
        } else {
          setAlertDeliveriesLoading(false)
        }

        if (canView("email_settings")) {
          setEmailSettingsLoading(true)
          tasks.push(
            getPlatformAdminEmailSettings(user.id)
              .then((settings) => {
                if (!ignoreResult) {
                  setEmailSettings(settings)
                  setEmailForm({
                    provider: settings.provider,
                    resend_api_key: "",
                    clear_resend_api_key: false,
                    resend_from_email: settings.resend_from_email,
                    resend_from_name: settings.resend_from_name,
                    smtp_host: settings.smtp_host,
                    smtp_port: String(settings.smtp_port),
                    smtp_username: settings.smtp_username,
                    smtp_password: "",
                    clear_password: false,
                    smtp_from_email: settings.smtp_from_email,
                    smtp_from_name: settings.smtp_from_name,
                    smtp_use_tls: settings.smtp_use_tls,
                    smtp_use_ssl: settings.smtp_use_ssl,
                  })
                  setEmailSettingsError("")
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setEmailSettingsError(
                    loadError instanceof Error
                      ? loadError.message
                      : "Decisionate email settings are unavailable."
                  )
                }
              })
              .finally(() => {
                if (!ignoreResult) {
                  setEmailSettingsLoading(false)
                }
              })
          )
        } else {
          setEmailSettingsLoading(false)
        }

        if (canView("maintenance")) {
          setMaintenanceLoading(true)
          tasks.push(
            getPlatformAdminMaintenance(user.id)
              .then((notice) => {
                if (!ignoreResult) {
                  setMaintenanceNotice(notice)
                  const dateTime = localMaintenanceDateTimeParts(
                    notice?.scheduled_at
                  )
                  setMaintenanceForm({
                    message: notice?.message || "",
                    date: dateTime.date,
                    time: dateTime.time,
                  })
                  setMaintenanceError("")
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setMaintenanceError(
                    loadError instanceof Error
                      ? loadError.message
                      : "Maintenance settings are unavailable."
                  )
                }
              })
              .finally(() => {
                if (!ignoreResult) {
                  setMaintenanceLoading(false)
                }
              })
          )
        } else {
          setMaintenanceLoading(false)
        }

        if (canView("credit_settings")) {
          setCreditSettingsLoading(true)
          tasks.push(
            getPlatformAdminCreditSettings(user.id)
              .then((settings) => {
                if (!ignoreResult) {
                  setCreditSettings(settings)
                  setCreditForm({
                    free_ai_credits: String(settings.free_ai_credits),
                    professional_ai_credits: String(settings.professional_ai_credits),
                    agency_ai_credits: String(settings.agency_ai_credits),
                    additional_client_workspace_ai_credits: String(
                      settings.additional_client_workspace_ai_credits
                    ),
                    ai_credit_pack_size: String(settings.ai_credit_pack_size),
                    professional_monthly_price_cents: String(
                      settings.professional_monthly_price_cents
                    ),
                    professional_annual_price_cents: String(
                      settings.professional_annual_price_cents
                    ),
                    agency_monthly_price_cents: String(
                      settings.agency_monthly_price_cents
                    ),
                    agency_annual_price_cents: String(
                      settings.agency_annual_price_cents
                    ),
                    agency_subdomain_monthly_price_cents: String(settings.agency_subdomain_monthly_price_cents ?? 0),
                    agency_subdomain_annual_price_cents: String(settings.agency_subdomain_annual_price_cents ?? 0),
                    agency_custom_domain_monthly_price_cents: String(settings.agency_custom_domain_monthly_price_cents ?? 0),
                    agency_custom_domain_annual_price_cents: String(settings.agency_custom_domain_annual_price_cents ?? 0),
                    additional_client_workspace_monthly_price_cents: String(
                      settings.additional_client_workspace_monthly_price_cents
                    ),
                    additional_client_workspace_annual_price_cents: String(
                      settings.additional_client_workspace_annual_price_cents
                    ),
                    ai_credit_pack_price_cents: String(
                      settings.ai_credit_pack_price_cents
                    ),
                    ai_credit_topup_price_cents: String(
                      settings.ai_credit_topup_price_cents
                    ),
                    professional_price_id: settings.professional_price_id,
                    professional_annual_price_id: settings.professional_annual_price_id,
                    agency_price_id: settings.agency_price_id,
                    agency_annual_price_id: settings.agency_annual_price_id,
                    agency_subdomain_price_id: settings.agency_subdomain_price_id ?? "",
                    agency_subdomain_annual_price_id: settings.agency_subdomain_annual_price_id ?? "",
                    agency_custom_domain_price_id: settings.agency_custom_domain_price_id ?? "",
                    agency_custom_domain_annual_price_id: settings.agency_custom_domain_annual_price_id ?? "",
                    client_workspace_addon_price_id:
                      settings.client_workspace_addon_price_id,
                    client_workspace_addon_annual_price_id:
                      settings.client_workspace_addon_annual_price_id,
                    ai_credit_pack_price_id: settings.ai_credit_pack_price_id,
                    ai_credit_topup_price_id: settings.ai_credit_topup_price_id,
                  })
                  setCreditSettingsError("")
                }
              })
              .catch((loadError) => {
                if (!ignoreResult) {
                  setCreditSettingsError(
                    loadError instanceof Error
                      ? loadError.message
                      : "Decisionate credit settings are unavailable."
                  )
                }
              })
              .finally(() => {
                if (!ignoreResult) {
                  setCreditSettingsLoading(false)
                }
              })
          )
        } else {
          setCreditSettingsLoading(false)
        }

        Promise.all(tasks).finally(() => {
          if (!ignoreResult) {
            loadedSections.current.set(loadKey, sectionError)
            setLoading(false)
          }
        })
      })
      .catch((loadError) => {
        if (!ignoreResult) {
          setAdminAccess(null)
          setAdminAccessError(
            loadError instanceof Error
              ? loadError.message
              : "Platform admin access is unavailable."
          )
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Platform admin access is unavailable."
          )
          setAdminAccessLoading(false)
          setLoading(false)
        }
      })

    return () => {
      ignoreResult = true
    }
  }, [
    retryKey,
    user?.id,
    currentUserEmail,
    selectedSection,
  ])

  // Search the complete server directory, then load a bounded page. The extra
  // row indicates whether there is another page without requiring a second query.
  useEffect(() => {
    if (!user?.id || !canReadUsers || activeSection !== "users") return
    let current = true
    setPlatformUsersLoading(true)
    setPlatformUsersError("")
    const timer = window.setTimeout(() => {
      void getPlatformAdminUsers(user.id, userSearch, USER_PAGE_SIZE + 1, currentUserEmail, userPage * USER_PAGE_SIZE)
        .then(rows => {
          if (!current) return
          setPlatformUsers(rows)
          if (!rows.length && userPage > 0) setUserPage(page => Math.max(0, page - 1))
        }).catch(failure => {
          if (current) {
            setPlatformUsers([])
            setPlatformUsersError(failure instanceof Error ? failure.message : "Platform users are unavailable.")
          }
        }).finally(() => { if (current) setPlatformUsersLoading(false) })
    }, 200)
    return () => { current = false; window.clearTimeout(timer) }
  }, [user?.id, canReadUsers, activeSection, userSearch, userPage, currentUserEmail, userDirectoryRevision, retryKey])

  useEffect(() => {
    if (!user?.id || !canRefreshAIStatus) return

    const userId = user.id
    const controller = new AbortController()
    let cancelled = false
    let pending = false

    async function refreshAIStatus() {
      if (cancelled || pending || document.visibilityState !== "visible") return
      pending = true
      setAiStatusRefreshing(true)
      try {
        const status = await getAIStatus(userId, controller.signal)
        if (!cancelled) {
          setOverview(current => current ? { ...current, ai_status: status } : current)
          setAiStatusError("")
        }
      } catch (statusError) {
        if (!cancelled) {
          setAiStatusError(statusError instanceof Error
            ? statusError.message
            : "AI service status could not be refreshed.")
        }
      } finally {
        pending = false
        if (!cancelled) setAiStatusRefreshing(false)
      }
    }

    const refresh = () => { void refreshAIStatus() }
    const initialLoadTimer = window.setTimeout(refresh, 0)
    const interval = window.setInterval(refresh, 30_000)
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)

    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(initialLoadTimer)
      window.clearInterval(interval)
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
    }
  }, [canRefreshAIStatus, user?.id, aiStatusRefreshKey])

  useEffect(() => {
    if (!user?.id || !canReadUsage || activeSection !== "analytics") {
      return
    }

    let ignoreResult = false

    getPlatformAdminUsageActivity(
      user.id,
      Number(usagePeriodDays)
    )
      .then((usageData) => {
        if (!ignoreResult) {
          setUsageActivity(usageData)
          setUsageActivityError("")
        }
      })
      .catch((loadError) => {
        if (!ignoreResult) {
          setUsageActivity(null)
          setUsageActivityError(
            loadError instanceof Error
              ? loadError.message
              : "Platform usage activity is unavailable."
          )
        }
      })
      .finally(() => {
        if (!ignoreResult) {
          setUsageActivityLoading(false)
        }
      })

    return () => {
      ignoreResult = true
    }
  }, [canReadUsage, activeSection, retryKey, usagePeriodDays, user?.id])

  async function handleSaveEmailSettings(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()
    if (!user?.id) {
      return
    }

    setEmailSettingsSaving(true)
    setEmailSettingsError("")
    setEmailSettingsMessage("")
    try {
      const settings = await updatePlatformAdminEmailSettings(
        user.id,
        {
          provider: emailForm.provider,
          ...(emailForm.resend_api_key
            ? { resend_api_key: emailForm.resend_api_key }
            : {}),
          clear_resend_api_key: emailForm.clear_resend_api_key,
          resend_from_email: emailForm.resend_from_email,
          resend_from_name: emailForm.resend_from_name,
          smtp_host: emailForm.smtp_host,
          smtp_port: Number(emailForm.smtp_port) || 587,
          smtp_username: emailForm.smtp_username,
          ...(emailForm.smtp_password
            ? { smtp_password: emailForm.smtp_password }
            : {}),
          clear_password: emailForm.clear_password,
          smtp_from_email: emailForm.smtp_from_email,
          smtp_from_name: emailForm.smtp_from_name,
          smtp_use_tls: emailForm.smtp_use_tls,
          smtp_use_ssl: emailForm.smtp_use_ssl,
        }
      )
      setEmailSettings(settings)
      setEmailForm(currentForm => ({
        ...currentForm,
        smtp_password: "",
        resend_api_key: "",
        clear_password: false,
        clear_resend_api_key: false,
      }))
      setEmailSettingsMessage("Decisionate email settings saved.")
    } catch (saveError) {
      setEmailSettingsError(
        saveError instanceof Error
          ? saveError.message
          : "Decisionate email settings could not be saved."
      )
    } finally {
      setEmailSettingsSaving(false)
    }
  }

  async function handleSaveMaintenance(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()
    if (!user?.id) {
      return
    }

    const message = maintenanceForm.message.trim()
    if (!message || !maintenanceForm.date || !maintenanceForm.time) {
      setMaintenanceError(
        "Enter a maintenance message, date, and time before publishing."
      )
      setMaintenanceFeedback("")
      return
    }

    const scheduledAt = new Date(
      `${maintenanceForm.date}T${maintenanceForm.time}`
    )
    if (Number.isNaN(scheduledAt.getTime())) {
      setMaintenanceError("Enter a valid maintenance date and time.")
      setMaintenanceFeedback("")
      return
    }

    setMaintenanceSaving(true)
    setMaintenanceError("")
    setMaintenanceFeedback("")
    try {
      const result = await updatePlatformAdminMaintenance(
        user.id,
        {
          message,
          scheduled_at: scheduledAt.toISOString(),
        }
      )
      setMaintenanceNotice(result)
      setMaintenanceFeedback(
        result.email_failed_count > 0
          ? `${result.email_sent_count} owner email(s) sent. ${result.email_failure_message || "Some owner emails could not be sent."}`
          : `Maintenance notice published. ${result.email_sent_count} workspace owner email(s) sent.`
      )
    } catch (saveError) {
      setMaintenanceError(
        saveError instanceof Error
          ? saveError.message
          : "Maintenance notice could not be saved."
      )
    } finally {
      setMaintenanceSaving(false)
    }
  }

  async function handleCompleteMaintenance() {
    if (!user?.id || !maintenanceNotice) {
      return
    }
    if (!window.confirm("End maintenance and notify all workspace owners?")) {
      return
    }

    setMaintenanceSaving(true)
    setMaintenanceError("")
    setMaintenanceFeedback("")
    try {
      const result = await completePlatformAdminMaintenance(user.id)
      setMaintenanceNotice(null)
      setMaintenanceForm({ message: "", date: "", time: "" })
      setMaintenanceFeedback(
        result.email_failed_count > 0
          ? `Maintenance ended. ${result.email_sent_count} completion email(s) sent. ${result.email_failure_message || "Some owner emails could not be sent."}`
          : `Maintenance ended. ${result.email_sent_count} workspace owner completion email(s) sent.`
      )
    } catch (completeError) {
      setMaintenanceError(
        completeError instanceof Error
          ? completeError.message
          : "Maintenance notice could not be ended."
      )
    } finally {
      setMaintenanceSaving(false)
    }
  }

  async function handleSaveCreditSettings(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()
    if (!user?.id) {
      return
    }

    setCreditSettingsSaving(true)
    setCreditSettingsError("")
    setCreditSettingsMessage("")
    try {
      const settings = await updatePlatformAdminCreditSettings(
        user.id,
        {
          ...Object.fromEntries(
            [...creditSettingFields, ...visiblePriceFields].map(field => [
              field.key,
              Math.max(Number(creditForm[field.key]) || 0, 0),
            ])
          ),
          ...Object.fromEntries(
            visibleStripeFields.map(field => [
              field.key,
              creditForm[field.key].trim(),
            ])
          ),
        }
      )
      setCreditSettings(settings)
      setCreditSettingsMessage("Pricing and credits saved.")
    } catch (saveError) {
      setCreditSettingsError(
        saveError instanceof Error
          ? saveError.message
          : "Pricing and credits could not be saved."
      )
    } finally {
      setCreditSettingsSaving(false)
    }
  }

  async function refreshPlatformSummary() {
    if (!user?.id) {
      return
    }

    try {
      const tasks: Promise<unknown>[] = []
      if (canView("overview")) {
        tasks.push(
          getPlatformAdminOverview(user.id).then(setOverview)
        )
      }
      if (canView("workspaces")) {
        tasks.push(
          getPlatformAdminOrganizations(user.id).then(setOrganizations)
        )
      }
      await Promise.all(tasks)
      setError("")
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Platform admin summary is unavailable."
      )
    }
  }

  async function handleProvisionWorkspace() {
    if (
      !user?.id ||
      !provisionForm.name.trim() ||
      !provisionForm.owner_email.trim()
    ) {
      return
    }

    setProvisioning(true)
    setProvisionError("")
    setProvisionMessage("")
    try {
      const created = await createPlatformAdminOrganization(
        user.id,
        {
          name: provisionForm.name.trim(),
          owner_email: provisionForm.owner_email.trim(),
          plan: provisionForm.plan,
          billing_expires_at: dateExpiryPayload(
            provisionForm.billing_expires_at
          ),
          member_emails: provisionForm.member_emails
            .split(/[\n,]+/)
            .map(email => email.trim())
            .filter(Boolean),
        }
      )
      setOrganizations(currentOrganizations => [
        created,
        ...currentOrganizations.filter(
          organization => organization.id !== created.id
        ),
      ])
      setProvisionForm({
        name: "",
        owner_email: "",
        plan: "free",
        billing_expires_at: "",
        member_emails: "",
      })
      setProvisionMessage(
        "Workspace created. The owner and member invitations are pending in the workspace controls below."
      )
      await refreshPlatformSummary()
      await handleViewMembers(created.id)
    } catch (createError) {
      setProvisionError(
        createError instanceof Error
          ? createError.message
          : "Workspace could not be provisioned."
      )
    } finally {
      setProvisioning(false)
    }
  }

  async function refreshAuditEvents() {
    if (!user?.id || !canView("audit")) {
      return
    }

    setAuditLoading(true)
    try {
      setAuditEvents(await getPlatformAdminAuditEvents(user.id))
      setAuditError("")
    } catch (loadError) {
      setAuditError(
        loadError instanceof Error
          ? loadError.message
          : "Platform admin audit history is unavailable."
      )
    } finally {
      setAuditLoading(false)
    }
  }

  async function refreshUsageActivity() {
    if (!user?.id || !canView("analytics")) {
      return
    }

    setUsageActivityLoading(true)
    try {
      setUsageActivity(
        await getPlatformAdminUsageActivity(
          user.id,
          Number(usagePeriodDays)
        )
      )
      setUsageActivityError("")
    } catch (loadError) {
      setUsageActivityError(
        loadError instanceof Error
          ? loadError.message
          : "Platform usage activity is unavailable."
      )
    } finally {
      setUsageActivityLoading(false)
    }
  }

  async function handleViewMembers(
    organizationId: number
  ) {
    if (!user?.id) {
      return
    }

    setSelectedOrganizationId(organizationId)
    setMemberSearch("")
    setInviteSearch("")
    setMembersLoading(true)
    setMembersError("")
    setBillingError("")
    setBillingMessage("")
    const selectedOrganization = organizations.find(
      organization => organization.id === organizationId
    )
    if (selectedOrganization) {
      setBillingPlan(selectedOrganization.plan === "agency" ? "agency_subdomain" : selectedOrganization.plan)
      setBillingExpiresAt(
        dateInputValue(selectedOrganization.billing_expires_at)
      )
    }

    try {
      const [data, inviteData] =
        await Promise.all([
          getPlatformAdminOrganizationMembers(
            user.id,
            organizationId
          ),
          getPlatformAdminOrganizationInvites(
            user.id,
            organizationId
          ),
        ])
      setMembers(data)
      setInvites(inviteData)
      setMemberRoleDrafts(
        Object.fromEntries(
          data
            .filter(member => member.role === "member" || member.role === "client")
            .map(member => [member.id, member.role])
        ) as Record<number, "member" | "client">
      )
    } catch (loadError) {
      setMembers([])
      setInvites([])
      setMembersError(
        loadError instanceof Error
          ? loadError.message
          : "Organization members are unavailable."
      )
    } finally {
      setMembersLoading(false)
    }
  }

  async function handleSaveBilling() {
    if (!user?.id || !selectedOrganizationId) {
      return
    }

    if (billingPlan === "client") {
      setBillingError(
        "Client workspace billing is managed by its agency workspace."
      )
      return
    }

    setBillingSaving(true)
    setBillingError("")
    setBillingMessage("")
    try {
      const updated =
        await updatePlatformAdminOrganizationSubscription(
          user.id,
          selectedOrganizationId,
          {
            plan: billingPlan,
            billing_expires_at: dateExpiryPayload(
              billingExpiresAt
            ),
          }
        )
      setOrganizations(currentOrganizations =>
        currentOrganizations.map(organization =>
          organization.id === updated.id
            ? updated
            : organization
        )
      )
      setBillingMessage("Billing details saved.")
      await refreshAuditEvents()
    } catch (saveError) {
      setBillingError(
        saveError instanceof Error
          ? saveError.message
          : "Billing details could not be saved."
      )
    } finally {
      setBillingSaving(false)
    }
  }

  async function handleUpdateMemberRole(
    member: PlatformAdminMember
  ) {
    if (!user?.id || !selectedOrganizationId) {
      return
    }

    const role = memberRoleDrafts[member.id]
    if (!role || role === member.role) {
      return
    }

    setMemberActionId(member.id)
    setMembersError("")

    try {
      const updatedMember =
        await updatePlatformAdminMemberRole(
          user.id,
          selectedOrganizationId,
          member.id,
          role
        )
      setMembers(currentMembers =>
        currentMembers.map(currentMember =>
          currentMember.id === updatedMember.id
            ? updatedMember
            : currentMember
        )
      )
      await refreshAuditEvents()
    } catch (updateError) {
      setMembersError(
        updateError instanceof Error
          ? updateError.message
          : "Member role could not be updated."
      )
    } finally {
      setMemberActionId(null)
    }
  }

  async function handleAddMember(
    userReference = memberUserId,
  ) {
    if (!user?.id || !selectedOrganizationId || !userReference.trim()) {
      return
    }

    setAddingMember(true)
    setMembersError("")

    try {
      const newMember =
        await addPlatformAdminMember(
          user.id,
          selectedOrganizationId,
          userReference,
          memberRole
        )
      setMembers(currentMembers => [
        ...currentMembers,
        newMember,
      ])
      setMemberRoleDrafts(currentDrafts => ({
        ...currentDrafts,
        [newMember.id]: memberRole,
      }))
      setMemberUserId("")
      setMemberRole("member")
      await refreshPlatformSummary()
      await refreshAuditEvents()
    } catch (addError) {
      setMembersError(
        addError instanceof Error
          ? addError.message
          : "Member could not be added."
      )
    } finally {
      setAddingMember(false)
    }
  }

  async function handleLinkCurrentIdentity() {
    if (!user?.id || !identityLinkTarget.trim()) {
      return
    }

    setIdentityLinking(true)
    setIdentityLinkError("")

    try {
      await linkPlatformAdminIdentity(
        user.id,
        identityLinkTarget.trim()
      )
      setIdentityLinkTarget("")
      window.location.reload()
    } catch (linkError) {
      setIdentityLinkError(
        linkError instanceof Error
          ? linkError.message
          : "Provider identity could not be linked."
      )
    } finally {
      setIdentityLinking(false)
    }
  }

  function handleDeleteOrganization(
    organization: PlatformAdminOrganization,
  ) {
    if (!user?.id) {
      return
    }

    if (deleteConfirmationId !== organization.id) {
      setDeleteConfirmationId(organization.id)
      setDeleteConfirmationText("")
      setDestructiveError("")
      setDestructiveMessage("")
      return
    }
    if (deleteConfirmationText.trim() !== "DELETE WORKSPACE") {
      setDestructiveError(
        "Type DELETE WORKSPACE exactly to confirm this permanent deletion."
      )
      return
    }

    setDestructiveError("")
    setDestructiveMessage("")
    setDeleteModalOrganization(organization)
  }

  async function handleConfirmOrganizationDeletion() {
    const organization = deleteModalOrganization
    if (!user?.id || !organization) {
      return
    }

    setDestructiveActionId(`organization:${organization.id}`)
    setDestructiveError("")
    setDestructiveMessage("")

    try {
      const deletion = await deletePlatformAdminOrganization(
        user.id,
        organization.id,
      )
      setOrganizations(
        await getPlatformAdminOrganizations(user.id),
      )
      if (selectedOrganizationId === organization.id) {
        setSelectedOrganizationId(null)
        setMembers([])
        setInvites([])
      }
      setDeleteConfirmationId(null)
      setDeleteConfirmationText("")
      setDeleteModalOrganization(null)
      setDestructiveMessage(
        `Deleted ${organization.name}: ${
          deletion.summary.workspaces || 0
        } workspace(s), ${
          deletion.summary.users_deleted || 0
        } user account(s), ${
          deletion.summary.datasets || 0
        } dataset(s), and ${
          deletion.summary.decisions || 0
        } decision(s).`
      )
      await refreshPlatformSummary()
      await refreshAuditEvents()
    } catch (deleteError) {
      setDestructiveError(
        deleteError instanceof Error
          ? deleteError.message
          : "Workspace could not be deleted.",
      )
    } finally {
      setDestructiveActionId(null)
    }
  }

  async function handleDeleteUser(
    platformUser: PlatformAdminUser,
  ) {
    if (!user?.id || platformUser.protected) {
      return
    }

    const confirmation = window.prompt(
      `This permanently deletes ${platformUser.email || platformUser.clerk_user_id} and owned workspace data. Type DELETE USER to continue.`,
    )
    if (confirmation !== "DELETE USER") {
      return
    }

    setDestructiveActionId(`user:${platformUser.clerk_user_id}`)
    setDestructiveError("")

    try {
      await deletePlatformAdminUser(
        user.id,
        platformUser.clerk_user_id,
      )
      setPlatformUsers(currentUsers =>
        currentUsers.filter(
          currentUser =>
            currentUser.clerk_user_id !== platformUser.clerk_user_id,
        ),
      )
      setUserDirectoryRevision(value => value + 1)
      await refreshPlatformSummary()
      setOrganizations(
        await getPlatformAdminOrganizations(user.id),
      )
      await refreshAuditEvents()
    } catch (deleteError) {
      setDestructiveError(
        deleteError instanceof Error
          ? deleteError.message
          : "User could not be deleted.",
      )
    } finally {
      setDestructiveActionId(null)
    }
  }

  async function handleAddPlatformAdministrator() {
    const references = adminTargetReference
      .split(/[\n,]+/)
      .map(reference => reference.trim())
      .filter(Boolean)
    if (
      !user?.id ||
      references.length === 0 ||
      adminPermissionDraft.length === 0
    ) {
      return
    }

    setAdminGranting(true)
    setAdminGrantError("")
    setAdminGrantMessage("")
    try {
      const administrators = await addPlatformAdminAdministrators(
        user.id,
        references,
        adminPermissionDraft,
      )
      setAdminTargetReference("")
      setAdminPermissionDraft([])
      setAdminGrantMessage(
        `${administrators.length} platform admin user${administrators.length === 1 ? "" : "s"} added or updated.`
      )
      setUserDirectoryRevision(value => value + 1)
      await refreshAuditEvents()
    } catch (grantError) {
      setAdminGrantError(
        grantError instanceof Error
          ? grantError.message
          : "Platform admin access could not be saved."
      )
    } finally {
      setAdminGranting(false)
    }
  }

  async function handleAddInvite() {
    if (!user?.id || !selectedOrganizationId || !inviteEmail.trim()) {
      return
    }

    setAddingInvite(true)
    setInviteError("")

    try {
      const invite =
        await addPlatformAdminOrganizationInvite(
          user.id,
          selectedOrganizationId,
          inviteEmail,
          inviteRole
        )
      setInvites(currentInvites => [
        ...currentInvites.filter(
          currentInvite => currentInvite.id !== invite.id
        ),
        invite,
      ])
      setInviteEmail("")
      setInviteRole("client")
      await refreshAuditEvents()
    } catch (addError) {
      setInviteError(
        addError instanceof Error
          ? addError.message
          : "Invite could not be created."
      )
    } finally {
      setAddingInvite(false)
    }
  }

  async function handleRemoveInvite(
    invite: PlatformAdminInvite
  ) {
    if (!user?.id || !selectedOrganizationId) {
      return
    }
    if (!window.confirm(`Cancel the invite for ${invite.email}?`)) {
      return
    }

    setInviteActionId(invite.id)
    setInviteError("")

    try {
      await removePlatformAdminOrganizationInvite(
        user.id,
        selectedOrganizationId,
        invite.id
      )
      setInvites(currentInvites =>
        currentInvites.filter(
          currentInvite => currentInvite.id !== invite.id
        )
      )
      await refreshAuditEvents()
    } catch (removeError) {
      setInviteError(
        removeError instanceof Error
          ? removeError.message
          : "Invite could not be removed."
      )
    } finally {
      setInviteActionId(null)
    }
  }

  async function handleRemoveMember(
    member: PlatformAdminMember
  ) {
    if (!user?.id || !selectedOrganizationId) {
      return
    }
    if (!window.confirm(`Remove ${member.clerk_user_id} from this workspace?`)) {
      return
    }

    setMemberActionId(member.id)
    setMembersError("")

    try {
      await removePlatformAdminMember(
        user.id,
        selectedOrganizationId,
        member.id
      )
      setMembers(currentMembers =>
        currentMembers.filter(
          currentMember => currentMember.id !== member.id
        )
      )
      await refreshPlatformSummary()
      await refreshAuditEvents()
    } catch (removeError) {
      setMembersError(
        removeError instanceof Error
          ? removeError.message
          : "Member could not be removed."
      )
    } finally {
      setMemberActionId(null)
    }
  }

  const visibleOrganizations = organizations.filter(
    organization => {
      if (connectorFilter && !organization.connectors?.some(connector =>
        connector.source_type === connectorFilter.sourceType &&
        (!connectorFilter.inUseOnly || connector.status === "connected" || (connector.reconnect_required_count ?? 0) > 0)
      )) return false
      const search = organizationSearch.trim().toLowerCase()
      if (!search) {
        return true
      }

      return [
        organization.name,
        organization.owner_user_id,
        organization.owner_account_id || "",
        organization.owner_email || "",
        organization.owner_name || "",
        ...(organization.connectors || []).flatMap(connector => [connector.label, connector.source_type, connector.status]),
      ].some(value =>
        value.toLowerCase().includes(search)
      )
    }
  )
  const visibleCustomers = organizations
    .filter(organization => organization.plan !== "client")
    .filter(organization => (
      customerStatusFilter === "all"
        ? true
        : getCustomerAccountStatus(organization) === customerStatusFilter
    ))
    .filter(organization => {
      const search = customerSearch.trim().toLowerCase()
      if (!search) {
        return true
      }

      return [
        organization.id,
        organization.name,
        organization.owner_name || "",
        organization.owner_user_id,
        organization.owner_email || "",
        organization.business_type || "",
        organization.country || "",
        organization.industry || "",
        organization.company_size || "",
        organization.agency_client_count || "",
        organization.role || "",
        organization.primary_goal || "",
        organization.plan,
        organization.subscription_status,
        getCustomerAccountStatus(organization),
        organization.trial_started_at || "",
        organization.trial_ends_at || "",
        organization.billing_provider || "",
        organization.billing_interval || "",
        organization.provider_customer_id || "",
        organization.provider_subscription_id || "",
        organization.price_id || "",
        organization.additional_client_workspaces || 0,
        organization.additional_ai_credit_packs || 0,
        organization.ai_credits_used || 0,
        organization.ai_credit_limit || 0,
        organization.ai_credits_remaining || 0,
        organization.member_count,
        organization.dataset_count,
        organization.decision_count,
        organization.evaluated_decision_count,
        organization.last_activity_at || "",
        organization.created_at || "",
      ].some(value => String(value ?? "").toLowerCase().includes(search))
    })
  const visibleAuditEvents = auditEvents.filter(event => {
    const search = auditSearch.trim().toLowerCase()
    if (!search) {
      return true
    }
    const organizationName = event.organization_id
      ? organizations.find(
          organization => organization.id === event.organization_id
        )?.name || ""
      : "platform"
    return [
      event.action,
      event.admin_user_id,
      event.target_user_id || "",
      event.target_email || "",
      event.details || "",
      organizationName,
    ].some(value => value.toLowerCase().includes(search))
  })
  const visibleAlertDeliveries = alertDeliveries.filter((delivery) => {
    const matchesStatus = alertDeliveryFilter === "all"
      ? true
      : alertDeliveryFilter === "failed"
        ? delivery.status.includes("failed")
        : delivery.status.includes("sent")
    if (!matchesStatus) {
      return false
    }
    const search = alertSearch.trim().toLowerCase()
    if (!search) {
      return true
    }
    return [
      delivery.organization_name || "",
      delivery.workspace_id,
      delivery.status,
      delivery.subject,
      delivery.error || "",
      ...delivery.recipients,
    ].some(value => value.toLowerCase().includes(search))
  })
  const matchesSearch = (values: unknown[], searchTerm: string) =>
    !searchTerm || values.some(value =>
      String(value ?? "").toLowerCase().includes(searchTerm)
    )
  const usageCreditSearchTerm = usageCreditSearch.trim().toLowerCase()
  const visibleUsageSegments = (usageActivity?.ai_credit_segments || []).filter(
    segment => matchesSearch([
      segment.segment,
      segment.credits,
      segment.requests,
      segment.active_users,
      segment.workspaces,
    ], usageCreditSearchTerm)
  )
  const visibleUsageUsers = (usageActivity?.ai_credit_users || []).filter(
    entry => matchesSearch([
      entry.user_id,
      entry.segment,
      entry.credits,
      entry.requests,
      entry.workspaces,
    ], usageCreditSearchTerm)
  )
  const visibleUsageWorkspaces = (
    usageActivity?.ai_credit_workspaces || []
  ).filter(workspace => matchesSearch([
    workspace.organization_name,
    workspace.workspace_id,
    workspace.segment,
    workspace.credits,
    workspace.requests,
    workspace.active_users,
  ], usageCreditSearchTerm))
  const routeSearchTerm = routeSearch.trim().toLowerCase()
  const visibleTopRoutes = (usageActivity?.top_routes || []).filter(route =>
    matchesSearch([
      route.route,
      route.method,
      route.event_count,
      route.successful_count,
      route.failed_count,
    ], routeSearchTerm)
  )
  const recentActivitySearchTerm = recentActivitySearch.trim().toLowerCase()
  const visibleUsageEvents = (usageActivity?.recent_events || []).filter(event =>
    matchesSearch([
      event.route,
      event.method,
      event.status_code,
      event.duration_ms,
    ], recentActivitySearchTerm)
  )
  const memberSearchTerm = memberSearch.trim().toLowerCase()
  const visibleMembers = members.filter(member =>
    !memberSearchTerm || [
      member.email,
      member.clerk_user_id,
      member.role,
      member.created_at,
    ].some(value => String(value ?? "").toLowerCase().includes(memberSearchTerm))
  )
  const inviteSearchTerm = inviteSearch.trim().toLowerCase()
  const visibleInvites = invites.filter(invite =>
    !inviteSearchTerm || [
      invite.email,
      invite.role,
      invite.status,
      invite.created_at,
    ].some(value => String(value ?? "").toLowerCase().includes(inviteSearchTerm))
  )
  const selectedOrganization = organizations.find(
    organization => organization.id === selectedOrganizationId
  )
  const selectedOrganizationIsClient =
    selectedOrganization?.plan === "client" ||
    selectedOrganization?.owner_user_id.includes(":client:") === true
  const planChart = ["free", ...visibleSubscriptionPriceRows.map(plan => plan.key), "client"].map(plan => ({
    label: planLabel(plan),
    value: organizations.filter(organization => planLabel(organization.plan) === planLabel(plan)).length,
  }))
  const maxPlanCount = Math.max(...planChart.map(item => item.value), 1)
  const operationalChart = [
    {
      label: "Successful requests",
      value: usageActivity?.successful_events || 0,
      color: "var(--color-emerald-500)",
    },
    {
      label: "Failed requests",
      value: usageActivity?.failed_events || 0,
      color: "var(--color-red-500)",
    },
  ]
  const maxOperationalValue = Math.max(
    ...operationalChart.map(item => item.value),
    1
  )
  const aiChart = usageActivity?.ai_credit_segments || []
  const maxAiCredits = Math.max(
    ...aiChart.map(item => item.credits),
    1
  )
  const visiblePlatformUsers = platformUsers.slice(0, USER_PAGE_SIZE)
  const canView = (permission: string) =>
    adminAccess?.full_access === true ||
    adminAccess?.permissions.includes(permission) === true
  const showSection = (permission: string) => canView(permission) && sectionNeedsPermission(activeSection, permission)

  if (!user) {
    return null
  }

  return (
    <main className="platform-admin-layout min-h-screen bg-gray-50 px-4 py-6 text-gray-900 sm:px-8">
      <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col">
        <header className="flex flex-col gap-4 border-b border-gray-200 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">
              Platform Admin
            </h1>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <div className="text-right text-xs text-gray-500">
              <p className="font-medium text-gray-800">
                {user.fullName ?? "Platform owner"}
              </p>
              <p>{currentUserEmail ?? ""}</p>
            </div>
            <button
              type="button"
              onClick={() => void signOut({ redirectUrl: AUTH_REDIRECTS.afterSignOut })}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-100"
            >
              <LogOut size={16} />
              Sign out
            </button>
            <UserButton />
            <button
              type="button"
              onClick={refreshSection}
              disabled={loading || editorBusy}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw size={16} />
              Refresh
            </button>
          </div>
        </header>

        {adminAccess?.allowed && <nav aria-label="Platform administration" className="sticky top-0 z-10 flex flex-wrap gap-x-5 gap-y-1 border-b border-gray-200 bg-gray-50 py-2">
          {availableSections.map(section => <button type="button" key={section.id}
            aria-current={activeSection === section.id ? "page" : undefined}
            disabled={editorBusy}
            onClick={() => selectSection(section.id)}
            className={`min-h-10 border-b-2 px-1 text-sm ${activeSection === section.id ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-gray-600 hover:text-gray-900"}`}>
            {section.label}
          </button>)}
        </nav>}

        {loading && (
          <div className="mt-8 rounded-xl border border-gray-200 bg-white px-5 py-4 text-sm text-gray-600">
            Loading {adminSections.find(section => section.id === activeSection)?.label.toLowerCase()}...
          </div>
        )}

        {!loading && error && (
          <div className="mt-8 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
            {error}
          </div>
        )}

        {adminAccessLoading && !loading && (
          <div className="mt-8 rounded-xl border border-gray-200 bg-white px-5 py-4 text-sm text-gray-600">
            Loading platform admin permissions...
          </div>
        )}

        {!adminAccessLoading && adminAccessError && (
          <div className="mt-8 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
            {adminAccessError}
          </div>
        )}

        {!loading && !adminAccessLoading && !error && adminAccess?.allowed && (
          <>
            {adminAccess.full_access && activeSection === "white_label" && <>
              <WhiteLabelAvailabilityPanel userId={user.id} onCustomDomainChange={enabled => setAdminAccess(current => current ? { ...current, custom_domain_enabled: enabled } : current)} />
              <details className="mt-8 border-t border-gray-200 pt-5" onToggle={event => { if (event.currentTarget.open) setOperatorSetupOpen(true) }}>
                <summary className="cursor-pointer text-sm font-semibold">Operator-managed applications</summary>
                {operatorSetupOpen && <WhiteLabelSetup userId={user.id} onNavigationChange={setOperatorNavigation} />}
              </details>
            </>}
            {activeSection === "workspaces" && <nav aria-label="Customer management" className="mt-5 flex flex-wrap gap-2">
              {([['accounts', 'Accounts'], ['workspaces', 'Workspaces'], ['connectors', 'Connector usage'], ['create', 'New workspace']] as const).map(([id, label]) =>
                <button key={id} type="button" aria-current={customerView === id ? "page" : undefined} onClick={() => setCustomerView(id)}
                  className={`min-h-10 border-b-2 px-3 text-sm ${customerView === id ? "border-blue-600 font-medium text-blue-700" : "border-transparent text-gray-600"}`}>{label}</button>)}
            </nav>}
            {activeSection === "workspaces" && canView("workspaces") && customerView === "connectors" && <ConnectorUsagePanel
              organizations={organizations}
              onViewWorkspaces={(sourceType, label, inUseOnly) => {
                setConnectorFilter({ sourceType, label, inUseOnly })
                setOrganizationSearch("")
                setCustomerView("workspaces")
              }}
            />}
            {overview && showSection("overview") && (
              <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <MetricCard
                label="Organizations"
                value={overview.organization_count}
                icon={<Users size={20} />}
              />
              <MetricCard
                label="Members"
                value={overview.member_count}
                icon={<Users size={20} />}
              />
              <MetricCard
                label="Datasets"
                value={overview.dataset_count}
                icon={<Database size={20} />}
              />
              <MetricCard
                label="Decisions"
                value={overview.decision_count}
                icon={<FileCheck2 size={20} />}
              />
              <MetricCard
                label="Recommendations"
                value={overview.recommendation_count}
                icon={<BrainCircuit size={20} />}
              />
              <MetricCard
                label="Evaluated decisions"
                value={overview.evaluated_decision_count}
                icon={<Gauge size={20} />}
              />
              <MetricCard
                label="Recorded lessons"
                value={overview.lesson_count}
                icon={<FileCheck2 size={20} />}
              />
              <MetricCard
                label="Alert deliveries"
                value={overview.alert_delivery_count}
                icon={<Mail size={20} />}
              />
              <MetricCard
                label="Failed alert deliveries"
                value={overview.failed_alert_delivery_count}
                icon={<Mail size={20} />}
              />
              <MetricCard
                label="Retained request activity"
                value={overview.usage_event_count}
                icon={<Activity size={20} />}
              />
              </div>
            )}

            {showSection("analytics") && <section className="mt-8 border-t border-gray-200">
              <div className="border-b border-gray-200 px-5 py-4">
                <div className="flex items-center gap-3">
                  <BarChart3 className="text-blue-600" size={20} />
                  <div>
                    <h2 className="font-semibold">Platform analysis</h2>
                    <p className="mt-1 text-sm text-gray-500">
                      A working view of workspace mix, request health, and AI credit consumption for the selected usage period.
                    </p>
                  </div>
                </div>
              </div>
              <div className="grid gap-6 p-5 lg:grid-cols-3">
                <div>
                  <h3 className="text-sm font-medium text-gray-900">
                    Workspaces by plan
                  </h3>
                  <div className="mt-4 space-y-3">
                    {planChart.map(item => (
                      <div key={item.label}>
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <span className="text-gray-600">{item.label}</span>
                          <span className="font-medium text-gray-900">{formatCount(item.value)}</span>
                        </div>
                        <div className="mt-1">
                          <MetricBar value={item.value} max={maxPlanCount} color="var(--color-blue-500)" height={8} radius={4} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-medium text-gray-900">
                    Request health
                  </h3>
                  <div className="mt-4 space-y-3">
                    {operationalChart.map(item => (
                      <div key={item.label}>
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <span className="text-gray-600">{item.label}</span>
                          <span className="font-medium text-gray-900">{formatCount(item.value)}</span>
                        </div>
                        <div className="mt-1">
                          <MetricBar value={item.value} max={maxOperationalValue} color={item.color} height={8} radius={4} />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-medium text-gray-900">
                    AI credits by customer type
                  </h3>
                  {aiChart.length === 0 ? (
                    <p className="mt-4 text-sm text-gray-500">
                      No AI credit activity for this period.
                    </p>
                  ) : (
                    <div className="mt-4 space-y-3">
                      {aiChart.map(item => (
                        <div key={item.segment}>
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="capitalize text-gray-600">{item.segment}</span>
                            <span className="font-medium text-gray-900">{formatCount(item.credits)}</span>
                          </div>
                          <div className="mt-1">
                            <MetricBar value={item.credits} max={maxAiCredits} color="var(--color-amber-500)" height={8} radius={4} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>}

            {activeSection === "workspaces" && canView("workspaces") && customerView === "create" && <section className="mt-6 border-t border-gray-200">
              <div className="border-b border-blue-100 px-5 py-4">
                <div className="flex items-center gap-3">
                  <Building2 className="text-blue-600" size={20} />
                  <div>
                    <h2 className="font-semibold">Provision customer workspace</h2>
                    <p className="mt-1 text-sm text-gray-600">
                      Create a workspace for an evaluation customer, set access expiry, and prepare owner/member invitations.
                    </p>
                  </div>
                </div>
              </div>
              <form
                className="grid gap-4 p-5 md:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  void handleProvisionWorkspace()
                }}
              >
                <label className="text-xs font-medium text-gray-700">
                  Workspace name
                  <input
                    required
                    value={provisionForm.name}
                    onChange={(event) => setProvisionForm(currentForm => ({
                      ...currentForm,
                      name: event.target.value,
                    }))}
                    placeholder="Acme evaluation workspace"
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                  />
                </label>
                <label className="text-xs font-medium text-gray-700">
                  Workspace owner email
                  <input
                    required
                    type="email"
                    value={provisionForm.owner_email}
                    onChange={(event) => setProvisionForm(currentForm => ({
                      ...currentForm,
                      owner_email: event.target.value,
                    }))}
                    placeholder="owner@customer.com"
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                  />
                </label>
                <label className="text-xs font-medium text-gray-700">
                  Plan
                  <select
                    value={provisionForm.plan}
                    onChange={(event) => setProvisionForm(currentForm => ({
                      ...currentForm,
                      plan: event.target.value,
                    }))}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                  >
                    <option value="free">Free evaluation</option>
                    {visibleSubscriptionPriceRows.map(plan => <option key={plan.key} value={plan.key}>{plan.name}</option>)}
                  </select>
                </label>
                <label className="text-xs font-medium text-gray-700">
                  Billing/access expiration
                  <span className="relative mt-1 block">
                    <CalendarDays
                      size={16}
                      className="pointer-events-none absolute left-3 top-2.5 text-gray-400"
                    />
                    <input
                      type="date"
                      value={provisionForm.billing_expires_at}
                      onChange={(event) => setProvisionForm(currentForm => ({
                        ...currentForm,
                        billing_expires_at: event.target.value,
                      }))}
                      className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm font-normal text-gray-900"
                    />
                  </span>
                </label>
                <label className="text-xs font-medium text-gray-700 md:col-span-2">
                  Member emails (optional)
                  <textarea
                    value={provisionForm.member_emails}
                    onChange={(event) => setProvisionForm(currentForm => ({
                      ...currentForm,
                      member_emails: event.target.value,
                    }))}
                    placeholder="One email per line or separated by commas"
                    rows={2}
                    className="mt-1 w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                  />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-2">
                  <div>
                    {provisionError && (
                      <p className="text-sm text-red-700">{provisionError}</p>
                    )}
                    {provisionMessage && (
                      <p className="text-sm text-green-700">{provisionMessage}</p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={
                      provisioning ||
                      !provisionForm.name.trim() ||
                      !provisionForm.owner_email.trim()
                    }
                    className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {provisioning ? "Creating workspace..." : "Create workspace"}
                  </button>
                </div>
              </form>
            </section>}

            {showSection("credit_settings") && <section className="mt-6 border-t border-gray-200">
              <div className="border-b border-gray-200 px-5 py-4">
                <h2 className="font-semibold">Billing and AI credit pricing</h2>
                <p className="mt-1 text-sm text-gray-500">
                  Set monthly and annual prices for Professional and Agency. Existing subscriptions keep their Stripe prices. Additional plans appear only when enabled under White label.
                </p>
              </div>

              {creditSettingsLoading && (
                <p className="px-5 py-4 text-sm text-gray-600">
                  Loading credit settings...
                </p>
              )}

              {!creditSettingsLoading && creditSettingsError && (
                <p role="alert" className="px-5 py-4 text-sm text-red-700">
                  {creditSettingsError}
                </p>
              )}

              {!creditSettingsLoading && creditSettings && (
                <form
                  className="space-y-5 p-5"
                  onSubmit={(event) => {
                    void handleSaveCreditSettings(event)
                  }}
                >
                  <div>
                    <h3 className="text-sm font-semibold">Subscription plans</h3>
                    <p className="mt-1 text-xs text-gray-500">Amounts are in CAD cents. Select matching recurring prices from Stripe.</p>
                    <div className="mt-4 divide-y divide-gray-200 border-y border-gray-200">
                      {visibleSubscriptionPriceRows.map(plan => (
                        <div key={plan.key} className="grid min-w-0 gap-4 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                          <h4 className="text-sm font-medium">{plan.name}</h4>
                          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                            {(["monthly", "annual"] as const).map(interval => {
                              const amountKey = `${plan.key}_${interval}_price_cents` as keyof typeof creditForm
                              const stripeKey = `${plan.key}_${interval === "annual" ? "annual_" : ""}price_id` as keyof typeof creditForm
                              return <div key={interval} className="min-w-0 space-y-3">
                                <label className="block text-xs font-medium text-gray-600">
                                  {interval === "monthly" ? "Monthly price (CAD cents)" : "Annual price (CAD cents)"}
                                  <input aria-label={`${plan.name} ${interval} price (CAD cents)`} type="number" min="0" step="1" required value={creditForm[amountKey]}
                                    onChange={event => setCreditForm(form => ({ ...form, [amountKey]: event.target.value }))}
                                    className="mt-1 h-10 w-full rounded-md border border-gray-300 px-3 text-sm font-normal" />
                                </label>
                                <label className="block text-xs font-medium text-gray-600">
                                  {interval === "monthly" ? "Monthly Stripe price ID" : "Annual Stripe price ID"}
                                  <input aria-label={`${plan.name} ${interval} Stripe price ID`} value={creditForm[stripeKey]} placeholder="price_..."
                                    onChange={event => setCreditForm(form => ({ ...form, [stripeKey]: event.target.value }))}
                                    className="mt-1 h-10 w-full rounded-md border border-gray-300 px-3 text-sm font-normal" />
                                </label>
                              </div>
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <h3 className="text-sm font-semibold">AI credit allowances</h3>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {creditSettingFields.map((field) => (
                      <label
                        key={field.key}
                        className="text-xs font-medium text-gray-600"
                      >
                        {field.label}
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={creditForm[field.key]}
                          onChange={(event) => setCreditForm(currentForm => ({
                            ...currentForm,
                            [field.key]: event.target.value,
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="border-t border-gray-100 pt-5">
                    <h3 className="text-sm font-semibold text-gray-900">Additional workspace and AI bundle prices</h3>
                    <p className="mt-1 text-xs text-gray-500">Enter amounts in CAD cents. The monthly AI pack renews with the subscription; the one-time top-up does not.</p>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {visiblePriceFields.filter(field => !subscriptionPriceRows.some(plan => field.key.startsWith(`${plan.key}_`))).map((field) => (
                        <label
                          key={field.key}
                          className="text-xs font-medium text-gray-600"
                        >
                          {field.label}
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={creditForm[field.key]}
                            onChange={(event) => setCreditForm(currentForm => ({
                              ...currentForm,
                              [field.key]: event.target.value,
                            }))}
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-gray-100 pt-5">
                    <h3 className="text-sm font-semibold text-gray-900">Stripe price IDs</h3>
                    <p className="mt-1 text-xs text-gray-500">Create or select the matching Stripe prices first, then save their IDs here so checkout charges the configured amount.</p>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {visibleStripeFields.filter(field => !subscriptionPriceRows.some(plan => field.key.startsWith(`${plan.key}_`))).map((field) => (
                        <label
                          key={field.key}
                          className="text-xs font-medium text-gray-600"
                        >
                          {field.label}
                          <input
                            type="text"
                            value={creditForm[field.key]}
                            onChange={(event) => setCreditForm(currentForm => ({
                              ...currentForm,
                              [field.key]: event.target.value,
                            }))}
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
                    <p className="text-sm text-gray-500">
                      {creditSettings.source === "database"
                        ? "Using platform-saved allocations."
                        : "Using environment/default allocations until saved here."}
                    </p>
                    <button
                      type="submit"
                      disabled={creditSettingsSaving}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {creditSettingsSaving ? "Saving..." : "Save pricing and credits"}
                    </button>
                  </div>
                  {creditSettingsMessage && (
                    <p className="text-sm text-green-700">
                      {creditSettingsMessage}
                    </p>
                  )}
                </form>
              )}
            </section>}

            {showSection("analytics") && <section className="mt-6 border-t border-gray-200">
              <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <div className="flex items-center gap-3">
                    <Activity className="text-blue-600" size={20} />
                    <h2 className="font-semibold">Product usage activity</h2>
                  </div>
                  <p className="mt-1 text-sm text-gray-500">
                    Request activity from available logs, up to 30 days. These logs do not identify users or workspaces. The selected period also filters AI credit usage.
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-xs font-medium text-gray-600">
                    Period
                    <select
                      value={usagePeriodDays}
                      onChange={(event) => {
                        setUsageActivityLoading(true)
                        setUsagePeriodDays(event.target.value)
                      }}
                      className="mt-1 block rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                    >
                      <option value="7">Last 7 days</option>
                      <option value="30">Last 30 days</option>
                      <option value="90">Last 90 days</option>
                      <option value="365">Last 12 months</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      void refreshUsageActivity()
                    }}
                    disabled={usageActivityLoading}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw size={15} />
                    Refresh
                  </button>
                  <button
                    type="button"
                    disabled={!usageActivity || visibleUsageEvents.length === 0}
                    onClick={() => {
                      downloadCsv(
                        "decisionate-usage-activity.csv",
                        [
                          "id",
                          "created_at",
                          "method",
                          "route",
                          "status_code",
                          "duration_ms",
                        ],
                        visibleUsageEvents.map(event => [
                          event.id,
                          event.created_at,
                          event.method,
                          event.route,
                          event.status_code,
                          event.duration_ms,
                        ])
                      )
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Download size={15} />
                    CSV
                  </button>
                </div>
              </div>

              {usageActivityLoading && (
                <p className="px-5 py-4 text-sm text-gray-600">
                  Loading usage activity...
                </p>
              )}

              {!usageActivityLoading && usageActivityError && (
                <p className="px-5 py-4 text-sm text-red-700">
                  {usageActivityError}
                </p>
              )}

              {!usageActivityLoading && !usageActivityError && usageActivity && (
                <>
                  <div className="grid gap-3 border-b border-gray-200 p-5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="text-xs text-gray-500">Events</p>
                      <p className="mt-1 text-xl font-semibold">{formatCount(usageActivity.total_events)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">Successful</p>
                      <p className="mt-1 text-xl font-semibold text-green-700">{formatCount(usageActivity.successful_events)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">Failed</p>
                      <p className="mt-1 text-xl font-semibold text-red-700">{formatCount(usageActivity.failed_events)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">Avg response</p>
                      <p className="mt-1 text-xl font-semibold">{formatCount(usageActivity.average_duration_ms)} ms</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">AI requests</p>
                      <p className="mt-1 text-xl font-semibold">{formatCount(usageActivity.ai_requests)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500">AI credits</p>
                      <p className="mt-1 text-xl font-semibold">{formatCount(usageActivity.ai_credits)}</p>
                      <p className="mt-1 text-xs text-gray-500">{formatCount(usageActivity.ai_tokens)} tokens</p>
                    </div>
                  </div>

                  <div className="border-b border-gray-200 p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex items-start gap-3">
                        <Coins className="mt-0.5 text-blue-600" size={20} />
                        <div>
                          <h3 className="font-medium text-gray-900">
                            AI credit consumption
                          </h3>
                          <p className="mt-1 text-sm text-gray-500">
                            Actual completed AI charges grouped by customer type, user, and workspace.
                          </p>
                        </div>
                      </div>
                      <label className="text-xs font-medium text-gray-600 sm:shrink-0">
                        Search AI credits
                        <input
                          value={usageCreditSearch}
                          onChange={(event) => setUsageCreditSearch(event.target.value)}
                          placeholder="Type, user, or workspace"
                          className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 sm:w-52"
                        />
                      </label>
                    </div>

                    <div className="mt-4 grid gap-6 lg:grid-cols-2">
                      <div>
                        <h4 className="text-sm font-medium text-gray-900">
                          By customer type
                        </h4>
                        <div className="mt-3 overflow-x-auto">
                          <table className="min-w-full text-left text-sm">
                            <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
                              <tr>
                                <th className="py-2 pr-3 font-medium">Type</th>
                                <th className="py-2 pr-3 font-medium">Credits</th>
                                <th className="py-2 pr-3 font-medium">Users</th>
                                <th className="py-2 font-medium">Workspaces</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {visibleUsageSegments.map((segment) => (
                                <tr key={segment.segment}>
                                  <td className="py-2 pr-3 font-medium text-gray-800">
                                    {segment.segment}
                                  </td>
                                  <td className="py-2 pr-3 text-gray-700">
                                    {formatCount(segment.credits)}
                                  </td>
                                  <td className="py-2 pr-3 text-gray-700">
                                    {formatCount(segment.active_users)}
                                  </td>
                                  <td className="py-2 text-gray-700">
                                    {formatCount(segment.workspaces)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {visibleUsageSegments.length === 0 && (
                          <p className="mt-3 text-sm text-gray-500">
                            {usageActivity.ai_credit_segments.length === 0
                              ? "No customer-type AI consumption recorded for this period."
                              : "No customer types match this search."}
                          </p>
                        )}
                      </div>

                      <div>
                        <h4 className="text-sm font-medium text-gray-900">
                          Highest-consuming users
                        </h4>
                        {visibleUsageUsers.length === 0 ? (
                          <p className="mt-3 text-sm text-gray-500">
                            {usageActivity.ai_credit_users.length === 0
                              ? "No completed AI charges recorded for this period."
                              : "No users match this search."}
                          </p>
                        ) : (
                          <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-gray-200">
                            <table className="min-w-full text-left text-sm">
                              <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                                <tr>
                                  <th className="px-3 py-2 font-medium">User</th>
                                  <th className="px-3 py-2 font-medium">Type</th>
                                  <th className="px-3 py-2 font-medium">Credits</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-100">
                                {visibleUsageUsers.map((entry) => (
                                  <tr key={`${entry.segment}-${entry.user_id}`}>
                                    <td
                                      className="max-w-40 truncate px-3 py-2 text-xs text-gray-700"
                                      title={entry.user_id}
                                    >
                                      {entry.user_id}
                                      {!entry.attributed && (
                                        <span className="block text-[10px] text-gray-400">
                                          Workspace-attributed activity
                                        </span>
                                      )}
                                    </td>
                                    <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-600">
                                      {entry.segment}
                                    </td>
                                    <td className="whitespace-nowrap px-3 py-2 text-xs font-medium text-gray-800">
                                      {formatCount(entry.credits)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-6">
                      <h4 className="text-sm font-medium text-gray-900">
                        Highest-consuming workspaces and clients
                      </h4>
                      {visibleUsageWorkspaces.length === 0 ? (
                        <p className="mt-3 text-sm text-gray-500">
                          {usageActivity.ai_credit_workspaces.length === 0
                            ? "No workspace AI consumption recorded for this period."
                            : "No workspaces match this search."}
                        </p>
                      ) : (
                        <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
                          <table className="min-w-full text-left text-sm">
                            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                              <tr>
                                <th className="px-3 py-2 font-medium">Workspace</th>
                                <th className="px-3 py-2 font-medium">Type</th>
                                <th className="px-3 py-2 font-medium">Credits</th>
                                <th className="px-3 py-2 font-medium">Users</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {visibleUsageWorkspaces.map((workspace) => (
                                <tr key={workspace.workspace_id}>
                                  <td
                                    className="max-w-64 truncate px-3 py-2 text-xs text-gray-700"
                                    title={workspace.workspace_id}
                                  >
                                    {workspace.organization_name || workspace.workspace_id}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-600">
                                    {workspace.segment}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-xs font-medium text-gray-800">
                                    {formatCount(workspace.credits)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-600">
                                    {formatCount(workspace.active_users)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid items-stretch gap-6 p-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                    <div className="flex h-full min-h-0 flex-col">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <h3 className="font-medium text-gray-900">Most-used product routes</h3>
                        <label className="text-xs font-medium text-gray-600 sm:shrink-0">
                          Search routes
                          <input
                            value={routeSearch}
                            onChange={(event) => setRouteSearch(event.target.value)}
                            placeholder="Route or method"
                            className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 sm:w-48"
                          />
                        </label>
                      </div>
                      {visibleTopRoutes.length === 0 ? (
                        <div className="mt-3 min-h-80 max-h-80 flex-1 rounded-lg border border-gray-200 p-3">
                          <p className="text-sm text-gray-500">
                            {usageActivity.top_routes.length === 0
                              ? "No usage recorded for this period."
                              : "No routes match this search."}
                          </p>
                        </div>
                      ) : (
                        <div className="mt-3 min-h-80 max-h-80 flex-1 overflow-auto rounded-lg border border-gray-200">
                          <table className="min-w-full text-left text-sm">
                            <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
                              <tr>
                                <th className="py-2 pr-3 font-medium">Route</th>
                                <th className="py-2 pr-3 font-medium">Events</th>
                                <th className="py-2 font-medium">Failed</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {visibleTopRoutes.map((route) => (
                                <tr key={`${route.method}-${route.route}`}>
                                  <td className="py-2 pr-3 font-mono text-xs text-gray-700">
                                    {route.method} {route.route}
                                  </td>
                                  <td className="py-2 pr-3 text-gray-700">{formatCount(route.event_count)}</td>
                                  <td className={`py-2 ${route.failed_count ? "text-red-700" : "text-gray-500"}`}>
                                    {formatCount(route.failed_count)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <div className="flex h-full min-h-0 flex-col">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <h3 className="font-medium text-gray-900">Recent activity</h3>
                        <label className="text-xs font-medium text-gray-600 sm:shrink-0">
                          Search activity
                          <input
                            value={recentActivitySearch}
                            onChange={(event) => setRecentActivitySearch(event.target.value)}
                            placeholder="Route, method, status"
                            className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 sm:w-52"
                          />
                        </label>
                      </div>
                      {visibleUsageEvents.length === 0 ? (
                        <div className="mt-3 min-h-80 flex-1 rounded-lg border border-gray-200 p-3">
                          <p className="text-sm text-gray-500">
                            {(usageActivity?.recent_events || []).length === 0
                              ? "No usage recorded for this period."
                              : "No activity matches this search."}
                          </p>
                        </div>
                      ) : (
                        <div className="mt-3 min-h-80 max-h-80 flex-1 overflow-auto rounded-lg border border-gray-200">
                          <table className="min-w-full text-left text-sm">
                            <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                              <tr>
                                <th className="px-3 py-2 font-medium">When</th>
                                <th className="px-3 py-2 font-medium">Activity</th>
                                <th className="px-3 py-2 font-medium">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {visibleUsageEvents.map((event) => (
                                <tr key={event.id}>
                                  <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-500">
                                    {event.created_at ? new Date(event.created_at).toLocaleString() : "Unknown"}
                                  </td>
                                  <td className="px-3 py-2 font-mono text-xs text-gray-700">
                                    {event.method} {event.route}
                                  </td>
                                  <td className={`whitespace-nowrap px-3 py-2 text-xs font-medium ${event.status_code >= 400 ? "text-red-700" : "text-green-700"}`}>
                                    {event.status_code} · {event.duration_ms} ms
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </section>}

            {overview && showSection("overview") && (
            <div className="mt-8 grid gap-4 lg:grid-cols-2">
              <section className="border-t border-gray-200 py-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <BrainCircuit className="text-blue-600" size={20} />
                    <h2 className="font-semibold">AI service</h2>
                  </div>
                  <button
                    type="button"
                    title="Refresh AI service status"
                    aria-label="Refresh AI service status"
                    disabled={aiStatusRefreshing}
                    onClick={() => setAiStatusRefreshKey(value => value + 1)}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <RefreshCw size={16} className={aiStatusRefreshing ? "animate-spin" : ""} />
                  </button>
                </div>
                {aiStatusError && <p role="alert" className="mt-3 text-sm text-amber-700">{aiStatusError} Displaying last known status.</p>}
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-gray-500">Provider</dt>
                    <dd className="mt-1 break-words font-medium">
                      {overview.ai_status.provider || "Not configured"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Model</dt>
                    <dd className="mt-1 break-words font-medium">
                      {overview.ai_status.model || "Not configured"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-gray-500">Status</dt>
                    <dd className={`mt-1 font-medium ${overview.ai_status.configured ? "text-green-700" : "text-amber-700"}`}>
                      {overview.ai_status.configured ? "Configured" : "Rules fallback active"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Recommendations evaluated</dt>
                    <dd className="mt-1 font-medium">
                      {formatCount(overview.evaluated_recommendation_count)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Successful recommendations</dt>
                    <dd className="mt-1 font-medium">
                      {formatCount(overview.successful_recommendation_count)}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-gray-500">Recommendation success rate</dt>
                    <dd className="mt-1 font-medium">
                      {overview.recommendation_success_rate === null ||
                      overview.recommendation_success_rate === undefined
                        ? "Not enough classified outcomes"
                        : `${overview.recommendation_success_rate.toLocaleString()}%`}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="border-t border-gray-200 py-5">
                <div className="flex items-center gap-3">
                  <Mail className="text-blue-600" size={20} />
                  <h2 className="font-semibold">Alert service</h2>
                </div>
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-gray-500">Decisionate email provider</dt>
                    <dd className={`mt-1 font-medium ${overview.alert_status?.server_smtp_configured ? "text-green-700" : "text-amber-700"}`}>
                      {overview.alert_status?.server_smtp_configured ? "Configured" : "Not configured"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Scheduler secret</dt>
                    <dd className={`mt-1 font-medium ${overview.alert_status?.scheduler_configured ? "text-green-700" : "text-amber-700"}`}>
                      {overview.alert_status?.scheduler_configured ? "Configured" : "Not configured"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    {canView("email_settings") && <button type="button" onClick={() => selectSection("email")} className="inline-flex items-center gap-2 text-sm font-medium text-blue-700"><Mail size={15} />Manage email delivery</button>}
                  </div>
                </dl>
              </section>
            </div>
            )}

            {adminAccess.full_access && activeSection === "marketing" && <MarketingAdmin userId={user.id} onNavigationChange={setMarketingNavigation} />}
            {showSection("email_settings") && <section className="mt-6 border-t border-gray-200 py-5">
              <div className="flex items-start gap-3">
                <Mail className="mt-0.5 text-blue-600" size={20} />
                <div>
                  <h2 className="font-semibold">Decisionate email delivery</h2>
                  <p className="mt-1 text-sm text-gray-500">
                    Configure the provider used for Decisionate system email,
                    including support, signup, subscription, and AI credit messages.
                    Workspace alerts use this same platform-managed provider.
                  </p>
                </div>
              </div>

              {emailSettingsLoading && (
                <p className="mt-5 text-sm text-gray-600">
                  Loading email settings...
                </p>
              )}

              {!emailSettingsLoading && emailSettingsError && (
                <p className="mt-5 text-sm text-red-700">
                  {emailSettingsError}
                </p>
              )}

              {!emailSettingsLoading && !emailSettingsError && emailSettings && (
                <form
                  className="mt-5 space-y-4"
                  onSubmit={(event) => {
                    void handleSaveEmailSettings(event)
                  }}
                >
                  <div className="grid gap-4 md:grid-cols-[12rem_minmax(0,1fr)]">
                    <label className="text-xs font-medium text-gray-600">
                      Delivery provider
                      <select
                        value={emailForm.provider}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          provider: event.target.value as "smtp" | "resend",
                        }))}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      >
                        <option value="resend">Resend</option>
                        <option value="smtp">SMTP</option>
                      </select>
                    </label>
                    <p className="self-end text-xs text-gray-500">
                      Resend is recommended for Decisionate-owned system mail.
                      Workspace users manage recipients and schedules only.
                    </p>
                  </div>

                  {emailForm.provider === "resend" && (
                    <div className="grid gap-4 md:grid-cols-3">
                      <label className="text-xs font-medium text-gray-600">
                        Resend API key
                        <input
                          type="password"
                          value={emailForm.resend_api_key}
                          onChange={(event) => setEmailForm(currentForm => ({
                            ...currentForm,
                            resend_api_key: event.target.value,
                            clear_resend_api_key: false,
                          }))}
                          placeholder={emailSettings.resend_api_key_set ? "Saved key" : "re_..."}
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                      <label className="text-xs font-medium text-gray-600">
                        Resend sender email
                        <input
                          type="email"
                          value={emailForm.resend_from_email}
                          onChange={(event) => setEmailForm(currentForm => ({
                            ...currentForm,
                            resend_from_email: event.target.value,
                          }))}
                          placeholder="no-reply@decisionate.ca"
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                      <label className="text-xs font-medium text-gray-600">
                        Resend sender name
                        <input
                          value={emailForm.resend_from_name}
                          onChange={(event) => setEmailForm(currentForm => ({
                            ...currentForm,
                            resend_from_name: event.target.value,
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                    </div>
                  )}

                  <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_8rem]">
                    <label className="text-xs font-medium text-gray-600">
                      SMTP host
                      <input
                        value={emailForm.smtp_host}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_host: event.target.value,
                        }))}
                        placeholder="smtp.example.com"
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>
                    <label className="text-xs font-medium text-gray-600">
                      Port
                      <input
                        type="number"
                        min="1"
                        max="65535"
                        value={emailForm.smtp_port}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_port: event.target.value,
                        }))}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="text-xs font-medium text-gray-600">
                      SMTP username
                      <input
                        value={emailForm.smtp_username}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_username: event.target.value,
                        }))}
                        autoComplete="username"
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>
                    <label className="text-xs font-medium text-gray-600">
                      SMTP password
                      <input
                        type="password"
                        value={emailForm.smtp_password}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_password: event.target.value,
                          clear_password: false,
                        }))}
                        autoComplete="new-password"
                        placeholder={emailSettings.smtp_password_set ? "Saved password" : "Enter password"}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="text-xs font-medium text-gray-600">
                      Sender email
                      <input
                        type="email"
                        value={emailForm.smtp_from_email}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_from_email: event.target.value,
                        }))}
                        placeholder="no-reply@decisionate.ca"
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>
                    <label className="text-xs font-medium text-gray-600">
                      Sender name
                      <input
                        value={emailForm.smtp_from_name}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_from_name: event.target.value,
                        }))}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-sm text-gray-700">
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={emailForm.smtp_use_tls}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_use_tls: event.target.checked,
                          smtp_use_ssl: event.target.checked ? false : currentForm.smtp_use_ssl,
                        }))}
                        className="rounded border-gray-300 text-blue-600"
                      />
                      Use TLS
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={emailForm.smtp_use_ssl}
                        onChange={(event) => setEmailForm(currentForm => ({
                          ...currentForm,
                          smtp_use_ssl: event.target.checked,
                          smtp_use_tls: event.target.checked ? false : currentForm.smtp_use_tls,
                        }))}
                        className="rounded border-gray-300 text-blue-600"
                      />
                      Use SSL
                    </label>
                    {emailSettings.smtp_password_set && (
                      <label className="inline-flex items-center gap-2 text-gray-500">
                        <input
                          type="checkbox"
                          checked={emailForm.clear_password}
                          onChange={(event) => setEmailForm(currentForm => ({
                            ...currentForm,
                            clear_password: event.target.checked,
                            smtp_password: event.target.checked ? "" : currentForm.smtp_password,
                          }))}
                          className="rounded border-gray-300 text-blue-600"
                        />
                        Clear saved password
                      </label>
                    )}
                    {emailSettings.resend_api_key_set && (
                      <label className="inline-flex items-center gap-2 text-gray-500">
                        <input
                          type="checkbox"
                          checked={emailForm.clear_resend_api_key}
                          onChange={(event) => setEmailForm(currentForm => ({
                            ...currentForm,
                            clear_resend_api_key: event.target.checked,
                            resend_api_key: event.target.checked ? "" : currentForm.resend_api_key,
                          }))}
                          className="rounded border-gray-300 text-blue-600"
                        />
                        Clear saved Resend key
                      </label>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
                    <p className={`text-sm ${emailSettings.configured ? "text-green-700" : "text-amber-700"}`}>
                      {emailSettings.configured
                        ? `Configured via ${emailSettings.source === "database" ? "platform settings" : "environment fallback"}.`
                        : "Not configured. Set the selected provider credentials and sender before sending system email."}
                    </p>
                    <button
                      type="submit"
                      disabled={emailSettingsSaving}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {emailSettingsSaving ? "Saving..." : "Save email settings"}
                    </button>
                  </div>
                  {emailSettingsMessage && (
                    <p className="text-sm text-green-700">
                      {emailSettingsMessage}
                    </p>
                  )}
                </form>
              )}
            </section>}

            {showSection("maintenance") && <section className="mt-6 border-t border-amber-200 py-5">
              <div className="flex items-start gap-3">
                <Wrench className="mt-0.5 text-amber-700" size={20} />
                <div>
                  <h2 className="font-semibold">Maintenance announcement</h2>
                  <p className="mt-1 text-sm text-gray-600">
                    Publish a banner at the top of every workspace and email all recorded workspace owners. The scheduled time is shown in each user&apos;s local time.
                  </p>
                </div>
              </div>

              {maintenanceLoading && (
                <p className="mt-5 text-sm text-gray-600">
                  Loading maintenance settings...
                </p>
              )}

              {!maintenanceLoading && maintenanceError && (
                <p className="mt-5 text-sm text-red-700">
                  {maintenanceError}
                </p>
              )}

              {!maintenanceLoading && !maintenanceError && (
                <>
                  <form
                    className="mt-5 space-y-4"
                    onSubmit={(event) => {
                      void handleSaveMaintenance(event)
                    }}
                  >
                    <label className="block text-xs font-medium text-gray-600">
                      Maintenance message
                      <textarea
                        required
                        maxLength={4000}
                        value={maintenanceForm.message}
                        onChange={(event) => setMaintenanceForm(currentForm => ({
                          ...currentForm,
                          message: event.target.value,
                        }))}
                        placeholder="Decisionate will be unavailable while scheduled maintenance is performed."
                        className="mt-1 min-h-24 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                      />
                    </label>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="text-xs font-medium text-gray-600">
                        Maintenance date
                        <input
                          required
                          type="date"
                          value={maintenanceForm.date}
                          onChange={(event) => setMaintenanceForm(currentForm => ({
                            ...currentForm,
                            date: event.target.value,
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                      <label className="text-xs font-medium text-gray-600">
                        Maintenance time
                        <input
                          required
                          type="time"
                          value={maintenanceForm.time}
                          onChange={(event) => setMaintenanceForm(currentForm => ({
                            ...currentForm,
                            time: event.target.value,
                          }))}
                          className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 pt-4">
                      <p className="text-xs text-gray-500">
                        The date and time are entered in your browser&apos;s local timezone and converted for each workspace user.
                      </p>
                      <button
                        type="submit"
                        disabled={maintenanceSaving}
                        className="inline-flex items-center gap-2 rounded-lg bg-amber-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Send size={16} aria-hidden="true" />
                        {maintenanceSaving
                          ? "Saving..."
                          : maintenanceNotice
                            ? "Update and notify owners"
                            : "Publish maintenance notice"}
                      </button>
                    </div>
                  </form>

                  {maintenanceNotice && (
                    <div className="mt-5 rounded-lg border border-amber-200 bg-white p-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
                        Active workspace banner
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-gray-800">
                        {maintenanceNotice.message}
                      </p>
                      <p className="mt-2 text-xs text-gray-500">
                        Scheduled for {formatMaintenanceLocalTime(maintenanceNotice.scheduled_at)} (your local time)
                      </p>
                      <button
                        type="button"
                        disabled={maintenanceSaving}
                        onClick={() => {
                          void handleCompleteMaintenance()
                        }}
                        className="mt-4 inline-flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm font-medium text-green-800 transition hover:bg-green-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <CheckCircle2 size={16} aria-hidden="true" />
                        End maintenance and notify owners
                      </button>
                    </div>
                  )}

                  {maintenanceFeedback && (
                    <p className="mt-3 text-sm text-green-700">
                      {maintenanceFeedback}
                    </p>
                  )}
                </>
              )}
            </section>}

            {activeSection === "workspaces" && canView("workspaces") && customerView === "accounts" && <section className="mt-6 border-t border-gray-200">
              <div className="border-b border-gray-200 px-5 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 className="font-semibold">Customers</h2>
                    <p className="mt-1 text-sm text-gray-500">
                      Primary customer accounts and subscription status.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <label className="text-xs font-medium text-gray-600">
                      Account status
                      <select
                        value={customerStatusFilter}
                        onChange={(event) => setCustomerStatusFilter(event.target.value as typeof customerStatusFilter)}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 sm:w-36"
                      >
                        <option value="all">All accounts</option>
                        <option value="trial">Free trials</option>
                        <option value="trial_expired">Expired trials</option>
                        <option value="paid">Paid</option>
                        <option value="free">Free</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium text-gray-600">
                      Search customers
                      <input
                        value={customerSearch}
                        onChange={(event) => setCustomerSearch(event.target.value)}
                        placeholder="Search all customer details"
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 sm:w-64"
                      />
                    </label>
                  </div>
                </div>
                <p className="mt-3 text-xs text-gray-500">
                  Showing {formatCount(visibleCustomers.length)} of {formatCount(organizations.filter(organization => organization.plan !== "client").length)} customer accounts.
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-[1760px] divide-y divide-gray-200 text-left text-sm">
                  <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-5 py-3 font-medium">Customer</th>
                      <th className="px-5 py-3 font-medium">Business</th>
                      <th className="px-5 py-3 font-medium">Profile</th>
                      <th className="px-5 py-3 font-medium">Role and goal</th>
                      <th className="px-5 py-3 font-medium">Account</th>
                      <th className="px-5 py-3 font-medium">Billing</th>
                      <th className="px-5 py-3 font-medium">Workspaces</th>
                      <th className="px-5 py-3 font-medium">Usage and activity</th>
                      <th className="px-5 py-3 font-medium">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {visibleCustomers.map((customer) => {
                      const accountStatus = getCustomerAccountStatus(customer)
                      return (
                      <tr key={customer.id}>
                        <td className="max-w-56 px-5 py-3 align-top">
                          <p className="font-medium text-gray-900">{customer.name}</p>
                          <p className="mt-1 text-xs text-gray-700">
                            {customer.owner_name || "Owner name not provided"}
                          </p>
                          <p className="mt-1 break-all text-xs text-gray-500">
                            {customer.owner_email || customer.owner_user_id}
                          </p>
                          <p className="mt-1 text-xs text-gray-400">
                            Organization #{customer.id}
                          </p>
                        </td>
                        <td className="px-5 py-3 align-top text-gray-700">
                          <p>{formatAdminLabel(customer.business_type)}</p>
                          <p className="mt-1 text-xs text-gray-500">
                            {displayAdminValue(customer.country)}
                          </p>
                        </td>
                        <td className="max-w-40 px-5 py-3 align-top text-gray-700">
                          <p>{displayAdminValue(customer.industry)}</p>
                          <p className="mt-1 text-xs text-gray-500">
                            {displayAdminValue(customer.company_size)}
                          </p>
                        </td>
                        <td className="max-w-52 px-5 py-3 align-top text-gray-700">
                          <p>{displayAdminValue(customer.role)}</p>
                          <p className="mt-1 line-clamp-2 text-xs text-gray-500" title={customer.primary_goal || undefined}>
                            {displayAdminValue(customer.primary_goal)}
                          </p>
                        </td>
                        <td className="px-5 py-3 align-top text-gray-700">
                          <span className={`inline-flex rounded-full border px-2 py-1 text-xs font-medium ${customerStatusClasses(accountStatus)}`}>
                            {formatCustomerStatus(accountStatus)}
                          </span>
                          <p className="mt-2 font-medium">{planLabel(customer.plan)}</p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatAdminLabel(customer.subscription_status)}
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {accountStatus === "trial"
                              ? `Trial ends ${formatAdminDate(customer.trial_ends_at)}`
                              : accountStatus === "trial_expired"
                                ? `Trial ended ${formatAdminDate(customer.trial_ends_at)}`
                                : customer.billing_expires_at
                                  ? `Period ends ${formatAdminDate(customer.billing_expires_at)}`
                                  : "No period end"}
                          </p>
                        </td>
                        <td className="max-w-64 px-5 py-3 align-top text-gray-700">
                          <p>{formatAdminLabel(customer.billing_provider)}</p>
                          <p className="mt-1 text-xs text-gray-500">
                            {customer.billing_interval
                              ? `${formatAdminLabel(customer.billing_interval)} billing`
                              : "No billing interval"}
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            Period started: {formatAdminDate(customer.current_period_start)}
                          </p>
                          <p className="mt-2 break-all text-xs text-gray-500" title={customer.provider_customer_id || undefined}>
                            Customer ID: {displayAdminValue(customer.provider_customer_id)}
                          </p>
                          <p className="mt-1 break-all text-xs text-gray-500" title={customer.provider_subscription_id || undefined}>
                            Subscription ID: {displayAdminValue(customer.provider_subscription_id)}
                          </p>
                          <p className="mt-1 break-all text-xs text-gray-500" title={customer.price_id || undefined}>
                            Price ID: {displayAdminValue(customer.price_id)}
                          </p>
                          {customer.cancel_at_period_end && (
                            <p className="mt-1 text-xs font-medium text-amber-700">
                              Cancels at period end
                            </p>
                          )}
                          {customer.canceled_at && (
                            <p className="mt-1 text-xs text-gray-500">
                              Canceled {formatAdminDate(customer.canceled_at)}
                            </p>
                          )}
                        </td>
                        <td className="px-5 py-3 align-top text-gray-700">
                          <p>{formatCount(customer.client_workspace_count || 0)} managed client workspaces</p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCount(customer.member_count)} members
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCount(customer.additional_client_workspaces || 0)} additional purchased
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCount(customer.additional_ai_credit_packs || 0)} AI credit packs
                          </p>
                          {customer.agency_client_count && (
                            <p className="mt-1 text-xs text-gray-500">
                              Signup range: {customer.agency_client_count}
                            </p>
                          )}
                        </td>
                        <td className="max-w-64 px-5 py-3 align-top text-gray-700">
                          <p>{formatCount(customer.dataset_count)} datasets</p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCount(customer.decision_count)} decisions
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCount(customer.evaluated_decision_count)} evaluated decisions
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            AI credits: {formatCount(customer.ai_credits_used || 0)} used / {formatCount(customer.ai_credit_limit || 0)} limit
                          </p>
                          <p className="mt-1 text-xs text-gray-500">
                            {formatCount(customer.ai_credits_remaining || 0)} credits remaining
                          </p>
                          <p className="mt-2 text-xs text-gray-500">
                            Last activity: {formatAdminDateTime(customer.last_activity_at)}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 align-top text-gray-500">
                          <p>{formatAdminDate(customer.created_at)}</p>
                          <p className="mt-1 text-xs">
                            Trial started: {formatAdminDate(customer.trial_started_at)}
                          </p>
                        </td>
                      </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {visibleCustomers.length === 0 && (
                <p className="px-5 py-4 text-sm text-gray-500">
                  {customerSearch.trim() || customerStatusFilter !== "all"
                    ? "No customers match this search."
                    : "No customers are available."}
                </p>
              )}
            </section>}

            {activeSection === "workspaces" && canView("workspaces") && customerView === "workspaces" && <section className="mt-6 border-t border-gray-200">
              <div className="border-b border-gray-200 px-5 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 className="font-semibold">Workspaces</h2>
                    <p className="mt-1 text-sm text-gray-500">
                      All customer and client workspaces, their members, connectors and activity.
                    </p>
                  </div>
                  <label className="text-xs font-medium text-gray-600">
                    Search
                    <input
                      value={organizationSearch}
                      onChange={(event) => setOrganizationSearch(event.target.value)}
                      placeholder="Workspace, owner or connector"
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 sm:w-56"
                    />
                  </label>
                </div>
                {connectorFilter && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-gray-600">
                  <span>Connector: <strong className="font-semibold text-gray-900">{connectorFilter.label}</strong> ({formatCount(visibleOrganizations.length)} workspaces)</span>
                  <label className="inline-flex items-center gap-2"><input type="checkbox" checked={connectorFilter.inUseOnly} onChange={event => setConnectorFilter({ ...connectorFilter, inUseOnly: event.target.checked })} />In use only</label>
                  <button type="button" title="Clear connector filter" aria-label="Clear connector filter" onClick={() => setConnectorFilter(null)} className="inline-flex h-7 w-7 items-center justify-center rounded border border-gray-300 bg-white hover:bg-gray-50"><X size={14} /></button>
                </div>}
              </div>

              <div className="max-w-full overflow-x-auto" role="region" aria-label="Workspaces table" tabIndex={0}>
                <table className="admin-data-table min-w-[1352px] divide-y divide-gray-200 text-left text-sm">
                  <colgroup>
                    <col style={{ width: 164 }} />
                    <col style={{ width: 216 }} />
                    <col style={{ width: 112 }} />
                    <col style={{ width: 120 }} />
                    <col style={{ width: 88 }} />
                    <col style={{ width: 84 }} />
                    <col style={{ width: 240 }} />
                    <col style={{ width: 92 }} />
                    <col style={{ width: 92 }} />
                    <col style={{ width: 144 }} />
                  </colgroup>
                  <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th scope="col" className="px-5 py-3 font-medium">Organization</th>
                      <th scope="col" className="px-5 py-3 font-medium">Owner</th>
                      <th scope="col" className="px-5 py-3 font-medium">Plan</th>
                      <th scope="col" className="px-5 py-3 font-medium">Expires</th>
                      <th scope="col" className="admin-numeric px-5 py-3 font-medium">Members</th>
                      <th scope="col" className="admin-numeric px-5 py-3 font-medium">Datasets</th>
                      <th scope="col" className="px-5 py-3 font-medium">Connectors</th>
                      <th scope="col" className="admin-numeric px-5 py-3 font-medium">Decisions</th>
                      <th scope="col" className="admin-numeric px-5 py-3 font-medium">Evaluated</th>
                      <th scope="col" className="px-5 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {visibleOrganizations.map((organization) => (
                      <Fragment key={organization.id}>
                      <tr>
                        <td className="whitespace-nowrap px-5 py-3 font-medium text-gray-900">
                          <span className="block truncate" title={organization.name}>{organization.name}</span>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-gray-500">
                          {organization.owner_name && <span className="block truncate text-gray-900" title={organization.owner_name}>{organization.owner_name}</span>}
                          {organization.owner_email || organization.owner_account_id || !organization.owner_user_id.includes(":client:")
                            ? <AdminReference value={organization.owner_email || organization.owner_account_id || organization.owner_user_id} label="owner reference" />
                            : <span className="text-xs">No accepted owner</span>}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 capitalize text-gray-700">
                          {planLabel(organization.plan)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-gray-500">
                          {organization.billing_expires_at
                            ? new Date(organization.billing_expires_at).toLocaleDateString()
                            : "No expiry"}
                        </td>
                        <td className="admin-numeric px-5 py-3 text-gray-700">
                          {formatCount(organization.member_count)}
                        </td>
                        <td className="admin-numeric px-5 py-3 text-gray-700">
                          {formatCount(organization.dataset_count)}
                        </td>
                        <td className="px-5 py-3 text-gray-700">
                          <WorkspaceConnectors organization={organization} selectedSource={connectorFilter?.sourceType} />
                        </td>
                        <td className="admin-numeric px-5 py-3 text-gray-700">
                          {formatCount(organization.decision_count)}
                        </td>
                        <td className="admin-numeric px-5 py-3 text-gray-700">
                          {formatCount(organization.evaluated_decision_count)}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              title={`View members of ${organization.name}`}
                              aria-label={`View members of ${organization.name}`}
                              aria-expanded={selectedOrganizationId === organization.id}
                              onClick={() => {
                                void handleViewMembers(organization.id)
                              }}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-gray-300 text-gray-700 transition hover:bg-gray-50"
                            >
                              <Users size={15} />
                            </button>
                            <button
                              type="button"
                              title={`Delete ${organization.name}`}
                              aria-label={`Delete workspace ${organization.name}`}
                              aria-expanded={deleteConfirmationId === organization.id}
                              aria-controls={`workspace-delete-confirm-${organization.id}`}
                              disabled={destructiveActionId === `organization:${organization.id}`}
                              onClick={() => { void handleDeleteOrganization(organization) }}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-red-200 text-red-700 transition hover:bg-red-50 disabled:opacity-50"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {deleteConfirmationId === organization.id && (
                        <tr id={`workspace-delete-confirm-${organization.id}`}>
                          <td colSpan={10} className="border-y border-red-100 bg-red-50">
                            <div className="flex max-w-[calc(100vw-4rem)] flex-wrap items-center gap-3">
                              <label className="text-sm font-medium text-red-800" htmlFor={`workspace-delete-input-${organization.id}`}>
                                Delete {organization.name}
                              </label>
                                <input
                                  id={`workspace-delete-input-${organization.id}`}
                                  autoFocus
                                  aria-label={`Deletion confirmation for ${organization.name}`}
                                  value={deleteConfirmationText}
                                  onChange={(event) => setDeleteConfirmationText(event.target.value)}
                                  placeholder="Type DELETE WORKSPACE"
                                  className="w-56 rounded border border-red-300 bg-white px-2.5 py-2 text-xs text-gray-900"
                                />
                                <button
                                  type="button"
                                  disabled={
                                    destructiveActionId ===
                                      `organization:${organization.id}` ||
                                    deleteConfirmationText.trim() !== "DELETE WORKSPACE"
                                  }
                                  onClick={() => {
                                    void handleDeleteOrganization(organization)
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-red-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  <Trash2 size={13} />
                                  {destructiveActionId ===
                                  `organization:${organization.id}`
                                    ? "Deleting..."
                                    : "Confirm delete"}
                                </button>
                                <button
                                  type="button"
                                  title="Cancel workspace deletion"
                                  aria-label="Cancel workspace deletion"
                                  onClick={() => {
                                    setDeleteConfirmationId(null)
                                    setDeleteConfirmationText("")
                                    setDestructiveError("")
                                    setDestructiveMessage("")
                                    setDeleteModalOrganization(null)
                                  }}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                                >
                                  <X size={15} />
                                </button>
                            </div>
                          </td>
                        </tr>
                      )}
                      {selectedOrganizationId === organization.id && (
                        <tr>
                          <td
                            colSpan={10}
                            className="border-t border-blue-100 bg-blue-50/50 px-5 py-3"
                          >
                            {membersLoading && (
                              <p className="text-sm text-gray-600">
                                Loading workspace members...
                              </p>
                            )}
                            {!membersLoading && membersError && (
                              <p className="text-sm font-medium text-red-700">
                                {membersError}
                              </p>
                            )}
                            {!membersLoading && !membersError && (
                              <div className="space-y-2">
                                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                                  Workspace members ({visibleMembers.length})
                                </p>
                                {visibleMembers.length === 0 ? (
                                  <p className="text-sm text-gray-600">
                                    {members.length === 0
                                      ? "No members are currently recorded for this workspace."
                                      : "No members match this search."}
                                  </p>
                                ) : (
                                  <div className="flex flex-wrap gap-2">
                                    {visibleMembers.map((member) => (
                                      <span
                                        key={member.id}
                                        className="rounded-full border border-blue-100 bg-white px-3 py-1 text-xs text-gray-700"
                                      >
                                        {member.email || member.clerk_user_id} · {member.role}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {invites.length > 0 && (
                                  <p className="text-xs text-gray-500">
                                    Pending invites: {invites.length}
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

            {visibleOrganizations.length === 0 && (
                <p className="px-5 py-4 text-sm text-gray-500">
                  {organizationSearch.trim() || connectorFilter
                    ? "No workspaces match this search."
                    : "No workspaces are available."}
                </p>
              )}
              {destructiveError && (
                <p className="px-5 py-4 text-sm font-medium text-red-700">
                  {destructiveError}
                </p>
              )}
              {destructiveMessage && (
                <p className="px-5 py-4 text-sm font-medium text-emerald-700">
                  {destructiveMessage}
                </p>
              )}
            </section>}

            {showSection("users") && <section className="mt-6 border-t border-gray-200">
              <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="font-semibold">Users</h2>
                  <p className="mt-1 text-sm text-gray-500">
                    All accounts, including client owners, client users and unassigned users.
                  </p>
                </div>
                <div className="flex min-w-0 flex-wrap items-end gap-3">
                <label className="text-xs font-medium text-gray-600">
                  Search
                  <input
                    value={userSearch}
                    onChange={(event) => { setUserSearch(event.target.value); setUserPage(0) }}
                    placeholder="User, workspace, or role"
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 sm:w-64"
                  />
                </label>
                </div>
              </div>

              {adminAccess?.full_access && (
                <div className="border-b border-gray-200 bg-amber-50/60 px-5 py-4">
                  <div className="flex items-start gap-3">
                    <Users className="mt-0.5 text-amber-700" size={18} />
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold text-gray-900">
                        Add limited platform admins
                      </h3>
                      <p className="mt-1 text-sm text-gray-600">
                        Enter one email or internal/provider reference per line,
                        or separate multiple users with commas. The selected
                        admin cards will apply to everyone listed.
                      </p>
                      <form
                        className="mt-4 space-y-4"
                        onSubmit={(event) => {
                          event.preventDefault()
                          void handleAddPlatformAdministrator()
                        }}
                      >
                        <label className="block text-xs font-medium text-gray-700">
                          User emails or references
                          <textarea
                            required
                            rows={3}
                            value={adminTargetReference}
                            onChange={(event) => {
                              setAdminTargetReference(event.target.value)
                              setAdminGrantError("")
                            }}
                            placeholder={'admin@company.com\nsecond-admin@company.com'}
                            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                          />
                        </label>
                        <div>
                          <p className="text-xs font-medium text-gray-700">
                            Cards this admin can access
                          </p>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {adminAccess.available_permissions.map((permission) => (
                              <label
                                key={permission.key}
                                className="flex items-start gap-2 rounded-lg border border-amber-100 bg-white px-3 py-2 text-sm text-gray-700"
                              >
                                <input
                                  type="checkbox"
                                  checked={adminPermissionDraft.includes(permission.key)}
                                  onChange={(event) => {
                                    setAdminPermissionDraft(current =>
                                      event.target.checked
                                        ? [...current, permission.key]
                                        : current.filter(
                                            key => key !== permission.key
                                          )
                                    )
                                  }}
                                  className="mt-0.5 rounded border-gray-300 text-blue-600"
                                />
                                <span>{permission.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="text-sm">
                            {adminGrantError && (
                              <p className="text-red-700">{adminGrantError}</p>
                            )}
                            {adminGrantMessage && (
                              <p className="text-green-700">{adminGrantMessage}</p>
                            )}
                          </div>
                          <button
                            type="submit"
                            disabled={
                              adminGranting ||
                              adminTargetReference.trim().length === 0 ||
                              adminPermissionDraft.length === 0
                            }
                            className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {adminGranting ? "Saving access..." : "Add/update admin users"}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                </div>
              )}

              {adminAccess?.full_access && <details className="border-b border-gray-200 px-5 py-4">
                <summary className="cursor-pointer text-sm text-gray-600">Sign-in recovery</summary>
                <div className="py-4">{adminAccess?.full_access && user?.id && <UserEmailRepair userId={user.id} onRepaired={async () => {
                  setUserDirectoryRevision(value => value + 1)
                  await refreshAuditEvents()
                }} />}</div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <label className="flex-1 text-xs font-medium text-gray-700">
                    Link current sign-in to an internal account
                    <input
                      value={identityLinkTarget}
                      onChange={(event) => {
                        setIdentityLinkTarget(event.target.value)
                        setIdentityLinkError("")
                      }}
                      placeholder="usr_..."
                      className="mt-1 w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={identityLinking || !identityLinkTarget.trim()}
                    onClick={() => {
                      void handleLinkCurrentIdentity()
                    }}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {identityLinking ? "Linking..." : "Link account"}
                  </button>
                </div>
                <p className="mt-2 text-xs text-blue-900">
                  This changes only the sign-in alias. Datasets, decisions, and workspace ownership stay on the internal account.
                </p>
                {identityLinkError && (
                  <p className="mt-2 text-sm text-red-700">
                    {identityLinkError}
                  </p>
                )}
              </details>}

              {platformUsersLoading && (
                <p className="px-5 py-4 text-sm text-gray-600">
                  Loading users...
                </p>
              )}

              {!platformUsersLoading && platformUsersError && (
                <p className="px-5 py-4 text-sm text-red-700">
                  {platformUsersError}
                </p>
              )}

              {!platformUsersLoading && !platformUsersError && visiblePlatformUsers.length === 0 && (
                <p className="px-5 py-4 text-sm text-gray-500">
                  {userSearch.trim() ? "No users match this search." : "No users are available."}
                </p>
              )}

              {!platformUsersLoading && !platformUsersError && visiblePlatformUsers.length > 0 && (
                <div className="max-w-full overflow-x-auto" role="region" aria-label="Users table" tabIndex={0}>
                  <table className="admin-data-table min-w-[1140px] divide-y divide-gray-200 text-left text-sm">
                    <colgroup>
                      <col style={{ width: 204 }} />
                      <col style={{ width: 216 }} />
                      <col style={{ width: 176 }} />
                      <col style={{ width: 112 }} />
                      <col style={{ width: 192 }} />
                      <col style={{ width: 144 }} />
                      <col style={{ width: 96 }} />
                    </colgroup>
                    <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                      <tr>
                      <th scope="col" className="px-5 py-3 font-medium">Internal user</th>
                      <th scope="col" className="px-5 py-3 font-medium">Email</th>
                      <th scope="col" className="px-5 py-3 font-medium">Account type</th>
                      <th scope="col" className="admin-numeric px-5 py-3 font-medium">Workspaces</th>
                        <th scope="col" className="px-5 py-3 font-medium">Roles and admin cards</th>
                        <th scope="col" className="px-5 py-3 font-medium">Organizations</th>
                        <th scope="col" className="px-5 py-3 font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {visiblePlatformUsers.map((platformUser) => (
                        <tr key={platformUser.clerk_user_id}>
                          <td className="whitespace-nowrap px-5 py-3 font-medium text-gray-900">
                            <AdminReference value={platformUser.clerk_user_id} label="user ID" />
                          </td>
                          <td className="px-5 py-3 text-gray-500">
                            <div className="space-y-2">{platformUser.name && <span className="block truncate font-medium text-gray-900" title={platformUser.name}>{platformUser.name}</span>}<span className="block truncate" title={platformUser.email || undefined}>{platformUser.email || "Email unavailable"}</span>
                            {platformUser.access_paused && <span className="block text-xs text-amber-800">Paused - previous email shown. Reassign to restore access.</span>}
                            {adminAccess?.full_access && user?.id && platformUser.clerk_user_id.startsWith("usr_") && !platformUser.clerk_user_id.includes(":client:") && <UserEmailMapping
                              userId={user.id} targetUserId={platformUser.clerk_user_id} currentEmail={platformUser.email || null} paused={platformUser.access_paused} disabled={platformUser.protected || platformUser.platform_admin} onMapped={async email => {
                                setPlatformUsers(current => current.map(item => item.clerk_user_id === platformUser.clerk_user_id ? { ...item, email } : item))
                                setUserDirectoryRevision(value => value + 1)
                                await refreshAuditEvents()
                              }} />}</div>
                          </td>
                          <td className="px-5 py-3 text-gray-700">
                            {(platformUser.account_profiles || []).length > 0 ? (
                              <div className="flex flex-col items-start gap-1">
                                {(platformUser.account_profiles || []).map((profile) => (
                                  <div
                                    key={`${profile.workspace_id ?? profile.account_name}:${profile.account_type}:${profile.role ?? ""}`}
                                    className="min-w-0 max-w-full"
                                  >
                                    <span className="inline-flex whitespace-nowrap rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-medium text-blue-800">
                                      {formatAdminLabel(profile.account_type === "agency_client" && profile.role ? `agency_${profile.role}` : profile.account_type)}
                                    </span>
                                    <span className="mt-1 block truncate text-xs text-gray-500" title={profile.account_name}>
                                      {profile.account_name}
                                    </span>
                                    {profile.workspace_name && profile.workspace_name !== profile.account_name && <span className="block truncate text-xs text-gray-500" title={profile.workspace_name}>{profile.workspace_name}</span>}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              "Not assigned"
                            )}
                          </td>
                          <td className="admin-numeric px-5 py-3 text-gray-700">
                            {platformUser.organization_count}
                          </td>
                          <td className="px-5 py-3 capitalize text-gray-700">
                            {platformUser.roles.map(formatAdminLabel).join(", ")}
                            {platformUser.platform_admin && (
                              <span className="mt-1 block text-xs normal-case text-gray-500">
                                {platformUser.platform_admin_permissions?.length
                                  ? platformUser.platform_admin_permissions.map(formatAdminLabel).join(", ")
                                  : "All platform admin cards"}
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3 text-gray-500">
                            {platformUser.organization_names.map((name, index) => <span key={`${name}:${index}`} className="block truncate" title={name}>{name}</span>)}
                          </td>
                          <td className="px-5 py-3">
                            {platformUser.protected ? (
                              <span className="whitespace-nowrap text-xs font-medium text-gray-500">
                                Protected
                              </span>
                            ) : (
                              <button
                                type="button"
                                title={`Delete ${platformUser.email || platformUser.clerk_user_id}`}
                                aria-label={`Delete user ${platformUser.email || platformUser.clerk_user_id}`}
                                aria-busy={destructiveActionId === `user:${platformUser.clerk_user_id}`}
                                disabled={
                                  destructiveActionId ===
                                  `user:${platformUser.clerk_user_id}`
                                }
                                onClick={() => {
                                  void handleDeleteUser(platformUser)
                                }}
                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-red-200 text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {destructiveActionId === `user:${platformUser.clerk_user_id}`
                                  ? <RefreshCw size={15} className="animate-spin" />
                                  : <Trash2 size={15} />}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-5 py-3 text-sm text-gray-600">
                <span>{visiblePlatformUsers.length ? `Showing ${userPage * USER_PAGE_SIZE + 1}–${userPage * USER_PAGE_SIZE + visiblePlatformUsers.length}` : "No users to display"}</span>
                <div className="flex items-center gap-2">
                  <button type="button" aria-label="Previous users page" title="Previous page" disabled={platformUsersLoading || userPage === 0}
                    onClick={() => setUserPage(page => page - 1)} className="inline-flex h-9 w-9 items-center justify-center rounded border border-gray-300 disabled:opacity-40"><ChevronLeft size={18} /></button>
                  <button type="button" aria-label="Next users page" title="Next page" disabled={platformUsersLoading || platformUsers.length <= USER_PAGE_SIZE}
                    onClick={() => setUserPage(page => page + 1)} className="inline-flex h-9 w-9 items-center justify-center rounded border border-gray-300 disabled:opacity-40"><ChevronRight size={18} /></button>
                </div>
              </div>
            </section>}

            {showSection("audit") && <section className="mt-6 border-t border-gray-200">
              <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-semibold">Admin audit history</h2>
                  <p className="mt-1 text-sm text-gray-500">
                    Membership and invitation changes made by platform admins.
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-xs font-medium text-gray-600">
                    Search logs
                    <input
                      value={auditSearch}
                      onChange={(event) => setAuditSearch(event.target.value)}
                      placeholder="Action, email, workspace"
                      className="mt-1 block w-48 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      void refreshAuditEvents()
                    }}
                    disabled={auditLoading}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw size={15} />
                    Refresh
                  </button>
                  <button
                    type="button"
                    disabled={visibleAuditEvents.length === 0}
                    onClick={() => {
                      downloadCsv(
                        "decisionate-audit-events.csv",
                        [
                          "id",
                          "created_at",
                          "action",
                          "organization_id",
                          "target_email",
                          "target_user_id",
                          "admin_user_id",
                          "details",
                        ],
                        visibleAuditEvents.map(event => [
                          event.id,
                          event.created_at,
                          event.action,
                          event.organization_id,
                          event.target_email,
                          event.target_user_id,
                          event.admin_user_id,
                          event.details,
                        ])
                      )
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Download size={15} />
                    CSV
                  </button>
                </div>
              </div>

              {auditLoading && (
                <p className="px-5 py-4 text-sm text-gray-600">
                  Loading audit history...
                </p>
              )}

              {!auditLoading && auditError && (
                <p className="px-5 py-4 text-sm text-red-700">
                  {auditError}
                </p>
              )}

              {!auditLoading && !auditError && visibleAuditEvents.length === 0 && (
                <p className="px-5 py-4 text-sm text-gray-500">
                  {auditEvents.length === 0
                    ? "No platform-admin changes recorded yet."
                    : "No audit events match this search."}
                </p>
              )}

              {!auditLoading && !auditError && visibleAuditEvents.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200 text-left text-sm">
                    <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-5 py-3 font-medium">When</th>
                        <th className="px-5 py-3 font-medium">Action</th>
                        <th className="px-5 py-3 font-medium">Workspace</th>
                        <th className="px-5 py-3 font-medium">Target</th>
                        <th className="px-5 py-3 font-medium">Admin</th>
                        <th className="px-5 py-3 font-medium">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {visibleAuditEvents.map((event) => (
                        <tr key={event.id}>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-500">
                            {event.created_at
                              ? new Date(event.created_at).toLocaleString()
                              : "Unknown"}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 font-medium capitalize text-gray-900">
                            {event.action.replaceAll("_", " ")}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-700">
                            {event.organization_id
                              ? organizations.find(
                                  organization =>
                                    organization.id === event.organization_id
                                )?.name || `#${event.organization_id}`
                              : "Platform"}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-700">
                            {event.target_email || event.target_user_id || "None"}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-500">
                            {event.admin_user_id}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-500">
                            {event.details || "None"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>}

            {showSection("alerts") && <section className="mt-6 border-t border-gray-200">
              <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="font-semibold">Alert delivery operations</h2>
                  <p className="mt-1 text-sm text-gray-500">
                    Recent customer workspace delivery attempts and failures.
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="text-xs font-medium text-gray-600">
                    Search logs
                    <input
                      value={alertSearch}
                      onChange={(event) => setAlertSearch(event.target.value)}
                      placeholder="Workspace, recipient, status"
                      className="mt-1 block w-48 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                    />
                  </label>
                  <label className="text-xs font-medium text-gray-600">
                    Show
                    <select
                      value={alertDeliveryFilter}
                      onChange={(event) => {
                        setAlertDeliveryFilter(
                          event.target.value as "all" | "failed" | "sent"
                        )
                      }}
                      className="mt-1 block rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                    >
                      <option value="all">All attempts</option>
                      <option value="failed">Failures</option>
                      <option value="sent">Successful sends</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={visibleAlertDeliveries.length === 0}
                    onClick={() => {
                      downloadCsv(
                        "decisionate-alert-deliveries.csv",
                        [
                          "id",
                          "attempted_at",
                          "workspace",
                          "workspace_id",
                          "status",
                          "recipients",
                          "subject",
                          "delivered_count",
                          "metrics_count",
                          "error",
                        ],
                        visibleAlertDeliveries.map(delivery => [
                          delivery.id,
                          delivery.attempted_at,
                          delivery.organization_name,
                          delivery.workspace_id,
                          delivery.status,
                          delivery.recipients.join("; "),
                          delivery.subject,
                          delivery.delivered_count,
                          delivery.metrics_count,
                          delivery.error,
                        ])
                      )
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Download size={15} />
                    CSV
                  </button>
                </div>
              </div>

              {alertDeliveriesLoading && (
                <p className="px-5 py-4 text-sm text-gray-600">
                  Loading alert delivery history...
                </p>
              )}

              {!alertDeliveriesLoading && alertDeliveriesError && (
                <p className="px-5 py-4 text-sm text-red-700">
                  {alertDeliveriesError}
                </p>
              )}

              {!alertDeliveriesLoading && !alertDeliveriesError && visibleAlertDeliveries.length === 0 && (
                <p className="px-5 py-4 text-sm text-gray-500">
                  {alertDeliveries.length === 0
                    ? "No alert delivery attempts recorded yet."
                    : "No attempts match this search or filter."}
                </p>
              )}

              {!alertDeliveriesLoading && !alertDeliveriesError && visibleAlertDeliveries.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-gray-200 text-left text-sm">
                    <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                      <tr>
                        <th className="px-5 py-3 font-medium">When</th>
                        <th className="px-5 py-3 font-medium">Workspace</th>
                        <th className="px-5 py-3 font-medium">Status</th>
                        <th className="px-5 py-3 font-medium">Recipients</th>
                        <th className="px-5 py-3 font-medium">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {visibleAlertDeliveries.map((delivery) => (
                        <tr key={delivery.id}>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-500">
                            {delivery.attempted_at
                              ? new Date(delivery.attempted_at).toLocaleString()
                              : "Unknown"}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-700">
                            {delivery.organization_name || delivery.workspace_id}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3">
                            <span
                              className={
                                delivery.status.includes("failed")
                                  ? "font-medium text-red-700"
                                  : "font-medium text-green-700"
                              }
                            >
                              {delivery.status.replaceAll("_", " ")}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-gray-700">
                            {delivery.delivered_count}/{delivery.recipients.length}
                          </td>
                          <td className="max-w-md px-5 py-3 text-gray-500">
                            {delivery.error || delivery.subject || "None"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>}

            {selectedOrganizationId !== null && activeSection === "workspaces" && customerView === "workspaces" && canView("workspaces") && (
              <section className="mt-6 border-t border-gray-200">
                <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
                  <div>
                    <h2 className="font-semibold">
                      Members for {organizations.find(
                        organization => organization.id === selectedOrganizationId
                      )?.name || "selected organization"}
                    </h2>
                    <p className="mt-1 text-sm text-gray-500">
                      Manage workspace membership, roles, and pending invites.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedOrganizationId(null)}
                    className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50"
                  >
                    Hide members
                  </button>
                </div>

                <form
                  className="border-b border-gray-200 bg-blue-50/40 px-5 py-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void handleSaveBilling()
                  }}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
                    <label className="text-xs font-medium text-gray-700">
                      Plan
                      <select
                        value={billingPlan}
                        onChange={(event) => setBillingPlan(event.target.value)}
                        disabled={billingSaving || selectedOrganizationIsClient}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 lg:w-72"
                      >
                        <option value="client">Client workspace</option>
                        <option value="free">Free evaluation</option>
                        {visibleSubscriptionPriceRows.map(plan => <option key={plan.key} value={plan.key}>{plan.name}</option>)}
                        {billingPlan === "agency_custom_domain" && !customDomainEnabled && <option value="agency_custom_domain">Agency</option>}
                      </select>
                    </label>
                    <label className="text-xs font-medium text-gray-700">
                      Billing/access expiration
                      <input
                        type="date"
                        value={billingExpiresAt}
                        onChange={(event) => setBillingExpiresAt(event.target.value)}
                        disabled={billingSaving || selectedOrganizationIsClient}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 lg:w-52"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={billingSaving || selectedOrganizationIsClient}
                      className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {selectedOrganizationIsClient
                        ? "Managed by agency"
                        : billingSaving
                          ? "Saving..."
                          : "Save billing"}
                    </button>
                    <div className="text-sm">
                      {selectedOrganizationIsClient && (
                        <p className="text-gray-600">
                          Client workspace plan and expiry are managed by the agency workspace.
                        </p>
                      )}
                      {billingError && <p className="text-red-700">{billingError}</p>}
                      {billingMessage && <p className="text-green-700">{billingMessage}</p>}
                    </div>
                  </div>
                </form>

                <div className="border-b border-gray-200 bg-gray-50 px-5 py-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="flex-1 text-xs font-medium text-gray-600">
                      External identity reference
                      <input
                        value={memberUserId}
                        onChange={(event) => setMemberUserId(event.target.value)}
                        placeholder="Provider user reference"
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900"
                      />
                    </label>
                    <label className="text-xs font-medium text-gray-600">
                      Role
                      <select
                        value={memberRole}
                        onChange={(event) => setMemberRole(event.target.value as "member" | "client")}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 sm:w-32"
                      >
                        <option value="member">Member</option>
                        <option value="client">Client</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={addingMember || !memberUserId.trim()}
                      onClick={() => {
                        void handleAddMember()
                      }}
                      className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {addingMember ? "Adding..." : "Add member"}
                    </button>
                    <button
                      type="button"
                      disabled={addingMember || !user?.id}
                      onClick={() => {
                        if (user?.id) {
                          void handleAddMember(user.id)
                        }
                      }}
                      className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Add my current account
                    </button>
                  </div>
                </div>

                <div className="border-b border-gray-200 bg-white px-5 py-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="flex-1 text-xs font-medium text-gray-600">
                      Invite email
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={(event) => setInviteEmail(event.target.value)}
                        placeholder="person@company.com"
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900"
                      />
                    </label>
                    <label className="text-xs font-medium text-gray-600">
                      Role
                      <select
                        value={inviteRole}
                        onChange={(event) => setInviteRole(event.target.value as "member" | "client")}
                        className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 sm:w-32"
                      >
                        <option value="member">Member</option>
                        <option value="client">Client</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={addingInvite || !inviteEmail.trim()}
                      onClick={() => {
                        void handleAddInvite()
                      }}
                      className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {addingInvite ? "Inviting..." : "Create invite"}
                    </button>
                  </div>
                  {inviteError && (
                    <p className="mt-2 text-sm text-red-700">
                      {inviteError}
                    </p>
                  )}
                </div>

                {membersLoading && (
                  <p className="px-5 py-4 text-sm text-gray-600">
                    Loading members...
                  </p>
                )}

                {!membersLoading && membersError && (
                  <p className="px-5 py-4 text-sm text-red-700">
                    {membersError}
                  </p>
                )}

                {!membersLoading && !membersError && (
                  <>
                    <div className="grid gap-3 border-b border-gray-200 bg-gray-50 px-5 py-4 sm:grid-cols-2">
                      <label className="text-xs font-medium text-gray-600">
                        Search members
                        <input
                          value={memberSearch}
                          onChange={(event) => setMemberSearch(event.target.value)}
                          placeholder="Name, email, role, or user ID"
                          className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                      <label className="text-xs font-medium text-gray-600">
                        Search pending invites
                        <input
                          value={inviteSearch}
                          onChange={(event) => setInviteSearch(event.target.value)}
                          placeholder="Email, role, or status"
                          className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900"
                        />
                      </label>
                    </div>

                    {visibleMembers.length === 0 ? (
                      <p className="px-5 py-4 text-sm text-gray-500">
                        {members.length === 0
                          ? "No members are currently recorded for this workspace."
                          : "No members match this search."}
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-gray-200 text-left text-sm">
                          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                            <tr>
                              <th className="px-5 py-3 font-medium">User</th>
                              <th className="px-5 py-3 font-medium">Role</th>
                              <th className="px-5 py-3 font-medium">Added</th>
                              <th className="px-5 py-3 font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {visibleMembers.map((member) => (
                              <tr key={member.id}>
                                <td className="px-5 py-3 font-medium text-gray-900">
                                  {member.email || member.clerk_user_id}
                                  {member.email && (
                                    <span className="mt-1 block text-xs font-normal text-gray-400">
                                      {member.clerk_user_id}
                                    </span>
                                  )}
                                </td>
                                <td className="px-5 py-3 capitalize text-gray-700">
                                  {formatAdminLabel(member.role)}
                                </td>
                                <td className="px-5 py-3 text-gray-500">
                                  {member.created_at
                                    ? new Date(member.created_at).toLocaleString()
                                    : "Unknown"}
                                </td>
                                <td className="px-5 py-3">
                                  {["owner", "client_owner"].includes(member.role) ? (
                                    <span className="text-xs font-medium text-gray-500">
                                      Protected owner
                                    </span>
                                  ) : (
                                    <div className="flex flex-wrap items-center gap-2">
                                      {member.role !== "client_user" && <><select
                                        aria-label={`Role for ${member.clerk_user_id}`}
                                        value={memberRoleDrafts[member.id] || member.role}
                                        disabled={memberActionId === member.id}
                                        onChange={(event) => {
                                          setMemberRoleDrafts(currentDrafts => ({
                                            ...currentDrafts,
                                            [member.id]: event.target.value as "member" | "client",
                                          }))
                                        }}
                                        className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-gray-700"
                                      >
                                        <option value="member">Member</option>
                                        <option value="client">Client</option>
                                      </select>
                                      <button
                                        type="button"
                                        disabled={
                                          memberActionId === member.id ||
                                          memberRoleDrafts[member.id] === member.role
                                        }
                                        onClick={() => {
                                          void handleUpdateMemberRole(member)
                                        }}
                                        className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        Save
                                      </button></>}
                                      <button
                                        type="button"
                                        disabled={memberActionId === member.id}
                                        onClick={() => {
                                          void handleRemoveMember(member)
                                        }}
                                        className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                                      >
                                        Remove
                                      </button>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}

                {!membersLoading && !membersError && invites.length > 0 && (
                  <div className="border-t border-gray-200 px-5 py-4">
                    <h3 className="text-sm font-semibold text-gray-800">
                      Pending invites
                    </h3>
                    {visibleInvites.length === 0 ? (
                      <p className="mt-3 text-sm text-gray-500">
                        No pending invites match this search.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {visibleInvites.map((invite) => (
                        <div
                          key={invite.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2 text-sm"
                        >
                          <span className="font-medium text-gray-800">
                            {invite.email}
                          </span>
                          <span className="capitalize text-gray-500">
                            {invite.role} · pending
                          </span>
                          <button
                            type="button"
                            disabled={inviteActionId === invite.id}
                            onClick={() => {
                              void handleRemoveInvite(invite)
                            }}
                            className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {inviteActionId === invite.id ? "Removing..." : "Cancel"}
                          </button>
                        </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}
          </>
        )}
        {deleteModalOrganization && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 px-4"
            role="presentation"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-workspace-title"
              className="max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-red-200 bg-white p-6 shadow-2xl"
            >
              <h2
                id="delete-workspace-title"
                className="text-lg font-semibold text-gray-900"
              >
                Permanently delete {deleteModalOrganization.name}?
              </h2>
              <p className="mt-3 text-sm leading-6 text-gray-600">
                This action cannot be undone. It will delete this workspace,
                its users and memberships, datasets, decisions, connections,
                invites, and all associated data.
              </p>
              {subscriptionPriceRows.some(plan => plan.key !== "professional" && plan.key === deleteModalOrganization.plan) && (
                <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
                  Because this is an agency workspace, all client workspaces
                  managed by it will be deleted as well.
                </p>
              )}
              {destructiveError && (
                <p className="mt-3 text-sm font-medium text-red-700">
                  {destructiveError}
                </p>
              )}
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  disabled={destructiveActionId !== null}
                  onClick={() => setDeleteModalOrganization(null)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={destructiveActionId !== null}
                  onClick={() => {
                    void handleConfirmOrganizationDeletion()
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 size={15} />
                  {destructiveActionId !== null
                    ? "Deleting..."
                    : "Delete permanently"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
