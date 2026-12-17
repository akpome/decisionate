"use client"

import { useEffect, useRef, useState } from "react"
import { useUser } from "@clerk/nextjs"
import Link from "next/link"
import { GitMerge, Layers2, Link2, Plug, Plus, RefreshCw, Upload, UsersRound, X } from "lucide-react"

import { ConnectionPullWidget } from "@/features/datasets/components/connection-pull-widget"
import { CsvUpload, DatasetUploadNotice, isDatasetUploadBusy, type DatasetUploadStatus } from "@/features/datasets/components/csv-upload"
import { SignedUrlImport } from "@/features/datasets/components/signed-url-import"
import { DatasetList } from "@/features/datasets/components/dataset-list"
import { DatasetProductGuidance } from "@/features/datasets/components/dataset-product-guidance"
import { SampleDatasets } from "@/features/datasets/components/sample-datasets"
import { canImportSample, getSampleFile, sampleWorkspaceFilename, type SampleFile } from "@/features/datasets/lib/sample-files"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import {
  getDataSourceConnections,
  getDatasetSources,
  getDatasets,
  uploadDataset,
  waitForDataIngestionJob,
  type DataSourceConnection,
  type DatasetSourceOption,
  type DatasetSummary,
} from "@/lib/api"
import {
  useActiveWorkspace,
} from "@/lib/use-active-workspace"
import {
  useWorkspaceAccess,
} from "@/lib/use-workspace-access"
import {
  WorkspaceAccessNotice,
} from "@/features/dashboard/components/workspace-access-notice"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { getActiveWorkspaceId } from "@/lib/workspace-context"

function getErrorMessage(
  error: unknown,
  fallback: string
) {
  return error instanceof Error &&
    error.message
    ? error.message
    : fallback
}

export default function DatasetsPage() {
  const { t } = useDecisionateText()
  const [datasets, setDatasets] =
    useState<DatasetSummary[]>([])
  const [sources, setSources] =
    useState<DatasetSourceOption[]>([])
  const [connections, setConnections] =
    useState<DataSourceConnection[]>([])
  const [datasetError, setDatasetError] =
    useState("")
  const [loadingDatasets, setLoadingDatasets] =
    useState(true)
  const [datasetScope, setDatasetScope] = useState("")
  const [sourceError, setSourceError] =
    useState("")
  const [connectionError, setConnectionError] =
    useState("")
  const [initialDataRetryKey, setInitialDataRetryKey] =
    useState(0)
  const [showImportTools, setShowImportTools] = useState(false)
  const [importMode, setImportMode] = useState("file")
  const [fileUploads, setFileUploads] = useState<Record<string, DatasetUploadStatus>>({})
  const sampleImports = useRef(new Set<string>())

  const { user } = useUser()
  const {
    activeWorkspaceId,
    workspaceVersion,
  } =
    useActiveWorkspace(user?.id)
  const {
    canConfigureWorkspace,
    canManageWorkspaceData,
    canViewConnections,
    loadingWorkspaceAccess,
  } =
    useWorkspaceAccess(user?.id)

  const uploadScope = JSON.stringify([user?.id, activeWorkspaceId])
  const uploadStatus = fileUploads[uploadScope] ?? null
  const waitingForDatasets = loadingDatasets || datasetScope !== uploadScope

  function updateUploadStatus(status: DatasetUploadStatus | null) {
    setFileUploads(current => {
      if (status) return { ...current, [uploadScope]: status }
      const next = { ...current }
      delete next[uploadScope]
      return next
    })
  }

  async function loadDatasets() {
    if (!user?.id || getActiveWorkspaceId(user.id) !== activeWorkspaceId) return

    setLoadingDatasets(true)

    try {
      const data =
        await getDatasets(
          user.id,
          activeWorkspaceId,
          user.primaryEmailAddress?.emailAddress
        )

      if (getActiveWorkspaceId(user.id) === activeWorkspaceId) {
        setDatasets(data)
        setDatasetError("")
      }
    } catch (error) {
      if (getActiveWorkspaceId(user.id) === activeWorkspaceId) {
        setDatasetError(
          getErrorMessage(error, "Could not load datasets.")
        )
      }
    } finally {
      if (getActiveWorkspaceId(user.id) === activeWorkspaceId) {
        setDatasetScope(uploadScope)
        setLoadingDatasets(false)
      }
    }
  }

  async function addSample(sample: SampleFile) {
    if (!user?.id || getActiveWorkspaceId(user.id) !== activeWorkspaceId || !canConfigureWorkspace ||
        !canImportSample(sample) || waitingForDatasets || datasetError || isDatasetUploadBusy(uploadStatus) ||
        sampleImports.current.has(uploadScope)) return

    const now = new Date()
    const fileName = sampleWorkspaceFilename(sample, now)
    if (datasets.some(dataset => dataset.file_name === fileName)) return

    sampleImports.current.add(uploadScope)
    updateUploadStatus({ phase: "uploading", fileName })
    try {
      const file = await getSampleFile(sample, now, fileName)
      if (getActiveWorkspaceId(user.id) !== activeWorkspaceId) {
        updateUploadStatus(null)
        return
      }
      const queued = await uploadDataset(file, user.id, activeWorkspaceId)
      updateUploadStatus({ phase: "processing", fileName })
      if (!queued.job_id) throw new Error(t("The sample import could not be confirmed."))
      const job = await waitForDataIngestionJob(queued.job_id, user.id, activeWorkspaceId)
      if (job.status !== "succeeded") throw new Error(t("No dataset was created from this sample."))
      await loadDatasets()
      updateUploadStatus(null)
    } catch (error) {
      updateUploadStatus({ phase: "error", fileName, message: getErrorMessage(error, t("Could not add the sample dataset.")) })
    } finally {
      sampleImports.current.delete(uploadScope)
    }
  }

  useEffect(() => {
    if (!user?.id) return

    let ignoreResult = false

    async function loadInitialData(
      userId: string
    ) {
      setDatasets([])
      setDatasetError("")
      setLoadingDatasets(true)

      const [datasetsResult] =
        await Promise.allSettled([
          getDatasets(
            userId,
            activeWorkspaceId,
            user?.primaryEmailAddress?.emailAddress
          ),
        ])

      if (ignoreResult) {
        return
      }

      if (datasetsResult.status === "fulfilled") {
        setDatasets(datasetsResult.value)
        setDatasetError("")
      } else {
        setDatasetError(
          getErrorMessage(
            datasetsResult.reason,
            "Could not load datasets."
          )
        )
      }

      setDatasetScope(uploadScope)
      setLoadingDatasets(false)

    }

    void loadInitialData(user.id)

    return () => {
      ignoreResult = true
    }
  }, [
    user?.id,
    user?.primaryEmailAddress?.emailAddress,
    activeWorkspaceId,
    initialDataRetryKey,
    uploadScope,
    workspaceVersion,
  ])

  useEffect(() => {
    if (
      !user?.id ||
      !canViewConnections
    ) {
      return
    }

    let ignoreResult = false

    async function loadSourceData(
      userId: string
    ) {
      setSources([])
      setConnections([])
      setSourceError("")
      setConnectionError("")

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
        setSourceError("")
      } else {
        setSourceError(
          getErrorMessage(
            sourcesResult.reason,
            "Could not load upload source options."
          )
        )
      }

      if (
        connectionsResult.status === "fulfilled"
      ) {
        setConnections(connectionsResult.value)
        setConnectionError("")
      } else {
        setConnectionError(
          getErrorMessage(
            connectionsResult.reason,
            "Could not load saved connections."
          )
        )
      }
    }

    void loadSourceData(user.id)

    return () => {
      ignoreResult = true
    }
  }, [
    activeWorkspaceId,
    canConfigureWorkspace,
    canViewConnections,
    initialDataRetryKey,
    user?.id,
    workspaceVersion,
  ])

  return (
    <div className="space-y-6">
      <DashboardPageHeader
        title="Datasets"
        actions={<>
          {canManageWorkspaceData && !loadingWorkspaceAccess && <>
            <Link href="/datasets/join" className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"><GitMerge size={16} aria-hidden="true" />{t("Join datasets")}</Link>
            <Link href="/datasets/merge" className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"><Layers2 size={16} aria-hidden="true" />{t("Merge datasets")}</Link>
            <Link href="/datasets/entity-matching" className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"><UsersRound size={16} aria-hidden="true" />{t("Entity Matching")}</Link>
          </>}
          {canViewConnections && <Link href="/connections" className="inline-flex h-10 items-center gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"><Plug size={16} aria-hidden="true" />{t("Connections")}</Link>}
          {(canConfigureWorkspace || canViewConnections) && <button type="button" aria-expanded={showImportTools} aria-controls="dataset-import-tools" onClick={() => setShowImportTools(current => !current)} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[var(--decisionate-brand-primary)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] hover:opacity-90">
            {showImportTools ? <X size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}{t(showImportTools ? "Close import" : "Add data")}
          </button>}
        </>}
      />

      <DatasetProductGuidance />

      <WorkspaceAccessNotice
        loading={loadingWorkspaceAccess}
        canManageWorkspaceData={canConfigureWorkspace}
        message="This shared workspace is read-only. The business owner handles dataset uploads, connections, and changes."
        className="rounded-lg"
      />

      {sourceError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {sourceError}
        </div>
      )}

      {datasetError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {datasetError}
        </div>
      )}

      {connectionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {connectionError}
        </div>
      )}

      {(sourceError || datasetError || connectionError) && (
        <button
          type="button"
          onClick={() =>
            setInitialDataRetryKey(
              currentKey => currentKey + 1
            )
          }
          className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
        >
          <RefreshCw size={16} aria-hidden="true" />
          {t("Retry data services")}
        </button>
      )}

      {canConfigureWorkspace && <DatasetUploadNotice status={uploadStatus} />}

      {(canConfigureWorkspace || canViewConnections) && (
        <section id="dataset-import-tools" hidden={!showImportTools} className="border-t pt-5">
          <div role="tablist" aria-label={t("Import method")} className="mb-5 flex gap-1 border-b">
            {[
              ...(canConfigureWorkspace ? [{ value: "file", label: "Upload file", icon: Upload }, { value: "link", label: "Import link", icon: Link2 }] : []),
              ...(canViewConnections ? [{ value: "connection", label: "Connection", icon: Plug }] : []),
            ].map(({ value, label, icon: Icon }) => {
              const selected = importMode === value || (!canConfigureWorkspace && value === "connection")
              return <button key={value} id={`import-tab-${value}`} type="button" role="tab" aria-selected={selected} aria-controls={`import-panel-${value}`} tabIndex={selected ? 0 : -1}
                onClick={() => setImportMode(value)}
                onKeyDown={event => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
                  event.preventDefault()
                  const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
                  const index = tabs.indexOf(event.currentTarget)
                  const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
                  tabs[next].click()
                  tabs[next].focus()
                }}
                className={`inline-flex min-h-11 min-w-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium ${selected ? "border-[var(--decisionate-brand-primary)] text-[var(--decisionate-brand-primary-text)]" : "border-transparent text-gray-500 hover:text-gray-800"}`}>
                <Icon size={16} className="hidden shrink-0 sm:block" aria-hidden="true" />{t(label)}
              </button>
            })}
          </div>
          {canConfigureWorkspace && <>
            <div id="import-panel-file" role="tabpanel" aria-labelledby="import-tab-file" hidden={importMode !== "file"}><CsvUpload sources={sources} busy={isDatasetUploadBusy(uploadStatus)} onStatusChange={updateUploadStatus} onUploadSuccess={loadDatasets} /></div>
            <div id="import-panel-link" role="tabpanel" aria-labelledby="import-tab-link" hidden={importMode !== "link"}><SignedUrlImport onImportSuccess={loadDatasets} /></div>
          </>}
          {canViewConnections && <div id="import-panel-connection" role="tabpanel" aria-labelledby="import-tab-connection" hidden={canConfigureWorkspace && importMode !== "connection"}>
            <ConnectionPullWidget connections={connections} loadError={Boolean(connectionError)} />
          </div>}
        </section>
      )}

      <SampleDatasets
        datasets={waitingForDatasets ? [] : datasets}
        canAdd={canConfigureWorkspace}
        busy={waitingForDatasets || Boolean(datasetError) || isDatasetUploadBusy(uploadStatus)}
        addingFile={isDatasetUploadBusy(uploadStatus) ? uploadStatus?.fileName : undefined}
        onAdd={addSample}
      />

      <section aria-label={t("Saved Datasets")}>
        {waitingForDatasets ? (
          <div role="status" aria-live="polite" aria-busy="true" className="space-y-3">
            <span className="sr-only">{t("Loading datasets...")}</span>
            <div aria-hidden="true" className="h-16 animate-pulse rounded-lg bg-gray-200/60" />
            {[0, 1, 2].map(row => <div key={row} aria-hidden="true" className="h-20 animate-pulse rounded-lg bg-gray-100" />)}
          </div>
        ) : (
          <DatasetList datasets={datasets} canDelete={canConfigureWorkspace} canManage={canConfigureWorkspace} loadError={Boolean(datasetError)} onRefresh={loadDatasets} />
        )}
      </section>
    </div>
  )
}
