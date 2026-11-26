"use client"

import { useState } from "react"
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  TerminalIcon,
  XCircleIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"

export interface ToolStepItem {
  id: string
  toolName: string
  summary: string
  status: "running" | "success" | "error" | "approval_pending"
  durationMs?: number
  exitCode?: number | null
  inputPreview?: string
  outputPreview?: string
  beforeScreenshotUrl?: string
  afterScreenshotUrl?: string
}

export function ToolStepTimeline({ steps }: { steps: ToolStepItem[] }) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)

  if (steps.length === 0) return null

  const toggle = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div
      className="my-2 space-y-2 rounded-xl border border-border/80 bg-card/70 p-3 backdrop-blur-xs"
      aria-label="Tool step timeline"
    >
      <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <TerminalIcon className="size-3.5 text-primary" />
          Execution Timeline ({steps.length}{" "}
          {steps.length === 1 ? "step" : "steps"})
        </span>
      </div>

      <ol className="space-y-1.5">
        {steps.map((step) => {
          const isOpen = Boolean(expandedIds[step.id])
          return (
            <li
              key={step.id}
              className="rounded-lg border border-border/60 bg-background/80 transition-colors"
            >
              <button
                type="button"
                onClick={() => toggle(step.id)}
                aria-expanded={isOpen}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {isOpen ? (
                    <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  {step.status === "error" ? (
                    <XCircleIcon className="size-3.5 shrink-0 text-destructive" />
                  ) : (
                    <CheckCircle2Icon className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span className="font-mono font-semibold text-foreground">
                    {step.toolName}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {step.summary}
                  </span>
                </span>

                <span className="flex shrink-0 items-center gap-2">
                  {typeof step.exitCode === "number" && (
                    <Badge
                      variant={step.exitCode === 0 ? "secondary" : "destructive"}
                      className="h-5 px-1.5 font-mono text-[10px]"
                    >
                      exit {step.exitCode}
                    </Badge>
                  )}
                  <Badge
                    variant={
                      step.status === "error"
                        ? "destructive"
                        : step.status === "approval_pending"
                          ? "outline"
                          : "secondary"
                    }
                    className="h-5 px-1.5 text-[10px] capitalize"
                  >
                    {step.status.replace("_", " ")}
                  </Badge>
                  {typeof step.durationMs === "number" && (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                      <ClockIcon className="size-3" />
                      {step.durationMs < 1000
                        ? `${step.durationMs}ms`
                        : `${(step.durationMs / 1000).toFixed(1)}s`}
                    </span>
                  )}
                </span>
              </button>

              {isOpen && (
                <div className="space-y-2 border-t border-border/60 px-3 py-2.5 text-xs">
                  {step.inputPreview && (
                    <div>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Command / Input
                      </p>
                      <pre className="max-h-36 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] text-foreground">
                        {step.inputPreview}
                      </pre>
                    </div>
                  )}
                  {step.outputPreview && (
                    <div>
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Output
                      </p>
                      <pre className="max-h-40 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-[11px] text-foreground">
                        {step.outputPreview}
                      </pre>
                    </div>
                  )}
                  {(step.beforeScreenshotUrl || step.afterScreenshotUrl) && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {step.beforeScreenshotUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxUrl(step.beforeScreenshotUrl ?? null)
                          }
                          className="group overflow-hidden rounded-md border border-border text-left"
                        >
                          <span className="block bg-muted/60 px-2 py-1 text-[10px] font-medium text-muted-foreground">
                            Before
                          </span>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={step.beforeScreenshotUrl}
                            alt={`Before ${step.toolName}`}
                            className="h-24 w-full object-cover transition-transform group-hover:scale-105"
                          />
                        </button>
                      )}
                      {step.afterScreenshotUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxUrl(step.afterScreenshotUrl ?? null)
                          }
                          className="group overflow-hidden rounded-md border border-border text-left"
                        >
                          <span className="block bg-muted/60 px-2 py-1 text-[10px] font-medium text-muted-foreground">
                            After
                          </span>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={step.afterScreenshotUrl}
                            alt={`After ${step.toolName}`}
                            className="h-24 w-full object-cover transition-transform group-hover:scale-105"
                          />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>

      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Step screenshot preview"
            className="max-h-[85vh] max-w-[90vw] rounded-lg border border-border shadow-2xl"
          />
        </div>
      )}
    </div>
  )
}
