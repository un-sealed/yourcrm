import { ObjectSkeleton } from "../_components/skeletons"

/** Loading skeleton for a custom object page: header, tabs and records table. */
export default function CustomObjectLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading custom object">
      <ObjectSkeleton />
    </div>
  )
}
