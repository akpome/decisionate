"use client"

import { useEffect, useState } from "react"
import { useUser } from "@clerk/nextjs"
import { browserTimezone } from "@/components/timezone-select"

import {
  DataSourceConnections,
  REQUIRED_CONNECTION_CONFIG_KEYS,
  type DataSourceConnectionFeedback,
} from "@/features/datasets/components/data-source-connections"
import { DataSourcePanel } from "@/features/datasets/components/data-source-panel"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import {
  cancelOAuthAuthorization,
  createDataSourceConnection,
  deleteDataSourceConnection,
  getDataSourceConnections,
  getDatasetSources,
  refreshSageBusinesses,
  syncDataSourceConnection,
  startOAuthConnection,
  updateDataSourceConnectionSchedule,
  updateDataSourceConnection,
  type DataSourceConnection,
  type DataSourceConnectionSyncPayload,
  type DatasetSourceOption,
} from "@/lib/api"
import {
  useActiveWorkspace,
} from "@/lib/use-active-workspace"
import {
  useWorkspaceAccess,
} from "@/lib/use-workspace-access"
import { useDecisionateText } from "@/app/use-decisionate-language"

function getErrorMessage(
  error: unknown,
  fallback: string
) {
  return error instanceof Error &&
    error.message
    ? error.message
    : fallback
}

function getRequiredConnectionConfigKeys(
  connection: DataSourceConnection,
  sources: DatasetSourceOption[]
) {
  const source = sources.find(
    (candidate) =>
      candidate.type === connection.source_type
  )

  return Array.from(
    new Set([
      ...(REQUIRED_CONNECTION_CONFIG_KEYS[
        connection.source_type
      ] ?? []),
      ...(source?.required_config_keys ?? []),
      ...(connection.required_config_keys ?? []),
    ])
  )
}

function getMissingRequiredConnectionConfigKeys(
  connection: DataSourceConnection,
  sources: DatasetSourceOption[]
) {
  const requiredConfigKeys =
    getRequiredConnectionConfigKeys(
      connection,
      sources
    )

  if (requiredConfigKeys.length === 0) {
    return []
  }

  if (
    Array.isArray(
      connection.configured_config_keys
    )
  ) {
    return requiredConfigKeys.filter(
      (configKey) =>
        !connection.configured_config_keys?.includes(
          configKey
        )
    )
  }

  if (
    Array.isArray(connection.missing_config_keys) &&
    connection.missing_config_keys.length > 0
  ) {
    return connection.missing_config_keys
  }

  return requiredConfigKeys
}

function isNoDataMessage(message: string) {
  const normalizedMessage = message.toLowerCase()
  return (
    /\bno\s+(records?|data|rows?|results?|transactions?|items?|entries?)\b/.test(
      normalizedMessage
    ) ||
    /\b(returned|found|available)\s+no\b/.test(
      normalizedMessage
    ) ||
    /\b(empty|zero)\s+(dataset|result|response|records?|rows?)\b/.test(
      normalizedMessage
    ) ||
    normalizedMessage.includes(
      "nothing to ingest"
    ) ||
    /no[_ -]?data/.test(normalizedMessage)
  )
}

function isInternalApiErrorMessage(message: string) {
  const normalizedMessage = message.toLowerCase()
  return (
    normalizedMessage.includes(
      "api service returned an error"
    ) ||
    normalizedMessage.includes(
      "api service is unavailable"
    ) ||
    normalizedMessage.includes(
      "the service is temporarily unavailable"
    ) ||
    normalizedMessage.includes(
      "api request timed out"
    ) ||
    normalizedMessage.includes(
      "the service is taking longer than expected"
    ) ||
    normalizedMessage.includes(
      "check that the backend"
    ) ||
    normalizedMessage.includes(
      "check the backend logs"
    )
  )
}

function getCustomerFacingConnectionError(
  error: unknown,
  fallback: string
) {
  const message = getErrorMessage(
    error,
    fallback
  )
  const status =
    typeof error === "object" &&
    error !== null &&
    "status" in error
      ? error.status
      : undefined
  const isServerError =
    typeof status === "number" && status >= 500

  return isServerError ||
    isInternalApiErrorMessage(message)
    ? fallback
    : message
}

export default function ConnectionsPage() {
  const { t } = useDecisionateText()
  const { user } = useUser()
  const { activeWorkspaceId } = useActiveWorkspace(user?.id)
  const {
    activeWorkspace,
    canConfigureWorkspace,
    canManageWorkspaceData,
    canViewConnections,
    loadingWorkspaceAccess,
  } = useWorkspaceAccess(user?.id)

  if (loadingWorkspaceAccess) {
    return (
      <div className="space-y-6">
        <DashboardPageHeader
          title="Connections"
          description="Review external data source connections for this workspace. Configuration and synchronization are managed by the workspace owner."
        />
        <div
          role="status"
          className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-500"
        >
          {t("Checking workspace access...")}
        </div>
      </div>
    )
  }

  if (!canViewConnections) {
    return (
      <div className="space-y-6">
        <DashboardPageHeader
          title="Connections"
          description="Review external data source connections for this workspace. Configuration and synchronization are managed by the workspace owner."
        />
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          {t("Connection access is not available to workspace members.")}
        </div>
      </div>
    )
  }

  return (
    <ConnectionsPageContent
      key={JSON.stringify([user?.id, activeWorkspaceId])}
      activeWorkspaceId={activeWorkspaceId}
      workspaceTimezone={activeWorkspace?.workspace_timezone}
      canConfigureWorkspace={canConfigureWorkspace}
      canSyncConnections={canManageWorkspaceData}
      canViewConnections={canViewConnections}
      loadingWorkspaceAccess={loadingWorkspaceAccess}
    />
  )
}

function ConnectionsPageContent({
  activeWorkspaceId,
  workspaceTimezone,
  canConfigureWorkspace,
  canSyncConnections,
  canViewConnections,
  loadingWorkspaceAccess,
}: {
  activeWorkspaceId: string
  workspaceTimezone?: string | null
  canConfigureWorkspace: boolean
  canSyncConnections: boolean
  canViewConnections: boolean
  loadingWorkspaceAccess: boolean
}) {
  const { t } = useDecisionateText()
  const [sources, setSources] =
    useState<DatasetSourceOption[]>([])
  const [requestedTab, setRequestedTab] = useState<"sources" | "added" | null>(null)
  useEffect(() => {
    const readTab = () => setRequestedTab(window.location.hash === "#connection-sources" ? "sources" :
      window.location.hash === "#saved-connections" ? "added" : null)
    readTab()
    window.addEventListener("hashchange", readTab)
    return () => window.removeEventListener("hashchange", readTab)
  }, [])
  const [
    sourceConnections,
    setSourceConnections,
  ] = useState<DataSourceConnection[]>([])
  const hasAdded = sourceConnections.length > 0
  const showAdded = !canConfigureWorkspace || (hasAdded && requestedTab !== "sources")
  const [
    creatingSourceType,
    setCreatingSourceType,
  ] = useState<string | null>(null)
  const [
    deletingConnectionId,
    setDeletingConnectionId,
  ] = useState<number | null>(null)
  const [
    updatingConnectionId,
    setUpdatingConnectionId,
  ] = useState<number | null>(null)
  const [
    syncingConnectionId,
    setSyncingConnectionId,
  ] = useState<number | null>(null)
  const [connectionError, setConnectionError] =
    useState("")
  const [connectionFeedback, setConnectionFeedback] =
    useState<
      Record<number, DataSourceConnectionFeedback>
    >({})
  const [, setOAuthConnectionId] =
    useState<number | null>(null)
  const [connectionLoadError, setConnectionLoadError] =
    useState("")
  const [loadRetryKey, setLoadRetryKey] =
    useState(0)
  const { user } = useUser()
  const hasActiveIngestion =
    sourceConnections.some((connection) =>
      ["pending", "initial", "backfill"].includes(
        connection.initial_sync_status ?? ""
      ) ||
      ["queued", "running"].includes(
        connection.ingestion_job?.status ?? ""
      )
    )
  const configurableSources =
    sources.filter(
      (source) =>
        source.connection_type !== "upload"
    )

  async function loadConnections() {
    if (!user?.id) return

    try {
      const data =
        await getDataSourceConnections(
          user.id,
          activeWorkspaceId
        )

      setSourceConnections(data)
      setConnectionError("")
    } catch (error) {
      setConnectionError(
        getErrorMessage(
          error,
          "Could not load data source connections."
        )
      )
      console.error(error)
    }
  }

  function clearConnectionFeedback(
    connectionId: number
  ) {
    setConnectionFeedback((currentFeedback) => {
      if (!currentFeedback[connectionId]) {
        return currentFeedback
      }

      const nextFeedback = {
        ...currentFeedback,
      }
      delete nextFeedback[connectionId]
      return nextFeedback
    })
  }

  function showConnectionFeedback(
    connectionId: number,
    tone: DataSourceConnectionFeedback["tone"],
    message: string
  ) {
    const displayTone =
      tone === "error" && isNoDataMessage(message)
        ? "no_data"
        : tone
    const token = Date.now()
    setConnectionFeedback((currentFeedback) => ({
      ...currentFeedback,
      [connectionId]: {
        tone: displayTone,
        message,
        token,
      },
    }))
    window.setTimeout(() => {
      setConnectionFeedback((currentFeedback) => {
        if (
          currentFeedback[connectionId]?.token !==
          token
        ) {
          return currentFeedback
        }

        const nextFeedback = {
          ...currentFeedback,
        }
        delete nextFeedback[connectionId]
        return nextFeedback
      })
    }, 6000)
  }

  async function handleCreateSourceConnection(
    source: DatasetSourceOption
  ) {
    if (!user?.id || !canConfigureWorkspace || connectionLoadError || creatingSourceType || deletingConnectionId !== null) return

    setCreatingSourceType(source.type)
    setConnectionError("")

    try {
      const connection =
        await createDataSourceConnection(
          {
            source_type: source.type,
            display_name: source.label,
            sync_timezone: workspaceTimezone || browserTimezone(),
          },
          user.id,
          activeWorkspaceId
        )

      setSourceConnections(
        (currentConnections) => [
          connection,
          ...currentConnections.filter(
            (currentConnection) =>
              currentConnection.id !==
              connection.id
          ),
        ]
      )

      window.location.hash = "saved-connections"
      setRequestedTab("added")
      await loadConnections()
    } catch (error) {
      setConnectionError(
        getErrorMessage(
          error,
          "Could not save data source connection."
        )
      )
      console.error(error)
    } finally {
      setCreatingSourceType(null)
    }
  }

  async function handleDeleteSourceConnection(
    connection: DataSourceConnection
  ) {
    if (!user?.id || !canConfigureWorkspace || creatingSourceType || deletingConnectionId !== null) return
    if (!window.confirm(
      `Remove ${connection.display_name}? This connection will be removed from Configure Added Connections. Dataset files already uploaded will remain, but this source will need to be added and configured again before future pulls.`
    )) return

    setDeletingConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)

    try {
      await deleteDataSourceConnection(
        connection.id,
        user.id,
        activeWorkspaceId
      )

      if (sourceConnections.length === 1) {
        window.history.replaceState(null, "", "#connection-sources")
        setRequestedTab("sources")
      }
      setSourceConnections(
        (currentConnections) =>
          currentConnections.filter(
            (currentConnection) =>
              currentConnection.id !==
              connection.id
          )
      )

      await loadConnections()
    } catch (error) {
      setConnectionError(
        getErrorMessage(
          error,
          "Could not delete data source connection."
        )
      )
      console.error(error)
    } finally {
      setDeletingConnectionId(null)
    }
  }

  async function handleRenameSourceConnection(
    connection: DataSourceConnection,
    displayName: string
  ) {
    await updateConnection(
      connection,
      {
        display_name: displayName,
      },
      "Could not rename data source connection."
    )
  }

  async function handleConfigureSourceConnection(
    connection: DataSourceConnection,
    connectionConfig: Record<string, unknown>
  ) {
    await updateConnection(
      connection,
      {
        connection_config: connectionConfig,
      },
      "Could not configure data source connection."
    )
  }

  async function handleSyncSourceConnection(
    connection: DataSourceConnection,
    payload: DataSourceConnectionSyncPayload
  ) {
    if (!user?.id || !canSyncConnections) return

    setSyncingConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)

    try {
      const result =
        await syncDataSourceConnection(
          connection.id,
          user.id,
          activeWorkspaceId,
          payload
        )

      if (result.status === "queued" && result.job_id) {
        await loadConnections()
        return
      }

      const isEmptySyncResult =
        result.status === "no_data" ||
        (Array.isArray(result.datasets) &&
          result.datasets.length === 0 &&
          result.dataset_id == null &&
          result.row_count == null)

      if (result.status === "error") {
        showConnectionFeedback(
          connection.id,
          "error",
          result.message ??
            `${connection.source_label} could not be synced right now. Please try again shortly.`
        )
        await loadConnections()
        return
      }

      if (isEmptySyncResult) {
        showConnectionFeedback(
          connection.id,
          "no_data",
          result.message ??
            "No records were found for the selected sync period."
        )
        return
      }

      const syncedDatasets = result.datasets ?? [result]
      showConnectionFeedback(
        connection.id,
        "success",
        syncedDatasets.length > 1
          ? `Synced ${syncedDatasets.length} datasets.`
          : `Synced ${result.file_name} with ${result.row_count} rows.`
      )
      await loadConnections()
    } catch (error) {
      const message = getErrorMessage(
        error,
        `${connection.source_label} could not be synced right now. Please try again shortly.`
      )
      showConnectionFeedback(
        connection.id,
        isNoDataMessage(message)
          ? "no_data"
          : "error",
        getCustomerFacingConnectionError(
          error,
          `${connection.source_label} could not be synced right now. Please try again shortly.`
        )
      )
    } finally {
      setSyncingConnectionId(null)
    }
  }

  async function handleStartOAuthConnection(
    connection: DataSourceConnection
  ) {
    if (!user?.id) return
    const missingConfigKeys =
      getMissingRequiredConnectionConfigKeys(
        connection,
        sources
      ).filter((configKey) => configKey !== "resource_types")
    if (missingConfigKeys.length > 0) {
      showConnectionFeedback(
        connection.id,
        "error",
        connection.source_type === "google_ads"
          ? "Enter and save the Google Ads customer ID before connecting with OAuth."
          : "Enter and save the required connection settings before connecting with OAuth."
      )
      return
    }

    setOAuthConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)
    try {
      const result = await startOAuthConnection(
        connection.id,
        user.id,
        activeWorkspaceId
      )
      window.location.assign(result.authorization_url)
    } catch (error) {
      showConnectionFeedback(
        connection.id,
        "error",
        getCustomerFacingConnectionError(
          error,
          `${connection.source_label} authorization could not be started right now. Please try again shortly.`
        )
      )
      setOAuthConnectionId(null)
    }
  }

  async function handleCancelOAuthAuthorization(
    connection: DataSourceConnection
  ) {
    if (!user?.id) return

    setUpdatingConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)
    try {
      await cancelOAuthAuthorization(
        connection.id,
        user.id,
        activeWorkspaceId
      )
      await loadConnections()
      showConnectionFeedback(
        connection.id,
        "success",
        t("Authorization cancelled.")
      )
    } catch (error) {
      showConnectionFeedback(
        connection.id,
        "error",
        getCustomerFacingConnectionError(
          error,
          "Could not cancel connector authorization."
        )
      )
      console.error(error)
    } finally {
      setUpdatingConnectionId(null)
    }
  }

  async function handleRefreshSageBusinesses(
    connection: DataSourceConnection
  ) {
    if (!user?.id) return

    setUpdatingConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)
    try {
      const updatedConnection =
        await refreshSageBusinesses(
          connection.id,
          user.id,
          activeWorkspaceId
        )
      setSourceConnections((currentConnections) =>
        currentConnections.map((currentConnection) =>
          currentConnection.id === updatedConnection.id
            ? updatedConnection
            : currentConnection
        )
      )
      const businessCount =
        updatedConnection.oauth_account_options?.length ?? 0
      showConnectionFeedback(
        connection.id,
        "success",
        businessCount > 1
          ? `Found ${businessCount} Sage businesses. Select one before syncing.`
          : "Sage business list refreshed."
      )
    } catch (error) {
      const status =
        typeof error === "object" &&
        error !== null &&
        "status" in error
          ? error.status
          : undefined
      if (status === 409) {
        await loadConnections()
      }
      showConnectionFeedback(
        connection.id,
        "error",
        getCustomerFacingConnectionError(
          error,
          "Sage businesses could not be loaded. Reconnect with OAuth and try again."
        )
      )
    } finally {
      setUpdatingConnectionId(null)
    }
  }

  async function handleUpdateConnectionSchedule(
    connection: DataSourceConnection,
    enabled: boolean,
    intervalHours: number,
    timeOfDay: string,
    timezone: string,
    dayOfWeek: number
  ) {
    if (!user?.id) return
    setUpdatingConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)
    try {
      const updatedConnection =
        await updateDataSourceConnectionSchedule(
          connection.id,
          {
            enabled,
            interval_hours: intervalHours,
            time_of_day: timeOfDay,
            timezone,
            day_of_week: dayOfWeek,
          },
          user.id,
          activeWorkspaceId
        )
      setSourceConnections((currentConnections) =>
        currentConnections.map((currentConnection) =>
          currentConnection.id === updatedConnection.id
            ? updatedConnection
            : currentConnection
        )
      )
    } catch (error) {
      showConnectionFeedback(
        connection.id,
        "error",
        getCustomerFacingConnectionError(
          error,
          "Could not update connector schedule."
        )
      )
      console.error(error)
    } finally {
      setUpdatingConnectionId(null)
    }
  }

  async function updateConnection(
    connection: DataSourceConnection,
    payload: Parameters<typeof updateDataSourceConnection>[1],
    fallbackMessage: string
  ) {
    if (!user?.id) return

    setUpdatingConnectionId(connection.id)
    setConnectionError("")
    clearConnectionFeedback(connection.id)

    try {
      const updatedConnection =
        await updateDataSourceConnection(
          connection.id,
          payload,
          user.id,
          activeWorkspaceId
        )

      setSourceConnections(
        (currentConnections) =>
          currentConnections.map(
            (currentConnection) =>
              currentConnection.id ===
              updatedConnection.id
                ? updatedConnection
                : currentConnection
          )
      )

      await loadConnections()
    } catch (error) {
      showConnectionFeedback(
        connection.id,
        "error",
        getCustomerFacingConnectionError(
          error,
          fallbackMessage
        )
      )
      console.error(error)
    } finally {
      setUpdatingConnectionId(null)
    }
  }

  useEffect(() => {
    if (
      !user?.id ||
      !canViewConnections
    ) {
      return
    }

    let ignoreResult = false

    async function loadInitialConnections(
      userId: string
    ) {
      setSources([])
      setSourceConnections([])
      setConnectionError("")
      setConnectionLoadError("")

      const [
        sourcesResult,
        connectionsResult,
      ] = await Promise.allSettled([
        getDatasetSources(
          userId,
          activeWorkspaceId
        ),
        getDataSourceConnections(
          userId,
          activeWorkspaceId
        ),
      ])

      if (ignoreResult) {
        return
      }

      if (sourcesResult.status === "fulfilled") {
        setSources(sourcesResult.value)
      } else {
        const message = getErrorMessage(
          sourcesResult.reason,
          "Could not load data source options."
        )
        setConnectionError(message)
        setConnectionLoadError(message)
        console.error(sourcesResult.reason)
      }

      if (connectionsResult.status === "fulfilled") {
        setSourceConnections(
          connectionsResult.value
        )
      } else {
        const message = getErrorMessage(
          connectionsResult.reason,
          "Could not load data source connections."
        )
        setConnectionError(message)
        setConnectionLoadError(message)
        console.error(connectionsResult.reason)
      }

      if (
        sourcesResult.status === "fulfilled" &&
        connectionsResult.status === "fulfilled"
      ) {
        setConnectionError("")
        setConnectionLoadError("")
      }
    }

    void loadInitialConnections(user.id)

    return () => {
      ignoreResult = true
    }
  }, [
    user?.id,
    activeWorkspaceId,
    canConfigureWorkspace,
    canViewConnections,
    loadRetryKey,
  ])

  useEffect(() => {
    if (
      !user?.id ||
      !canViewConnections ||
      !hasActiveIngestion
    ) {
      return
    }

    let ignoreResult = false
    let timeoutId: number | null = null
    const currentUserId = user.id

    async function pollConnections() {
      try {
        const data = await getDataSourceConnections(
          currentUserId,
          activeWorkspaceId
        )
        if (!ignoreResult) {
          setSourceConnections(data)
        }
      } catch (error) {
        if (!ignoreResult) {
          console.error(error)
        }
      } finally {
        if (!ignoreResult) {
          timeoutId = window.setTimeout(
            () => {
              void pollConnections()
            },
            5000
          )
        }
      }
    }

    timeoutId = window.setTimeout(
      () => {
        void pollConnections()
      },
      5000
    )

    return () => {
      ignoreResult = true
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [
    activeWorkspaceId,
    canViewConnections,
    hasActiveIngestion,
    user?.id,
  ])

  return (
    <div className="space-y-5">
      <DashboardPageHeader
        title="Connections"
      />

      {canViewConnections && connectionError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <span>{connectionError}</span>

          {connectionLoadError && (
            <button
              type="button"
              onClick={() =>
                setLoadRetryKey((currentKey) =>
                  currentKey + 1
                )
              }
              className="h-10 shrink-0 rounded-xl border border-red-200 bg-white px-3 font-medium text-red-700 transition hover:border-red-300"
            >
            {t("Try again")}
            </button>
          )}
        </div>
      )}

      {!loadingWorkspaceAccess &&
        canConfigureWorkspace && <>
        <nav aria-label={t("Connections")} className="flex flex-wrap gap-x-5 border-b text-sm font-medium">
          {([{ id: "connection-sources", label: "Connection sources", active: !showAdded },
            ...(hasAdded ? [{ id: "saved-connections", label: "Configure added connections", active: showAdded }] : [])]).map(tab =>
            <a key={tab.id} href={`#${tab.id}`} aria-controls={`${tab.id}-panel`} aria-current={tab.active ? "location" : undefined}
              className={`min-h-11 content-center border-b-2 py-2 ${tab.active ? "border-[var(--decisionate-brand-primary)] text-[var(--decisionate-brand-primary-text)]" : "border-transparent text-gray-600"}`}>
              {t(tab.label)}
            </a>)}
        </nav>
        <section id="connection-sources-panel" hidden={showAdded} aria-label={t("Connection sources")}>

          <DataSourcePanel
            sources={configurableSources}
            connections={sourceConnections}
            creatingSourceType={creatingSourceType}
            deletingConnectionId={deletingConnectionId}
            loadError={Boolean(connectionLoadError)}
            onCreateConnection={handleCreateSourceConnection}
          />
        </section>
      </>}

      {loadingWorkspaceAccess ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-500"
        >
          Checking workspace access...
        </div>
      ) : !canViewConnections ? (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          Connection access is not available to workspace members.
        </div>
      ) : (
        <section id="saved-connections-panel" hidden={!showAdded} aria-label={t("Added connections")}>

          <DataSourceConnections
            workspaceTimezone={workspaceTimezone}
            connections={
              sourceConnections
            }
            loadError={Boolean(connectionLoadError)}
            sources={configurableSources}
            deletingConnectionId={
              deletingConnectionId
            }
            updatingConnectionId={
              updatingConnectionId
            }
            syncingConnectionId={
              syncingConnectionId
            }
            connectionFeedback={connectionFeedback}
            onDeleteConnection={
              canConfigureWorkspace
                ? handleDeleteSourceConnection
                : undefined
            }
            onRenameConnection={
              canConfigureWorkspace
                ? handleRenameSourceConnection
                : undefined
            }
            onConfigureConnection={
              canConfigureWorkspace
                ? handleConfigureSourceConnection
                : undefined
            }
            onSyncConnection={
              canSyncConnections
                ? handleSyncSourceConnection
                : undefined
            }
            onStartOAuthConnection={
              canConfigureWorkspace
                ? handleStartOAuthConnection
                : undefined
            }
            onRefreshSageBusinesses={
              canConfigureWorkspace
                ? handleRefreshSageBusinesses
                : undefined
            }
            onCancelOAuthAuthorization={
              canConfigureWorkspace
                ? handleCancelOAuthAuthorization
                : undefined
            }
            onUpdateSchedule={
              canConfigureWorkspace
                ? handleUpdateConnectionSchedule
                : undefined
            }
          />
        </section>
      )}
    </div>
  )
}
