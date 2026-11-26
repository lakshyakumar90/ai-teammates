"use client"

import { useEffect, useState } from "react"
import { MonitorIcon, SquareIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

export interface VncTakeoverBarProps {
  status: "connected" | "warming" | "stopped"
  leaseEndsAt?: string | null
  onStopLease?: () => void | Promise<void>
  stopping?: boolean
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
}

export function VncTakeoverBar({
  status,
  leaseEndsAt,
  onStopLease,
  stopping = false,
}: VncTakeoverBarProps) {
  const [remainingMs, setRemainingMs] = useState<number>(() =>
    leaseEndsAt ? Math.max(0, new Date(leaseEndsAt).getTime() - Date.now()) : 0
  )

  useEffect(() => {
    if (!leaseEndsAt) {
      queueMicrotask(() => setRemainingMs(0))
      return
    }
    const target = new Date(leaseEndsAt).getTime()
    const tick = () => setRemainingMs(Math.max(0, target - Date.now()))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [leaseEndsAt])

  const statusDot =
    status === "connected"
      ? "bg-emerald-500"
      : status === "warming"
        ? "bg-amber-500 animate-pulse"
        : "bg-muted-foreground/50"

  return (
    <div
      className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-3 py-2 backdrop-blur-md"
      role="region"
      aria-label="Sandbox VNC control bar"
    >
      <div className="flex items-center gap-2.5 text-xs">
        <MonitorIcon className="size-4 text-primary" />
        <span className="font-medium text-foreground">Live Desktop</span>
        <span className="inline-flex items-center gap-1.5">
          <span className={`size-2 rounded-full ${statusDot}`} />
          <Badge variant="outline" className="h-5 px-1.5 text-[10px] capitalize">
            {status}
          </Badge>
        </span>
        {leaseEndsAt && status !== "stopped" && (
          <span
            className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px] text-foreground"
            aria-label="Sandbox lease countdown"
          >
            {formatCountdown(remainingMs)} left
          </span>
        )}
      </div>

      {onStopLease && status !== "stopped" && (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={stopping}
          onClick={onStopLease}
          className="h-7 gap-1.5 px-2.5 text-xs"
        >
          <SquareIcon className="size-3 fill-current" />
          {stopping ? "Stopping..." : "Stop Lease"}
        </Button>
      )}
    </div>
  )
}
