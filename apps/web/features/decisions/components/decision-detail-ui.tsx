import type { ReactNode } from "react"

export function DashboardCard({
  children,
  className = "",
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={`min-w-0 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm ${className}`}
    >
      {children}
    </div>
  )
}

export function CardHeader({
  title,
  description,
  icon,
}: {
  title: string
  description: string
  icon: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="break-words text-xl font-semibold tracking-tight">
          {title}
        </h2>

        <p className="mt-1 break-words text-sm text-gray-600">
          {description}
        </p>
      </div>

      {icon}
    </div>
  )
}

export function IconBadge({
  icon,
  className,
  large = false,
}: {
  icon: ReactNode
  className: string
  large?: boolean
}) {
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full ${
        large
          ? "h-14 w-14"
          : "h-12 w-12"
      } ${className}`}
    >
      {icon}
    </div>
  )
}
