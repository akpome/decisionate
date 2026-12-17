import { DatasetJoinWorkspace } from "@/features/datasets/components/dataset-join-workspace"

export default async function MergeDatasetsPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const { from } = await searchParams
  const id = typeof from === "string" && /^\d+$/.test(from) ? Number(from) : 0
  return <DatasetJoinWorkspace mode="merge" fromId={Number.isSafeInteger(id) && id > 0 ? id : undefined} />
}
