"use client"

import { canonicalWorkspacePathname } from "@/lib/application-routes"

import Link from "next/link"
import {
  usePathname,
  useRouter,
} from "next/navigation"
import { UserButton, useUser } from "@clerk/nextjs"
import { useHostedPortal } from "@/features/hosted-subdomains/provider"
import { getHostedLogo, getHostedWorkspaceRecoveryUrl, hostedWorkspaceRecoveryUrl } from "@/features/hosted-subdomains/types"
import { WorkspaceBrandMark } from "./workspace-brand-mark"
import {
  AlertCircle,
  CalendarDays,
  ChartNoAxesCombined,
  CreditCard,
  Database,
  ChevronDown,
  ChevronRight,
  FileText,
  GitCompare,
  Home,
  LayoutDashboard,
  LifeBuoy,
  Menu,
  Plug,
  RefreshCw,
  Settings,
  Target,
  X,
  Wrench,
  Wallet,
} from "lucide-react"
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react"

import {
  getMyOrganization,
  getOrganizationWorkspaces,
  getApiAvailabilitySnapshot,
  apiAvailabilityChangedEvent,
  getBillingAccessStatus,
  getActiveMaintenanceNotice,
  type ApiAvailabilityEventDetail,
  type BillingAccessStatus,
  type MaintenanceNotice,
  type OrganizationRecord,
  type OrganizationWorkspaceRecord,
} from "@/lib/api"
import {
  getActiveWorkspaceId,
  setActiveWorkspaceId,
  workspaceAccessChangedEvent,
} from "@/lib/workspace-context"
import {
  useActiveWorkspace,
} from "@/lib/use-active-workspace"
import {
  useWorkspaceBrowserBrand,
} from "@/lib/use-workspace-browser-brand"
import {
  getWorkspaceBrand,
  getWorkspaceThemeStyle,
} from "@/lib/workspace-brand"
import { ThemeToggle } from "@/app/theme-toggle"
import { ClientWorkspaceOwnership } from "@/features/settings/client-workspace-ownership"
import { isClientWorkspaceRole } from "@/features/auth/lib/auth-workspaces"
import { getWorkspaceAccountSwitchUrl } from "@/features/auth/lib/auth-redirects"
import { isAgencyManagedWorkspace } from "@/lib/workspace-ownership"
import { useDecisionateLanguage, useDecisionateText } from "@/app/use-decisionate-language"
import {
  getDecisionateText,
  getLandingText,
  type DecisionateLanguage,
  type DecisionateTranslationKey,
} from "@/lib/language"

type DashboardShellProps = {
  children: ReactNode
}

type DashboardNavItem = {
  href: string
  label: string
  icon: ReactNode
  ownerOnly?: boolean
  roles?: Array<"owner" | "member" | "client" | "client_owner" | "client_user" | "managed_client">
}

type DashboardNavGroup = {
  label: string
  items: DashboardNavItem[]
  collapsible?: boolean
  roles?: Array<"owner" | "member" | "client" | "client_owner" | "client_user" | "managed_client">
}

type OrganizationUpdatedEvent =
  CustomEvent<OrganizationRecord>

const subscribeToClientMount = () => () => {}
const getClientMountSnapshot = () => true
const getServerMountSnapshot = () => false
const mobileNavigationQuery = "(max-width: 1279px)"
const getMobileNavigationSnapshot = () => window.matchMedia(mobileNavigationQuery).matches
const getServerMobileNavigationSnapshot = () => true

function subscribeToMobileNavigation(onChange: () => void) {
  const media = window.matchMedia(mobileNavigationQuery)
  media.addEventListener("change", onChange)
  return () => media.removeEventListener("change", onChange)
}

const dashboardNavGroups: DashboardNavGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        href: "/dashboard",
        label: "Dashboard",
        icon: <Home size={18} />,
      },
      {
        href: "/dashboards",
        label: "Dashboards",
        icon: <LayoutDashboard size={18} />,
      },
      {
        href: "/decisions",
        label: "Decisions",
        icon: <Target size={18} />,
      },
      {
        href: "/action-needed",
        label: "Action Needed",
        icon: <AlertCircle size={18} />,
      },
      {
        href: "/settings",
        label: "Settings",
        icon: <Settings size={18} />,
        roles: ["owner", "client", "client_owner", "client_user"],
      },
    ],
  },
  {
    label: "Analysis",
    collapsible: true,
    items: [
      {
        href: "/business-analysis",
        label: "Business Analysis",
        icon: <FileText size={18} />,
      },
      {
        href: "/weekly-reports",
        label: "Weekly Reports",
        icon: <CalendarDays size={18} />,
      },
      {
        href: "/business-impact",
        label: "Business Impact",
        icon: <ChartNoAxesCombined size={18} />,
      },
      {
        href: "/budget-planner",
        label: "Spending Tests",
        icon: <Wallet size={18} />,
      },
      {
        href: "/relationships",
        label: "Relationships",
        icon: <GitCompare size={18} />,
      },
    ],
  },
  {
    label: "Data",
    collapsible: true,
    roles: ["owner", "client", "client_owner", "client_user"],
    items: [
      {
        href: "/datasets",
        label: "Datasets",
        icon: <Database size={18} />,
      },
      {
        href: "/connections",
        label: "Connections",
        icon: <Plug size={18} />,
        roles: ["owner", "client", "client_owner"],
      },
    ],
  },
  {
    label: "Manage",
    collapsible: true,
    roles: ["owner"],
    items: [
      {
        href: "/settings",
        label: "Settings",
        icon: <Settings size={18} />,
        ownerOnly: true,
        roles: ["owner"],
      },
      {
        href: "/billing",
        label: "Billing",
        icon: <CreditCard size={18} />,
        ownerOnly: true,
        roles: ["owner"],
      },
    ],
  },
  {
    label: "Support",
    items: [
      {
        href: "/help",
        label: "Help & Support",
        icon: <LifeBuoy size={18} />,
      },
    ],
  },
]

const dashboardNavigationTranslationKeys: Record<
  string,
  DecisionateTranslationKey
> = {
  Workspace: "workspace",
  Dashboard: "dashboard",
  Dashboards: "dashboards",
  Decisions: "decisions",
  "Action Needed": "actionNeeded",
  "Workspace Access": "workspaceAccess",
  Analysis: "analysis",
  Insights: "insights",
  Reports: "reports",
  Relationships: "relationships",
  Data: "data",
  Datasets: "datasets",
  Connections: "connections",
  Manage: "manage",
  Settings: "settings",
  Billing: "billing",
  Support: "support",
  "Help & Support": "helpSupport",
}

function getDashboardNavigationLabel(
  language: DecisionateLanguage,
  label: string
) {
  const translationKey =
    dashboardNavigationTranslationKeys[label]

  return translationKey
    ? getDecisionateText(language, translationKey)
    : getLandingText(language, label)
}

/* =========================
   Dashboard Shell With Workspace Context And Active Navigation
========================= */

export function DashboardShell({
  children,
}: DashboardShellProps) {
  const pathname = canonicalWorkspacePathname(usePathname())
  const router = useRouter()
  const { user } = useUser()
  const { portal } = useHostedPortal()
  const hostedPortalId = portal?.id
  const [organization, setOrganization] =
    useState<OrganizationRecord | null>(null)
  const [workspaces, setWorkspaces] =
    useState<OrganizationWorkspaceRecord[]>([])
  const [workspaceAccessUserId, setWorkspaceAccessUserId] =
    useState("")
  const [workspaceSetupUserId, setWorkspaceSetupUserId] =
    useState("")
  const [workspaceAccessError, setWorkspaceAccessError] = useState("")
  const [deniedWorkspaceSignIn, setDeniedWorkspaceSignIn] = useState("")
  const [workspaceAccessRevision, setWorkspaceAccessRevision] = useState(0)
  const [expandedNavGroups, setExpandedNavGroups] =
    useState<Record<string, boolean>>({})
  // The drawer is closed from navigation click handlers. Keeping the update in
  // the user event avoids an effect-driven state update after every pathname
  // change and still closes the drawer before the new page renders on mobile.
  const [mobileNavOpen, setMobileNavOpen] =
    useState(false)
  const navigationRef = useRef<HTMLElement>(null)
  const isMobileNavigation = useSyncExternalStore(
    subscribeToMobileNavigation,
    getMobileNavigationSnapshot,
    getServerMobileNavigationSnapshot,
  )
  const [apiUnavailableMessage, setApiUnavailableMessage] =
    useState(() => {
      const initialDetail =
        getApiAvailabilitySnapshot()

      return initialDetail && !initialDetail.available
        ? initialDetail.message ||
            "The service is temporarily unavailable."
        : ""
    })
  const [subscriptionAccess, setSubscriptionAccess] =
    useState<BillingAccessStatus | null>(null)
  const [subscriptionAccessKey, setSubscriptionAccessKey] =
    useState("")
  const [maintenanceNotice, setMaintenanceNotice] =
    useState<MaintenanceNotice | null>(null)
  const { activeWorkspaceId } =
    useActiveWorkspace(user?.id)
  const workspaceSelectionReady = Boolean(
    !deniedWorkspaceSignIn && user?.id && workspaceAccessUserId === user.id && (
      workspaces.some(workspace => workspace.owner_user_id === activeWorkspaceId) ||
      (activeWorkspaceId === user.id && organization)
    )
  )
  const noHostedWorkspace = Boolean(hostedPortalId && user?.id && workspaceAccessUserId === user.id && !workspaces.length && !workspaceAccessError)
  const clerkButtonMounted = useSyncExternalStore(
    subscribeToClientMount,
    getClientMountSnapshot,
    getServerMountSnapshot
  )
  const language = useDecisionateLanguage()
  const text = (key: DecisionateTranslationKey) =>
    getDecisionateText(language, key)

  const activeNavItem = dashboardNavGroups.flatMap(group => group.items).find(
    item => isActiveDashboardPath(pathname, item.href)
  )

  useEffect(() => {
    const refreshWorkspaceAccess = () => setWorkspaceAccessRevision(value => value + 1)
    window.addEventListener(workspaceAccessChangedEvent, refreshWorkspaceAccess)
    window.addEventListener("focus", refreshWorkspaceAccess)
    return () => {
      window.removeEventListener(workspaceAccessChangedEvent, refreshWorkspaceAccess)
      window.removeEventListener("focus", refreshWorkspaceAccess)
    }
  }, [])

  useEffect(() => {
    if (!mobileNavOpen || !isMobileNavigation) return
    const navigation = navigationRef.current
    if (!navigation) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const getFocusable = () => Array.from(navigation.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), select:not([disabled]), [tabindex="0"]'
    )).filter(element => element.getClientRects().length > 0)

    ;(getFocusable()[0] ?? navigation).focus()
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        setMobileNavOpen(false)
      }
      if (event.key !== "Tab") return
      const elements = getFocusable()
      const first = elements[0]
      const last = elements[elements.length - 1]
      if (!first || !last) {
        event.preventDefault()
        navigation?.focus()
      } else if (event.shiftKey && (document.activeElement === first || document.activeElement === navigation)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("keydown", handleKeyDown)
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [mobileNavOpen, isMobileNavigation])

  useEffect(() => {
    if (!user?.id) {
      return
    }

    let ignoreResult = false
    const loadMaintenanceNotice = async () => {
      try {
        const notice = await getActiveMaintenanceNotice()
        if (!ignoreResult) {
          setMaintenanceNotice(notice)
        }
      } catch {
        // Maintenance is supplementary UI; a failed status check must not
        // block workspace navigation or surface a false platform outage.
      }
    }

    void loadMaintenanceNotice()
    const refreshId = window.setInterval(
      loadMaintenanceNotice,
      60_000
    )

    return () => {
      ignoreResult = true
      window.clearInterval(refreshId)
    }
  }, [user?.id])

  useEffect(() => {
    if (!user?.id) {
      return
    }

    let ignoreResult = false

    async function loadOrganization(
      userId: string
    ) {
      try {
        const workspaceRequest = getOrganizationWorkspaces(userId, user?.primaryEmailAddress?.emailAddress, {
          includeManagedClientWorkspaces: true,
          forceRefresh: workspaceAccessRevision > 0,
        })
        // On a hosted portal, a client's personal workspace is outside the portal.
        const organizationRequest = hostedPortalId
          ? workspaceRequest.then(items => items.some(item => item.owner_user_id === userId && item.role === "owner")
            ? getMyOrganization(userId, userId) : null)
          : getMyOrganization(userId, userId)
        const [
          organizationResult,
          workspaceResult,
        ] = await Promise.allSettled([
          organizationRequest,
          workspaceRequest,
        ])

        if (
          workspaceResult.status === "rejected" &&
          (organizationResult.status === "rejected" || !organizationResult.value)
        ) {
          throw workspaceResult.reason
        }
        if (organizationResult.status === "rejected" && workspaceResult.status === "fulfilled" && workspaceResult.value.length === 0) {
          throw organizationResult.reason
        }

        const organizationData =
          organizationResult.status === "fulfilled"
            ? organizationResult.value
            : null
        const workspaceData =
          workspaceResult.status === "fulfilled"
            ? workspaceResult.value
            : []
        const selectableWorkspaces =
          workspaceData.filter(
            workspace =>
              workspace.role.toLowerCase() !==
                "managed_client" ||
              workspace.agency_owner_access_enabled === true
          )

        const requestedWorkspaceId = new URLSearchParams(window.location.search).get("workspace_id")
        if (requestedWorkspaceId && workspaceResult.status === "rejected") throw workspaceResult.reason

        if (!ignoreResult) {
          setWorkspaceAccessError("")
          setOrganization(organizationData)
          setWorkspaces(selectableWorkspaces)
          setWorkspaceAccessUserId(userId)
          if (
            organizationResult.status === "fulfilled" &&
            workspaceResult.status === "fulfilled"
          ) {
            setWorkspaceSetupUserId(userId)
          }

          const storedWorkspaceId =
            getActiveWorkspaceId(
              userId
            )
          const sharedWorkspaces =
            selectableWorkspaces.filter(
              (workspace) =>
                workspace.owner_user_id !== userId
            )
          const clientWorkspaces =
            sharedWorkspaces.filter(
              (workspace) =>
                isClientWorkspaceRole(workspace.role) || (workspace.agency_removed && workspace.role === "owner")
            )
          let defaultWorkspaceId = userId

          if (clientWorkspaces.length > 0) {
            defaultWorkspaceId =
              clientWorkspaces[0].owner_user_id
          } else if (
            !organizationData &&
            sharedWorkspaces.length > 0
          ) {
            defaultWorkspaceId =
              sharedWorkspaces[0].owner_user_id
          }
          const workspaceAvailable =
            (
              storedWorkspaceId === userId &&
              Boolean(organizationData)
            ) ||
            selectableWorkspaces.some(
              (workspace) =>
                workspace.owner_user_id === storedWorkspaceId
            )
          const linkedWorkspaceId = selectableWorkspaces.find(workspace => workspace.owner_user_id === requestedWorkspaceId)?.owner_user_id
          if (requestedWorkspaceId && !linkedWorkspaceId) {
            // Do not silently open the agency workspace for an inaccessible client link.
            setDeniedWorkspaceSignIn(getWorkspaceAccountSwitchUrl(pathname + window.location.search))
            return
          }
          setDeniedWorkspaceSignIn("")
          const nextWorkspaceId = linkedWorkspaceId ?? (
            clientWorkspaces.length > 0 &&
            storedWorkspaceId === userId
              ? defaultWorkspaceId
              : workspaceAvailable
                ? storedWorkspaceId
                : defaultWorkspaceId
          )

          if (nextWorkspaceId !== storedWorkspaceId) {
            setActiveWorkspaceId(
              userId,
              nextWorkspaceId
            )
          }

        }
      } catch (error) {
        console.error(error)
        if (!ignoreResult) setWorkspaceAccessError("Your workspace access could not be checked. Please reload to try again.")
      }
    }

    void loadOrganization(
      user.id
    )

    return () => {
      ignoreResult = true
    }
  }, [
    hostedPortalId,
    pathname,
    user?.id,
    user?.primaryEmailAddress?.emailAddress,
    workspaceAccessRevision,
  ])

  useEffect(() => {
    if (
      !user?.id || !workspaceSelectionReady ||
      pathname === "/help"
    ) {
      return
    }

    let ignoreResult = false
    const userId = user.id
    let expiryTimer: ReturnType<typeof setTimeout> | undefined
    let requestSequence = 0

    async function loadSubscriptionAccess(fresh = false) {
      const sequence = ++requestSequence
      try {
        const access = await getBillingAccessStatus(
          userId,
          activeWorkspaceId,
          fresh,
        )
        if (!ignoreResult && sequence === requestSequence) {
          setSubscriptionAccess(access)
          setSubscriptionAccessKey(
            `${userId}:${activeWorkspaceId || ""}`
          )
          clearTimeout(expiryTimer)
          const deadline = access.grace_period_end || access.current_period_end
          if (access.billing_enabled !== false && access.access_allowed && deadline) {
            const timestamp = Date.parse(/(Z|[+-]\d{2}:\d{2})$/.test(deadline) ? deadline : `${deadline}Z`)
            const delay = timestamp - Date.now() + 1000
            if (delay > 0) expiryTimer = setTimeout(() => void loadSubscriptionAccess(true), Math.min(delay, 2147483647))
          }
        }
      } catch {
        if (!ignoreResult && sequence === requestSequence) {
          setSubscriptionAccess(null)
        }
      }
    }

    void loadSubscriptionAccess()
    const refreshAccess = () => void loadSubscriptionAccess(true)
    window.addEventListener("decisionate:billing-updated", refreshAccess)
    window.addEventListener("focus", refreshAccess)

    return () => {
      ignoreResult = true
      clearTimeout(expiryTimer)
      window.removeEventListener("decisionate:billing-updated", refreshAccess)
      window.removeEventListener("focus", refreshAccess)
    }
  }, [
    activeWorkspaceId,
    pathname,
    user?.id,
    workspaceSelectionReady,
  ])

  useEffect(() => {
    if (
      hostedPortalId ||
      deniedWorkspaceSignIn ||
      !user?.id ||
      pathname === "/onboarding" ||
      workspaceSetupUserId !== user.id ||
      workspaceAccessUserId !== user.id ||
      organization ||
      workspaces.length > 0
    ) {
      return
    }

    router.replace("/onboarding")
  }, [
    hostedPortalId,
    deniedWorkspaceSignIn,
    organization,
    pathname,
    router,
    user?.id,
    workspaceAccessUserId,
    workspaceSetupUserId,
    workspaces.length,
  ])

  useEffect(() => {
    function handleApiAvailabilityChanged(
      event: Event
    ) {
      const detail = (
        event as CustomEvent<ApiAvailabilityEventDetail>
      ).detail

      if (detail?.available) {
        setApiUnavailableMessage("")
        return
      }

      setApiUnavailableMessage(
        detail?.message ||
          "The service is temporarily unavailable."
      )
    }

    window.addEventListener(
      apiAvailabilityChangedEvent,
      handleApiAvailabilityChanged
    )

    return () => {
      window.removeEventListener(
        apiAvailabilityChangedEvent,
        handleApiAvailabilityChanged
      )
    }
  }, [])

  useEffect(() => {
    function handleOrganizationUpdated(
      event: Event
    ) {
      const organizationEvent =
        event as OrganizationUpdatedEvent

      setOrganization(
        organizationEvent.detail
      )
    }

    window.addEventListener(
      "decisionate:organization-updated",
      handleOrganizationUpdated
    )

    return () => {
      window.removeEventListener(
        "decisionate:organization-updated",
        handleOrganizationUpdated
      )
    }
  }, [])

  const workspaceDataBelongsToUser =
    Boolean(user?.id) &&
    workspaceAccessUserId === user?.id
  const visibleOrganization =
    workspaceDataBelongsToUser
      ? organization
      : null
  const visibleWorkspaces =
    workspaceDataBelongsToUser
      ? workspaces
      : []
  const workspaceName =
    getWorkspaceDisplayName(
      activeWorkspaceId,
      user?.id,
      visibleOrganization,
      visibleWorkspaces,
      user?.fullName
    ) ??
    user?.fullName ??
    "Decisionate Workspace"
  const portalBranding = portal?.active ? portal.branding : null
  const activeBrand =
    portalBranding ? { name: portalBranding.name, logoUrl: getHostedLogo(portalBranding),
      primaryColor: portalBranding.primary_color, accentColor: portalBranding.accent_color,
      backgroundColor: portalBranding.background_color } : getWorkspaceBrand(
      activeWorkspaceId,
      user?.id,
      visibleOrganization,
      visibleWorkspaces,
      user?.fullName
    )
  const activeBrandReady =
    Boolean(
      user?.id &&
      activeWorkspaceId &&
      (
        activeWorkspaceId === user.id
          ? visibleOrganization !== null
          : visibleWorkspaces.some(
              workspace =>
                workspace.owner_user_id === activeWorkspaceId
            )
      )
    )
  const displayBrand =
    activeBrandReady || (noHostedWorkspace && portalBranding)
      ? activeBrand
      : {
          name: noHostedWorkspace ? "Hosted portal" : "Loading workspace",
          logoUrl: "",
          primaryColor: "#CBD5E1",
          accentColor: "#E2E8F0",
        }
  const displayWorkspaceName =
    noHostedWorkspace
      ? displayBrand.name
      : activeBrandReady ? workspaceName : "Loading workspace..."
  const themeStyle = portalBranding || activeBrandReady ? getWorkspaceThemeStyle(activeBrand) : undefined

  useWorkspaceBrowserBrand(
    activeBrand.name,
    activeBrand,
    {
      keepFaviconStable: true,
      workspaceKey: `${user?.id || ""}:${activeWorkspaceId || ""}`,
      brandReady: activeBrandReady,
      manageManifest: !portal,
      manageFavicon: !portal?.branding?.favicon_url,
    }
  )
  const activeSharedWorkspace =
    getActiveSharedWorkspace(
      activeWorkspaceId,
      user?.id,
      visibleWorkspaces
    )

  const workspaceOptions =
    getWorkspaceOptions(
      user?.id,
      activeWorkspaceId,
      visibleOrganization,
      visibleWorkspaces,
      user?.fullName
    )
  const activeWorkspaceRecord =
    visibleWorkspaces.find(
      workspace =>
        workspace.owner_user_id ===
        activeWorkspaceId
    )
  const isCurrentUserOwnerWorkspace =
    activeWorkspaceId === user?.id &&
    visibleOrganization !== null
  const activeWorkspaceRole =
    !user?.id ||
    !activeWorkspaceId
      ? "unknown"
      : activeWorkspaceId === user.id
        ? isCurrentUserOwnerWorkspace
          ? "owner"
          : activeWorkspaceRecord?.role?.toLowerCase() ??
            "unknown"
        : activeWorkspaceRecord?.role?.toLowerCase() ??
          "unknown"
  const isClientWorkspaceContext =
    isAgencyManagedWorkspace(activeWorkspaceRecord)
  const canManageClientOwnership =
    Boolean(user?.id && activeWorkspaceRecord) &&
    ["client", "client_owner", "owner"].includes(activeWorkspaceRole)
  const isBusinessOwnerWorkspace =
    activeWorkspaceRole === "owner" &&
    !isClientWorkspaceContext &&
    (
      Boolean(activeWorkspaceRecord) ||
      (
        activeWorkspaceId === user?.id &&
        visibleOrganization !== null
      )
    )
  const hasOwnerWorkspaceMembership =
    workspaceAccessUserId === user?.id &&
    isBusinessOwnerWorkspace
  const isOrganizationOwner =
    workspaceAccessUserId === user?.id &&
    isBusinessOwnerWorkspace
  const canConfigureWorkspace =
    isBusinessOwnerWorkspace &&
    hasOwnerWorkspaceMembership &&
    isOrganizationOwner
  const canSwitchWorkspaces =
    activeWorkspaceRole === "owner" ||
    activeWorkspaceRole === "managed_client" ||
    Boolean(activeWorkspaceRecord?.agency_removed)

  // Only the owner can recover billing or an agency relationship. A detached
  // collaborator must see the access notice instead of mounting a recovery page
  // whose API requests are denied while the subscription is inactive.
  const canOpenPausedWorkspaceRecovery = Boolean(
    activeWorkspaceRecord?.agency_removed && canManageClientOwnership &&
    ["/settings", "/billing", "/help"].includes(pathname)
  )

  const subscriptionAccessBlocked =
    Boolean(
      pathname !== "/billing" &&
      pathname !== "/settings" &&
      pathname !== "/help" &&
      subscriptionAccessKey ===
        `${user?.id || ""}:${activeWorkspaceId || ""}` &&
      subscriptionAccess &&
      !subscriptionAccess.access_allowed
    )

  function handleWorkspaceChange(
    nextWorkspaceId: string
  ) {
    if (!user?.id) return

    setActiveWorkspaceId(
      user.id,
      nextWorkspaceId
    )
  }

  return (
    <div className="dashboard-shell-layout fixed inset-0 flex h-dvh overflow-clip bg-gray-50 xl:static print:static" style={themeStyle} data-workspace-brand={themeStyle ? "" : undefined}>
      <a href="#workspace-content" className="workspace-skip-link dashboard-print-hidden rounded-lg bg-white px-4 py-3 text-sm font-medium shadow-lg">
        Skip to content
      </a>
      {/* =========================
          Dashboard Sidebar Brand Workspace And Primary Navigation
      ========================= */}

      {mobileNavOpen && (
        <button
          type="button"
          aria-label={text("closeNavigation")}
          className="dashboard-print-hidden fixed inset-0 z-30 bg-gray-950/30 xl:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      <aside
        id="dashboard-sidebar"
        ref={navigationRef}
        role={isMobileNavigation && mobileNavOpen ? "dialog" : undefined}
        aria-modal={isMobileNavigation && mobileNavOpen ? true : undefined}
        inert={isMobileNavigation && !mobileNavOpen}
        tabIndex={-1}
        aria-label={text("dashboardNavigation")}
        className={`dashboard-print-hidden fixed inset-y-0 left-0 z-40 flex h-dvh w-[min(18rem,calc(100vw-2rem))] shrink-0 flex-col border-r bg-white shadow-xl transition-transform duration-200 xl:static xl:z-auto xl:w-60 xl:translate-x-0 xl:shadow-none ${
          mobileNavOpen
            ? "translate-x-0"
            : "-translate-x-full"
        }`}
      >
        <div className="shrink-0 border-b px-4 py-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
            <WorkspaceBrandMark
              name={displayBrand.name}
              logoUrl={displayBrand.logoUrl}
              primaryColor={displayBrand.primaryColor}
              className="h-10 w-10 rounded-lg text-sm"
            />

            <div className="min-w-0">
              <p
                title={displayBrand.name}
                className="truncate text-base font-semibold"
                style={{
                  color: "var(--decisionate-brand-primary-text)",
                }}
              >
                {displayBrand.name}
              </p>

              <p className="truncate text-xs text-gray-400">
                {activeSharedWorkspace
                  ? `${formatWorkspaceRole(
                    activeSharedWorkspace.role
                  )} ${text("portal")}`
                  : visibleOrganization
                    ? text("businessWorkspace")
                    : text("workspace")}
                </p>
            </div>
            </div>

            <button
              type="button"
              aria-label={text("closeNavigation")}
              title={text("closeNavigationShort")}
              className="rounded-lg p-2 text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 xl:hidden"
              onClick={() => setMobileNavOpen(false)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {canSwitchWorkspaces && workspaceOptions.length > 1 && (
            <select
              aria-label={text("workspace")}
              value={activeWorkspaceId || user?.id || ""}
              onChange={(event) =>
                handleWorkspaceChange(
                  event.target.value
                )
              }
              className="mt-4 h-9 w-full rounded-lg border border-gray-200 bg-white px-2 text-sm text-gray-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"
            >
              {workspaceOptions.map((workspace) => (
                <option
                  key={workspace.id}
                  value={workspace.id}
                >
                  {workspace.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <nav aria-label={text("dashboardNavigation")} className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
          <div className="space-y-4">
            {dashboardNavGroups.map((group) => {
              const groupRoleVisible =
                !group.roles ||
                group.roles.includes(
                  activeWorkspaceRole as
                    | "owner"
                    | "member"
                    | "client"
                    | "client_owner"
                    | "client_user"
                    | "managed_client"
                )
              const agencyManageGroupVisible =
                group.label !== "Manage" ||
                (
                  activeWorkspaceRole === "owner" &&
                  isBusinessOwnerWorkspace &&
                  canConfigureWorkspace &&
                  !isClientWorkspaceContext
                )

              if (
                !groupRoleVisible ||
                !agencyManageGroupVisible
              ) {
                return null
              }

              const visibleItems =
                group.items.filter(
                  item => item.href !== "/billing" || subscriptionAccess?.billing_enabled !== false
                ).filter(
                  item => item.href !== "/settings" || group.label !== "Workspace" ||
                    activeWorkspaceRole !== "owner" || isClientWorkspaceContext
                ).filter(
                  item =>
                    !item.ownerOnly ||
                    canConfigureWorkspace
                ).filter(
                  item =>
                    !item.roles ||
                    item.roles.includes(
                      activeWorkspaceRole as
                        | "owner"
                        | "member"
                        | "client"
                        | "client_owner"
                        | "client_user"
                        | "managed_client"
                    )
                )

              if (visibleItems.length === 0) {
                return null
              }

              const isExpanded =
                !group.collapsible || expandedNavGroups[group.label] !== false

              return (
                <div key={group.label}>
                  {group.collapsible ? (
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={`dashboard-nav-${group.label.toLowerCase()}`}
                      onClick={() =>
                        setExpandedNavGroups(current => ({
                          ...current,
                          [group.label]: !isExpanded,
                        }))
                      }
                      className="flex min-h-9 w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs font-semibold text-gray-500 transition hover:bg-gray-50 hover:text-gray-800"
                    >
                      <span>
                        {getDashboardNavigationLabel(
                          language,
                          group.label
                        )}
                      </span>
                      {isExpanded ? (
                        <ChevronDown size={15} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={15} aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <p className="mb-2 px-3 text-xs font-semibold text-gray-500">
                      {getDashboardNavigationLabel(
                        language,
                        group.label
                      )}
                    </p>
                  )}

                  {isExpanded && (
                    <div
                      id={`dashboard-nav-${group.label.toLowerCase()}`}
                      className="space-y-1"
                    >
                      {visibleItems.map((item) => (
                        <Link
                          key={item.href}
                          href={item.href}
                          aria-current={isActiveDashboardPath(pathname, item.href) ? "page" : undefined}
                          onClick={() => setMobileNavOpen(false)}
                          className={getNavLinkClass(
                            isActiveDashboardPath(
                              pathname,
                              item.href
                            )
                          )}
                        >
                          {item.icon}
                          {getDashboardNavigationLabel(
                            language,
                            item.label
                          )}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </nav>

        {/* =========================
            Dashboard Account Footer With Clerk User Controls
        ========================= */}

        <div className="shrink-0 border-t px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 xl:hidden">
              <div className="shrink-0">
                {clerkButtonMounted ? (
                  <UserButton />
                ) : (
                  <div
                    aria-hidden="true"
                    className="h-8 w-8 rounded-full bg-gray-200"
                  />
                )}
              </div>
              <span className="min-w-0 truncate text-xs font-medium text-gray-600">
                {user?.fullName ?? text("account")}
              </span>
            </div>

            <ThemeToggle className="shrink-0" />
          </div>

          <div className="hidden min-w-0 items-center justify-between gap-3 xl:flex">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-gray-800">
                {user?.fullName ?? text("account")}
              </p>

              <p className="truncate text-xs text-gray-500">
                {user?.primaryEmailAddress?.emailAddress ?? ""}
              </p>
            </div>

            <div className="shrink-0">
              {clerkButtonMounted ? (
                <UserButton />
              ) : (
                <div
                  aria-hidden="true"
                  className="h-8 w-8 rounded-full bg-gray-200"
                />
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* =========================
          Dashboard Main Content Area For Nested Product Pages
      ========================= */}

      <div className="flex min-w-0 flex-1 flex-col" inert={isMobileNavigation && mobileNavOpen}>
        <div className="dashboard-print-hidden flex shrink-0 items-center gap-3 border-b bg-white px-4 py-3 xl:hidden">
          <button
            type="button"
            aria-expanded={mobileNavOpen}
            aria-controls="dashboard-sidebar"
            aria-label={text("openNavigation")}
            title={text("openNavigationShort")}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:bg-gray-50 hover:text-gray-950"
            onClick={() => setMobileNavOpen(true)}
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-gray-900">{displayWorkspaceName}</p>
            <p className="truncate text-xs text-gray-500">
              {getDashboardNavigationLabel(language, activeNavItem?.label ?? "Workspace")}
            </p>
          </div>
          <ThemeToggle />
        </div>

      <main id="workspace-content" tabIndex={-1} className="dashboard-print-main min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 xl:p-8">
        {apiUnavailableMessage && (
          <div role="alert" className="dashboard-print-hidden mb-5 flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 break-words">{apiUnavailableMessage}</span>
            <button type="button" onClick={() => window.location.reload()} title={text("reload")} aria-label={text("reload")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-red-200 bg-white hover:bg-red-100">
              <RefreshCw size={16} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setApiUnavailableMessage("")} title={text("dismiss")} aria-label={text("dismiss")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-red-100">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        {maintenanceNotice && (
          <MaintenanceBanner notice={maintenanceNotice} />
        )}

        {!workspaceSelectionReady ? (
          deniedWorkspaceSignIn ? <section role="alert" className="py-6">
            <h1 className="text-lg font-semibold">This account cannot open the requested workspace</h1>
            <p className="mt-2 text-sm text-gray-600">Sign in with the email address invited to this workspace, or return to a workspace you can access.</p>
            <div className="mt-4 flex flex-wrap gap-3 text-sm font-medium">
              <Link href={deniedWorkspaceSignIn} className="text-[var(--decisionate-brand-primary-text)] underline">Use invited account</Link>
              {hostedPortalId ? <a href={getHostedWorkspaceRecoveryUrl(new URLSearchParams(window.location.search).get("workspace_id"))} className="text-gray-700 underline">Open on Decisionate</a> : <Link href="/auth/redirect" className="text-gray-700 underline">Open my workspace</Link>}
            </div>
          </section> : noHostedWorkspace ? <section className="py-6">
            <h1 className="text-lg font-semibold">No workspace on this portal</h1>
            <p className="mt-2 text-sm text-gray-600">If your workspace was unlinked, your data is still there. Open your workspace to review any agency invitations.</p>
            <a href={hostedWorkspaceRecoveryUrl} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm font-medium">Open my workspace</a>
          </section> : <section role={workspaceAccessError ? "alert" : "status"} className="py-6">
            <p className="text-sm text-gray-600">{workspaceAccessError || "Loading your workspace..."}</p>
            {workspaceAccessError && <button type="button" onClick={() => window.location.reload()} className="mt-3 inline-flex h-10 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-sm font-medium"><RefreshCw size={16} aria-hidden="true" />Reload</button>}
          </section>
        ) : activeWorkspaceRecord?.is_paused && !canOpenPausedWorkspaceRecovery ? (
          <div>
            <section role="status" className="border-l-4 border-amber-400 px-4 py-3">
              <h1 className="text-lg font-semibold">{activeWorkspaceRecord.agency_removed ? "Client account unlinked" : "Client account paused"}</h1>
              <p className="mt-2 text-sm text-gray-600">{!activeWorkspaceRecord.agency_removed ? "Your data is preserved. Contact your agency to resume access." : canManageClientOwnership ? "Your data is preserved. Start or renew an independent plan, or accept an agency invitation to restore access." : "Your data and shared access are preserved. Contact your workspace owner to restore access with an active plan or agency relationship."}</p>
              {activeWorkspaceRecord.agency_removed && canManageClientOwnership && <Link href="/settings#agency-invitations" className="mt-3 inline-flex items-center text-sm font-medium text-blue-600">Review agency invitations</Link>}
              {activeWorkspaceRecord.agency_removed && canManageClientOwnership && <Link href="/billing" className="mt-3 ml-4 inline-flex items-center text-sm font-medium text-blue-600">Open Billing</Link>}
            </section>
            {!activeWorkspaceRecord.agency_removed && canManageClientOwnership && user?.id && <ClientWorkspaceOwnership key={activeWorkspaceRecord.owner_user_id} userId={user.id} workspace={activeWorkspaceRecord} />}
          </div>
        ) : subscriptionAccessBlocked && subscriptionAccess ? (
          <SubscriptionRequiredPanel
            access={subscriptionAccess}
            canManageBilling={canConfigureWorkspace}
            isClientWorkspaceContext={isClientWorkspaceContext}
          />
        ) : (
          children
        )}
      </main>
      </div>
    </div>
  )
}

function MaintenanceBanner({
  notice,
}: {
  notice: MaintenanceNotice
}) {
  const scheduledDate = new Date(notice.scheduled_at)
  const scheduledText = Number.isNaN(scheduledDate.getTime())
    ? "Scheduled time unavailable"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "full",
        timeStyle: "short",
      }).format(scheduledDate)

  return (
    <section
      role="status"
      aria-live="polite"
      className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950 shadow-sm sm:px-5"
    >
      <div className="flex items-start gap-3">
        <Wrench
          size={20}
          className="mt-0.5 shrink-0 text-amber-700"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            Upcoming maintenance
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm font-medium leading-6">
            {notice.message}
          </p>
          <p className="mt-1 text-xs text-amber-800">
            Scheduled for {scheduledText} (your local time)
          </p>
        </div>
      </div>
    </section>
  )
}

function SubscriptionRequiredPanel({
  access,
  canManageBilling,
  isClientWorkspaceContext,
}: {
  access: BillingAccessStatus
  canManageBilling: boolean
  isClientWorkspaceContext: boolean
}) {
  const { t } = useDecisionateText()
  const isClientSubscriptionExpired =
    isClientWorkspaceContext &&
    access.status === "expired"
  const title =
    isClientSubscriptionExpired
      ? "Contact your agency"
      : access.status === "grace_period"
      ? "Payment needs attention"
      : access.raw_status === "trialing"
      ? "Your trial has ended"
      : "Subscription required"
  const description =
    isClientSubscriptionExpired
      ? "This client workspace is managed by an agency whose subscription has expired. Contact the agency to restore access."
      : access.status === "grace_period"
      ? "Your workspace remains available during the billing grace period, but billing details must be updated to keep access."
      : access.raw_status === "trialing"
      ? "Your trial has ended. Choose a paid plan to resume using this workspace."
      : access.status === "expired"
      ? "Workspace access is paused. Review billing to restore access."
      : access.reason || "Renew your plan to continue using this workspace."

  return (
    <section className="mx-auto mt-8 max-w-2xl border-l-4 border-amber-500 bg-white p-6 sm:p-8">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-amber-100 p-2 text-amber-700">
          <CreditCard size={20} aria-hidden="true" />
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            {t("Billing action required")}
          </p>
          <h2 className="mt-1 text-xl font-semibold text-gray-900">
            {t(title)}
          </h2>
          <p className="mt-3 text-sm leading-6 text-gray-600">
            {t(description)}
          </p>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {canManageBilling && !isClientWorkspaceContext ? (
            <Link
              href="/billing"
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--decisionate-brand-primary)] px-4 py-2 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] hover:opacity-90"
            >
              <CreditCard size={16} aria-hidden="true" />
              {t(access.raw_status === "trialing" ? "Choose a plan" : "Open billing")}
            </Link>
        ) : (
          <p className="text-sm font-medium text-gray-700">
            {t(isClientWorkspaceContext
              ? "Contact the agency that manages this workspace to renew the subscription."
              : "Ask the workspace owner to update billing.")}
          </p>
        )}
        <Link
          href="/help"
          className="text-sm font-medium text-gray-600 underline underline-offset-4 hover:text-gray-900"
        >
          {t("Contact support")}
        </Link>
      </div>
    </section>
  )
}

/* =========================
   Dashboard Workspace Selector Helpers For Personal And Shared Organizations
========================= */

function getWorkspaceOptions(
  userId: string | undefined,
  activeWorkspaceId: string,
  organization: OrganizationRecord | null,
  workspaces: OrganizationWorkspaceRecord[],
  fullName: string | null | undefined
) {
  if (!userId) {
    return []
  }

  const sharedWorkspaces =
    workspaces
      .filter(
        (workspace) =>
          workspace.owner_user_id !== userId
      )
      .map((workspace) => ({
        id: workspace.owner_user_id,
        name: `${formatWorkspaceRole(
          workspace.role
        )}: ${workspace.name}`,
      }))

  // A client portal is backed by its agency-managed workspace. The personal
  // option is only a local fallback for users who own an organization.
  const activeWorkspace =
    workspaces.find(
      workspace =>
        workspace.owner_user_id === activeWorkspaceId
    )
  const isClientPortalWorkspace =
    Boolean(activeWorkspace && isClientWorkspaceRole(activeWorkspace.role))

  if (isClientPortalWorkspace) {
    return sharedWorkspaces
  }

  if (
    !organization &&
    sharedWorkspaces.length > 0
  ) {
    return sharedWorkspaces
  }

  const personalWorkspace = {
    id: userId,
    name: `Personal: ${
      organization?.name ??
      fullName ??
      "My Workspace"
    }`,
  }

  return [
    personalWorkspace,
    ...sharedWorkspaces,
  ]
}

function getWorkspaceDisplayName(
  activeWorkspaceId: string,
  userId: string | undefined,
  organization: OrganizationRecord | null,
  workspaces: OrganizationWorkspaceRecord[],
  fullName: string | null | undefined
) {
  if (!userId || !activeWorkspaceId || activeWorkspaceId === userId) {
    return organization?.name ?? fullName
  }

  return (
    workspaces.find(
      (workspace) =>
        workspace.owner_user_id === activeWorkspaceId
    )?.name ?? fullName
  )
}

function getActiveSharedWorkspace(
  activeWorkspaceId: string,
  userId: string | undefined,
  workspaces: OrganizationWorkspaceRecord[]
) {
  if (
    !userId ||
    !activeWorkspaceId ||
    activeWorkspaceId === userId
  ) {
    return null
  }

  return workspaces.find(
    (workspace) =>
      workspace.owner_user_id === activeWorkspaceId
  ) ?? null
}

function formatWorkspaceRole(
  role: string
) {
  return role
    .replaceAll("_", " ")
    .replace(
      /\b\w/g,
      (character) => character.toUpperCase()
    )
}

function isActiveDashboardPath(
  pathname: string,
  href: string
) {
  if (href === "/business-analysis" && pathname.startsWith("/weekly-reports")) return false
  if (href === "/dashboard") {
    return pathname === href
  }

  return pathname === href ||
    pathname.startsWith(`${href}/`)
}

function getNavLinkClass(
  active: boolean
) {
  return `flex min-h-10 items-center gap-3 rounded-md border-l-2 px-3 py-2 text-sm font-medium transition ${
    active
      ? "border-[var(--decisionate-brand-primary)] bg-[var(--decisionate-brand-primary-soft)] text-[var(--decisionate-brand-primary-text)]"
      : "border-transparent text-gray-600 hover:bg-[var(--decisionate-brand-accent-soft)] hover:text-[var(--decisionate-brand-accent-text)]"
  }`
}
