import { HeaderSkeleton, ListSkeleton } from "./_components/skeletons"

/** Loading skeleton for the custom-objects list: header, toolbar, table. */
export default function CustomObjectsLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading custom objects">
      <HeaderSkeleton />
      <ListSkeleton rows={4} />
    </div>
  )
}
