export function PageShimmer({
  variant = "dashboard",
}: {
  variant?: "dashboard" | "chat" | "account"
}) {
  if (variant === "chat") {
    return (
      <div
        role="status"
        aria-label="Loading workspace"
        className="flex min-h-dvh w-full flex-1 flex-col bg-background p-4 sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between border-b border-border pb-4">
          <div className="flex items-center gap-3">
            <div className="shimmer-block size-9 rounded-full" />
            <div className="space-y-2">
              <div className="shimmer-block h-4 w-36 rounded-md" />
              <div className="shimmer-block h-3 w-24 rounded-md" />
            </div>
          </div>
          <div className="shimmer-block h-8 w-28 rounded-lg" />
        </div>

        <div className="flex flex-1 flex-col gap-4 py-4">
          <div className="shimmer-block h-16 w-3/5 self-end rounded-2xl" />
          <div className="shimmer-block h-28 w-4/5 rounded-2xl" />
          <div className="shimmer-block h-20 w-2/3 rounded-2xl" />
        </div>

        <div className="mt-auto pt-4">
          <div className="shimmer-block h-20 w-full rounded-2xl" />
        </div>
      </div>
    )
  }

  return (
    <div
      role="status"
      aria-label="Loading workspace"
      className="flex min-h-dvh w-full flex-1 flex-col gap-6 bg-background px-4 py-8 sm:px-8 sm:py-12"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <div className="space-y-2">
          <div className="shimmer-block h-9 w-56 rounded-lg" />
          <div className="shimmer-block h-4 w-96 max-w-full rounded-md" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="shimmer-block h-36 rounded-2xl" />
          <div className="shimmer-block h-36 rounded-2xl" />
          <div className="shimmer-block h-36 rounded-2xl" />
        </div>
        <div className="shimmer-block h-64 w-full rounded-2xl" />
      </div>
    </div>
  )
}
