import "./globals.css"
import type {
  Metadata,
  Viewport,
} from "next"
import type { ReactNode } from "react"
import { headers } from "next/headers"
import { AppClerkProvider } from "./clerk-provider"
import { PwaRegistration } from "./pwa-registration"
import { ThemeBootstrap } from "./theme-bootstrap"
import { LanguageBootstrap } from "./language-bootstrap"
import { WorkspaceFaviconBootstrap } from "./workspace-favicon-bootstrap"
import { portalBrand } from "@/lib/portal-brand"
import { requestHostedAuthPortal, requestHostedPortal } from "@/features/hosted-subdomains/server"
import { HostedPortalProvider } from "@/features/hosted-subdomains/provider"
import { WebsiteAnalytics } from "@/components/landing/website-analytics"
import { isMarketingRequest } from "@/lib/seo-server"

const baseMetadata: Metadata = {
  title: {
    default: portalBrand.name,
    template: `%s | ${portalBrand.name}`,
  },
  description:
    "Analyze business performance across datasets with selected metrics, dimension filters, seasonal checks, forecasts, weekly reports, and accountable decisions.",
  applicationName: portalBrand.name,
  robots: { index: false, follow: false },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    title: portalBrand.name,
    description:
      "Compare accounting, sales and marketing data in cross-dataset reports, investigate relationships and unusual changes, and track the actions you choose.",
    type: "website",
  },
}

export async function generateMetadata(): Promise<Metadata> {
  const portal = await requestHostedPortal() || await requestHostedAuthPortal()
  return {
    ...baseMetadata,
    ...(portal?.branding ? { title: portal.branding.name, applicationName: portal.branding.name,
      icons: portal.branding.logo_url || portal.branding.favicon_url || undefined,
      openGraph: { title: portal.branding.name } } : {}),
  }
}

export const viewport: Viewport = {
  themeColor: "#4f46e5",
  colorScheme: "light dark",
}

export default async function RootLayout({
  children,
}: {
  children: ReactNode
}) {
  const portal = await requestHostedPortal()
  const authPortal = portal ? null : await requestHostedAuthPortal()
  const returnTo = (await headers()).get("x-decisionate-hosted-return")
  const hasHostedBrand = Boolean(portal || authPortal)
  const analyticsId = process.env.GA4_MEASUREMENT_ID?.trim()
  const websiteAnalytics = analyticsId && /^G-[A-Z0-9]{1,24}$/.test(analyticsId) && !hasHostedBrand && await isMarketingRequest()
  return (
    <html
      lang="en-CA"
      suppressHydrationWarning
    >
      <head>
        {!hasHostedBrand && portalBrand.logo && <link
          rel="icon"
          href={portalBrand.logo}
          type="image/png"
        />}
        {!hasHostedBrand && <WorkspaceFaviconBootstrap />}
      </head>
      <body className="bg-gray-50 text-gray-950 antialiased">
        <HostedPortalProvider portal={portal} returnTo={returnTo} authPortal={authPortal}>
        <AppClerkProvider portal={portal} hostedReturn={returnTo} authPortal={authPortal}>
          <ThemeBootstrap />
          <LanguageBootstrap />
          <div className="min-h-screen">
            {websiteAnalytics ? <WebsiteAnalytics measurementId={analyticsId}>{children}</WebsiteAnalytics> : children}
          </div>
          {!portalBrand.id && <PwaRegistration />}
        </AppClerkProvider>
        </HostedPortalProvider>
      </body>
    </html>
  )
}
