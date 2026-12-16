import { DatasetJoinWorkspace } from "@/features/datasets/components/dataset-join-workspace"

export default async function JoinDatasetsPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const id = typeof from === "string" && /^\d+$/.test(from) ? Number(from) : 0
  return <DatasetJoinWorkspace fromId={Number.isSafeInteger(id) && id > 0 ? id : undefined} />
}
