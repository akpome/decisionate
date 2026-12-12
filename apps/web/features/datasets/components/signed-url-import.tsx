"use client"

import { trackProductAction } from "@/features/product-usage/events"

import { useState } from "react"
import { useUser } from "@clerk/nextjs"

import {
  importDatasetFromSignedUrl,
  waitForDataIngestionJob,
} from "@/lib/api"
import {
  useActiveWorkspace,
} from "@/lib/use-active-workspace"
import { useDecisionateText } from "@/app/use-decisionate-language"

type SignedUrlImportProps = {
  onImportSuccess: () => void
}

export function SignedUrlImport({
  onImportSuccess,
}: SignedUrlImportProps) {
  const { t } = useDecisionateText()
  const { user } = useUser()
  const { activeWorkspaceId } =
    useActiveWorkspace(user?.id)
  const [url, setUrl] = useState("")
  const [fileName, setFileName] = useState("")
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState("")
  const [errorMessage, setErrorMessage] = useState("")

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault()

    if (!user?.id) {
      setErrorMessage(t("Sign in before importing a cloud file."))
      return
    }

    if (!url.trim()) {
      setErrorMessage(t("Paste a signed file URL first."))
      return
    }

    setLoading(true)
    setNotice("")
    setErrorMessage("")

    try {
      const result =
        await importDatasetFromSignedUrl(
          {
            url: url.trim(),
            ...(fileName.trim()
              ? { file_name: fileName.trim() }
              : {}),
          },
          user.id,
          activeWorkspaceId
        )
      if (
        result.status === "queued" &&
        result.job_id
      ) {
        const job = await waitForDataIngestionJob(
          result.job_id,
          user.id,
          activeWorkspaceId
        )
        if (job.status === "succeeded") trackProductAction("dataset_imported")
      }
      setUrl("")
      setFileName("")
      setNotice(`${t("Imported")} ${result.file_name}.`)
      await onImportSuccess()
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : t("Cloud file import failed.")
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div>
      <div>
        <h3 className="text-base font-semibold">
          {t("Import from Google Drive or OneDrive")}
        </h3>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2 sm:items-end lg:grid-cols-[minmax(0,1fr)_220px_auto]"
      >
        <label className="min-w-0 text-sm font-medium text-gray-700">
          {t("Signed file URL")}
          <input
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://..."
            className="mt-1 block h-10 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-sm font-normal text-gray-700"
          />
        </label>

        <label className="min-w-0 text-sm font-medium text-gray-700">
          {t("File name (optional)")}
          <input
            type="text"
            value={fileName}
            onChange={(event) => setFileName(event.target.value)}
            placeholder="marketing.csv"
            className="mt-1 block h-10 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-sm font-normal text-gray-700"
          />
        </label>

        <button
          type="submit"
          disabled={loading}
          className="h-10 rounded-lg border border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-text)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 lg:col-span-1"
        >
          {loading ? t("Importing...") : t("Import file")}
        </button>
      </form>

      {notice && (
        <p className="mt-3 text-sm text-green-700" role="status">
          {notice}
        </p>
      )}
      {errorMessage && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {errorMessage}
        </p>
      )}
    </div>
  )
}
