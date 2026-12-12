"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { useLandingText } from "@/app/use-decisionate-language"
import { DECISIONATE_AUTH_LINKS, DECISIONATE_MARKETING_ORIGIN } from "@/lib/decisionate-domains"
import { publicSeoPages, type PublicSeoPath } from "@/lib/seo"

const preferenceKey = "decisionate.website-analytics.v1"
const preferenceChanged = "decisionate:website-analytics"
const CookieSettingsContext = createContext<(() => void) | null>(null)
const deniedConsent = {
  analytics_storage: "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
}
type Choice = "allowed" | "denied"
declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...command: unknown[]) => void
    [flag: `ga-disable-${string}`]: boolean | undefined
  }
}

let temporaryChoice: Choice | null = null

function readChoice(): Choice | null {
  if (temporaryChoice) return temporaryChoice
  try {
    const saved = localStorage.getItem(preferenceKey)
    return saved === "allowed" || saved === "denied" ? saved : null
  } catch {
    return null
  }
}

function subscribe(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key === preferenceKey) listener()
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(preferenceChanged, listener)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(preferenceChanged, listener)
  }
}

function writeChoice(choice: Choice) {
  try {
    localStorage.setItem(preferenceKey, choice)
    temporaryChoice = null
  } catch {
    temporaryChoice = choice
  }
  window.dispatchEvent(new Event(preferenceChanged))
}

function initialReferrer() {
  try {
    const url = new URL(document.referrer)
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin + "/" : ""
  } catch {
    return ""
  }
}

function activateTag(measurementId: string, page: Record<string, string>) {
  const browser = window
  browser[`ga-disable-${measurementId}`] = false
  const consent = { ...deniedConsent, analytics_storage: "granted" }
  if (browser.gtag) {
    browser.gtag("consent", "update", consent)
    browser.gtag("config", measurementId, { ...page, update: true, send_page_view: false })
    return browser.gtag
  }

  const queue = browser.dataLayer ??= []
  browser.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params -- Google's gtag snippet queues the arguments object.
    queue.push(arguments)
  }
  browser.gtag("consent", "default", deniedConsent)
  browser.gtag("consent", "update", consent)
  browser.gtag("js", new Date())
  browser.gtag("config", measurementId, {
    ...page,
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    cookie_domain: "none",
  })
  const script = document.createElement("script")
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`
  script.async = true
  script.referrerPolicy = "no-referrer"
  document.head.append(script)
  return browser.gtag
}

function pauseTag(measurementId: string, clearCookies: boolean) {
  const browser = window
  browser[`ga-disable-${measurementId}`] = true
  browser.gtag?.("consent", "update", deniedConsent)
  if (clearCookies) {
    for (const name of ["_ga", `_ga_${measurementId.slice(2)}`]) {
      document.cookie = `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`
    }
  }
}

function linkEvent(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest("a") : null
  if (link?.href === DECISIONATE_AUTH_LINKS.signUp) return "start_trial_click"
  if (link?.href === `${DECISIONATE_MARKETING_ORIGIN}/demo`) return "live_demo_click"
  return null
}

export function CookieSettingsButton({ className }: { className?: string }) {
  const showSettings = useContext(CookieSettingsContext)
  const { t } = useLandingText()
  return showSettings && <button type="button" className={className} onClick={showSettings}>{t("Cookie settings")}</button>
}

export function WebsiteAnalytics({ measurementId, children }: { measurementId: string; children: ReactNode }) {
  const pathname = usePathname()
  const pagePath = pathname && Object.hasOwn(publicSeoPages, pathname) ? pathname as PublicSeoPath : null
  const choice = useSyncExternalStore(subscribe, readChoice, () => null)
  const [editing, setEditing] = useState(false)
  const { t } = useLandingText()
  const previousPage = useRef("")

  useEffect(() => {
    if (location.origin !== DECISIONATE_MARKETING_ORIGIN) return
    if (choice !== "allowed" || !pagePath) {
      pauseTag(measurementId, choice === "denied")
      previousPage.current = ""
      return
    }

    const lastPage = previousPage.current
    const pageLocation = new URL(pagePath, DECISIONATE_MARKETING_ORIGIN).href
    const page = {
      page_location: pageLocation,
      page_title: publicSeoPages[pagePath].title,
      page_referrer: lastPage || initialReferrer(),
    }
    const tag = activateTag(measurementId, page)
    if (lastPage !== pageLocation) {
      tag("event", "page_view", page)
      previousPage.current = pageLocation
    }
    function trackLink(event: MouseEvent) {
      const name = linkEvent(event)
      if (name && readChoice() === "allowed") tag("event", name, page)
    }
    document.addEventListener("click", trackLink, { capture: true })
    return () => document.removeEventListener("click", trackLink, { capture: true })
  }, [choice, measurementId, pagePath])

  function choose(next: Choice) {
    if (next === "denied") pauseTag(measurementId, true)
    writeChoice(next)
    setEditing(false)
  }

  return <CookieSettingsContext.Provider value={pagePath ? () => setEditing(true) : null}>
    {children}
    {pagePath && (!choice || editing) && <aside aria-label={t("Website analytics cookies")}
      className="fixed inset-x-3 bottom-3 z-50 max-w-sm rounded-lg border border-neutral-200 bg-white p-4 text-neutral-950 shadow-lg sm:left-5 sm:right-auto sm:bottom-5">
      <h2 className="text-sm font-semibold">{t("Website analytics cookies")}</h2>
      <p className="mt-1 text-sm text-neutral-700">{t("Allow Google Analytics to measure visits and clicks on this public website?")}{" "}
        <Link href="/privacy" className="text-blue-700 underline">{t("Privacy")}</Link>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="min-h-10 rounded-md border border-neutral-400 px-3 text-sm font-semibold hover:bg-neutral-100" onClick={() => choose("denied")}>{t("Decline analytics")}</button>
        <button type="button" className="min-h-10 rounded-md border border-neutral-400 px-3 text-sm font-semibold hover:bg-neutral-100" onClick={() => choose("allowed")}>{t("Allow analytics")}</button>
        {editing && choice && <button type="button" className="min-h-10 px-2 text-sm underline" onClick={() => setEditing(false)}>{t("Cancel")}</button>}
      </div>
    </aside>}
  </CookieSettingsContext.Provider>
}
