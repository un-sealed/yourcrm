import { RecordSkeleton } from "../../../_components/skeletons"

/** Loading skeleton for a custom record: hero card plus field and facts columns. */
export default function CustomObjectRecordLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading record">
      <RecordSkeleton />
    </div>
  )
}
