import Link from "next/link"
import { canonicalWorkspacePathname, isWorkspacePathname } from "@/lib/application-routes"

export function safeGuidanceRoute(route: string): boolean {
  return /^\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(route) &&
    (isWorkspacePathname(canonicalWorkspacePathname(route)) || ["/privacy", "/terms", "/security"].includes(route))
}

export function guidanceCopy(body: string) {
  const appLink = /\[([^\]\n]+)\]\((\/[a-z0-9/-]+)\)/g
  const text = body.replace(/^#{1,6} /gm, "").replace(/`|\*\*/g, "")
    .replace(/([^\n])\n(?!\n|\s*(?:\d+\.|[-*]|\|))/g, "$1 ")
  const segments = []
  let offset = 0
  for (const match of text.matchAll(appLink)) {
    const [token, label, route] = match
    const start = match.index
    if (!safeGuidanceRoute(route)) continue
    segments.push(text.slice(offset, start), <Link key={start} href={canonicalWorkspacePathname(route)} prefetch={false}
      className="font-medium text-blue-700 underline dark:text-blue-400">{label}</Link>)
    offset = start + token.length
  }
  segments.push(text.slice(offset))
  return segments
}
