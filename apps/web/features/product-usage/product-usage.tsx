"use client"

import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { useUser } from "@clerk/nextjs"
import { X } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { useHostedPortal } from "@/features/hosted-subdomains/provider"
import { correlationRequest } from "@/lib/api"
import { DECISIONATE_APPLICATION_ORIGIN, DECISIONATE_MARKETING_ORIGIN } from "@/lib/decisionate-domains"
import { productActionEvent, productScreen, type ProductAction } from "./events"

const choiceKey = "decisionate.product-analytics.v1"
const browserKey = "decisionate.product-analytics.browser"
const preferenceChanged = "decisionate:product-analytics"
const Preferences = createContext<(() => void) | null>(null)
const requestOptions = { timeoutMs: 4000, notifyAvailability: false }
type Choice = "allowed" | "denied"
type Availability = "enabled" | "not_configured" | "unavailable"

// An origin is constant for the life of the document. Keep the control out of
// the server render until the browser confirms this is the primary app.
const subscribeToOrigin = () => () => {}
const isPrimaryOrigin = () => location.origin === DECISIONATE_APPLICATION_ORIGIN

function getChoice() {
  try {
    const choice = localStorage.getItem(choiceKey)
    return choice === "allowed" || choice === "denied" ? choice : null
  } catch {
    return "denied"
  }
}

function subscribe(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (!event.key || event.key === choiceKey) listener()
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(preferenceChanged, listener)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(preferenceChanged, listener)
  }
}

function analyticsBrowserId() {
  try {
    const saved = localStorage.getItem(browserKey)
    if (saved && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(saved)) return saved
    const id = crypto.randomUUID()
    localStorage.setItem(browserKey, id)
    return id
  } catch { return null }
}

export function ProductUsagePreferences({ onOpen }: { onOpen?: () => void }) {
  const open = useContext(Preferences)
  const { t } = useDecisionateText()
  return open && <button type="button" aria-haspopup="dialog" onClick={() => { onOpen?.(); open() }} className="mt-3 block text-xs text-gray-600 underline underline-offset-4 hover:text-gray-900">
    {t("Usage analytics")}
  </button>
}

export function ProductUsage({ children }: { children: ReactNode }) {
  const userId = useUser().user?.id
  const { portal, authPortal } = useHostedPortal()
  const pathname = usePathname()
  const screen = productScreen(pathname)
  const choice = useSyncExternalStore(subscribe, getChoice, () => null)
  const primaryOrigin = useSyncExternalStore(subscribeToOrigin, isPrimaryOrigin, () => false)
  const [status, setStatus] = useState<{ user: string; attempt: number; availability: Availability }>()
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const dialogTitle = useId()
  const { t } = useDecisionateText()
  const currentView = useRef<string | null>(null)
  const session = useRef({ browserId: "", id: 0, lastEvent: 0 })
  const foregroundStart = useRef<number | null>(null)
  const primaryUser = primaryOrigin && !process.env.NEXT_PUBLIC_PORTAL_ID && !portal && !authPortal ? userId : undefined
  const availability = status?.user === primaryUser && status?.attempt === attempt ? status.availability : "checking"
  const enabled = Boolean(primaryUser && availability === "enabled")
  const canOpen = Boolean(primaryUser && screen)
  const showDialog = canOpen && editing

  useEffect(() => {
    if (showDialog && dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [showDialog])

  useEffect(() => {
    if (!primaryUser) return
    const controller = new AbortController()
    function reportAvailability(availability: Availability) {
      if (!controller.signal.aborted && primaryUser) setStatus({ user: primaryUser, attempt, availability })
    }
    void correlationRequest<{ enabled: boolean }>(primaryUser, "/product-usage/status", { signal: controller.signal }, undefined, requestOptions)
      .then(value => reportAvailability(value.enabled === true ? "enabled" : value.enabled === false ? "not_configured" : "unavailable"))
      .catch(() => reportAvailability("unavailable"))
    return () => controller.abort()
  }, [primaryUser, attempt])

  useEffect(() => {
    if (!enabled || !userId || choice !== "allowed" || !screen) {
      currentView.current = null
      foregroundStart.current = null
      return
    }
    const identity = userId
    const currentScreen = screen
    function record(event: ProductAction | "product_screen_view") {
      if (getChoice() !== "allowed" || document.visibilityState !== "visible" ||
          location.origin !== DECISIONATE_APPLICATION_ORIGIN || productScreen(location.pathname) !== currentScreen) return
      const browserId = analyticsBrowserId()
      if (!browserId) return
      const now = Date.now()
      const current = session.current
      const newSession = current.browserId !== browserId || now - current.lastEvent >= 30 * 60_000
      const elapsed = newSession || foregroundStart.current === null ? 0 :
        Math.min(now - current.lastEvent, performance.now() - foregroundStart.current)
      const engagement = Math.max(0, Math.min(1_800_000, Math.round(elapsed)))
      session.current = { browserId, id: newSession ? Math.floor(now / 1000) : current.id, lastEvent: now }
      foregroundStart.current = performance.now()
      void correlationRequest(identity, "/product-usage/events", {
        method: "POST",
        body: JSON.stringify({ event, screen: currentScreen, browser_id: browserId, session_id: session.current.id, engagement_ms: engagement }),
      }, undefined, requestOptions).catch(() => {})
    }
    function view() {
      if (document.visibilityState !== "visible") {
        foregroundStart.current = null
        return
      }
      foregroundStart.current ??= performance.now()
      if (currentView.current !== currentScreen) {
        currentView.current = currentScreen
        record("product_screen_view")
      }
    }
    function action(event: Event) { record((event as CustomEvent<ProductAction>).detail) }
    view()
    document.addEventListener("visibilitychange", view)
    window.addEventListener(productActionEvent, action)
    return () => {
      document.removeEventListener("visibilitychange", view)
      window.removeEventListener(productActionEvent, action)
    }
  }, [enabled, userId, choice, screen])

  function choose(next: Choice) {
    try {
      localStorage.setItem(choiceKey, next)
      if (next === "denied") localStorage.removeItem(browserKey)
      window.dispatchEvent(new Event(preferenceChanged))
    } catch { /* Storage is unavailable, so no events can be sent. */ }
    dialog.current?.close()
  }

  const showPrompt = canOpen && !editing && enabled && !choice
  const availabilityMessage = availability === "checking" ? "Checking usage analytics..."
    : availability === "not_configured" ? "Usage analytics is not configured for this app."
      : "Could not check usage analytics. Please try again."
  const choiceButton = "min-h-10 rounded-md border border-gray-300 px-3 text-sm font-semibold hover:bg-gray-50"

  const controls = <>
      {enabled ? <p className="mt-1 text-sm text-gray-700">{t("Allow Decisionate to share which tools you use with Google Analytics? We do not share your business records or account details.")}{" "}
        <a href={`${DECISIONATE_MARKETING_ORIGIN}/privacy`} className="text-blue-700 underline">{t("Privacy")}</a>
      </p> : <p role="status" className="mt-1 text-sm text-gray-700">{t(availabilityMessage)}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {(enabled || choice === "allowed") && <button type="button" className={choiceButton} onClick={() => choose("denied")}>{t("Decline analytics")}</button>}
        {enabled ? <button type="button" className={choiceButton} onClick={() => choose("allowed")}>{t("Allow analytics")}</button>
          : availability !== "checking" && <button type="button" className={choiceButton} onClick={() => setAttempt(current => current + 1)}>{t("Check again")}</button>}
      </div>
  </>

  return <Preferences.Provider value={canOpen ? () => setEditing(true) : null}>
    {children}
    {showPrompt && <aside aria-label={t("Usage analytics")} className="dashboard-print-hidden fixed inset-x-3 bottom-3 z-20 max-w-sm rounded-lg border border-gray-200 bg-white p-4 text-gray-900 shadow-lg sm:left-auto sm:right-5 sm:bottom-5">
      <h2 className="text-sm font-semibold">{t("Usage analytics")}</h2>
      {controls}
    </aside>}
    {showDialog && <dialog ref={dialog} aria-labelledby={dialogTitle} onClose={() => setEditing(false)}
      className="dashboard-print-hidden fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg border border-gray-200 bg-white p-5 text-gray-900 shadow-xl backdrop:bg-black/40">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id={dialogTitle} className="text-base font-semibold">{t("Usage analytics")}</h2>
        <button type="button" aria-label={t("Close")} title={t("Close")} onClick={() => dialog.current?.close()}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-gray-200 hover:bg-gray-50">
          <X aria-hidden="true" size={16} />
        </button>
      </div>
      {controls}
    </dialog>}
  </Preferences.Provider>
}
