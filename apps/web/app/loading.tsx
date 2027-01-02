export default function RootLoading() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-page">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-surface-1 shadow-card">
        <div
          className="h-8 w-8 animate-spin rounded-full border-2 border-border border-t-brand"
          aria-label="Loading"
        />
      </div>
    </div>
  )
}
