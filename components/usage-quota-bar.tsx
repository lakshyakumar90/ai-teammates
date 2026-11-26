"use client"

import { CpuIcon, CoinsIcon } from "lucide-react"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"

export interface UsageQuotaBarProps {
  sandboxHoursUsed: number
  sandboxHoursLimit?: number
  estimatedByokSpendUsd: number
  inputTokens?: number
  outputTokens?: number
}

export function UsageQuotaBar({
  sandboxHoursUsed,
  sandboxHoursLimit = 20,
  estimatedByokSpendUsd,
  inputTokens = 0,
  outputTokens = 0,
}: UsageQuotaBarProps) {
  const pct = Math.min(
    100,
    Math.round((sandboxHoursUsed / Math.max(0.1, sandboxHoursLimit)) * 100)
  )

  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold">
          Usage &amp; Quota
        </CardTitle>
        <CardDescription>
          Monthly 20-hour Daytona sandbox allowance and estimated BYOK token
          spend.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              <CpuIcon className="size-3.5 text-primary" />
              Sandbox Runtime
            </span>
            <span className="font-mono text-muted-foreground">
              {sandboxHoursUsed.toFixed(1)}h / {sandboxHoursLimit}h ({pct}%)
            </span>
          </div>
          <Progress
            value={pct}
            aria-label="Sandbox runtime quota usage"
            className="h-2.5"
          />
        </div>

        <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/40 px-4 py-2.5">
          <div className="space-y-0.5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <CoinsIcon className="size-3.5 text-primary" />
              Estimated BYOK Spend
            </p>
            <p className="font-mono text-lg font-semibold text-foreground">
              ${estimatedByokSpendUsd.toFixed(2)}
            </p>
          </div>
          <div className="text-right font-mono text-[11px] text-muted-foreground">
            <div>{inputTokens.toLocaleString()} in</div>
            <div>{outputTokens.toLocaleString()} out</div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
