"use client"

import { useState, useTransition } from "react"
import { CalendarClockIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  createScheduledJob,
  deleteScheduledJob,
  toggleScheduledJob,
} from "@/actions/schedules"

interface BotOption {
  id: string
  name: string
  job: string
}

interface ScheduleItem {
  id: string
  botId: string
  name: string
  cronExpr: string
  prompt: string
  channel: string
  enabled: boolean
}

const CRON_PRESETS = [
  { label: "Daily 9:00 AM", expr: "0 9 * * *" },
  { label: "Weekdays 8:30 AM", expr: "30 8 * * 1-5" },
  { label: "Every Hour", expr: "0 * * * *" },
  { label: "Every 2 Min (Test)", expr: "*/2 * * * *" },
]

export function SchedulesManager({
  bots,
  initialSchedules,
}: {
  bots: BotOption[]
  initialSchedules: ScheduleItem[]
}) {
  const [schedules, setSchedules] = useState<ScheduleItem[]>(initialSchedules)
  const [botId, setBotId] = useState(bots[0]?.id ?? "")
  const [name, setName] = useState("Morning Engineering Digest")
  const [cronExpr, setCronExpr] = useState("0 9 * * *")
  const [prompt, setPrompt] = useState(
    "Check open PRs, summarize overnight CI runs, and send a 5-bullet morning briefing."
  )
  const [isPending, startTransition] = useTransition()

  function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const res = await createScheduledJob({
        botId,
        name,
        cronExpr,
        prompt,
        channel: "telegram",
      })
      if ("error" in res && res.error) {
        toast.add({ title: "Could not create schedule", description: res.error, type: "error" })
        return
      }
      if ("job" in res && res.job) {
        setSchedules((prev) => [res.job, ...prev])
        toast.add({
          title: "Schedule created",
          description: `"${res.job.name}" will run on ${res.job.cronExpr}.`,
          type: "success",
        })
      }
    })
  }

  function handleToggle(id: string, next: boolean) {
    startTransition(async () => {
      const res = await toggleScheduledJob(id, next)
      if ("error" in res && res.error) {
        toast.add({ title: "Update failed", description: res.error, type: "error" })
        return
      }
      setSchedules((prev) =>
        prev.map((item) => (item.id === id ? { ...item, enabled: next } : item))
      )
    })
  }

  function handleDelete(id: string) {
    startTransition(async () => {
      const res = await deleteScheduledJob(id)
      if ("error" in res && res.error) {
        toast.add({ title: "Delete failed", description: res.error, type: "error" })
        return
      }
      setSchedules((prev) => prev.filter((item) => item.id !== id))
      toast.add({ title: "Schedule deleted", type: "success" })
    })
  }

  return (
    <div className="space-y-8">
      <Card className="border-border/70 bg-card/80">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <PlusIcon className="size-4 text-primary" />
            New Proactive Cron Briefing
          </CardTitle>
          <CardDescription>
            Schedule any teammate to run autonomously on a cron expression and
            deliver its report directly to Telegram.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="schedule-name">Schedule Name</Label>
              <Input
                id="schedule-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="schedule-bot">Teammate</Label>
              <select
                id="schedule-bot"
                value={botId}
                onChange={(e) => setBotId(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                required
              >
                {bots.length === 0 ? (
                  <option value="">Create a teammate first</option>
                ) : (
                  bots.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} — {b.job}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="schedule-cron">Cron Expression (5-field UTC)</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id="schedule-cron"
                  value={cronExpr}
                  onChange={(e) => setCronExpr(e.target.value)}
                  className="max-w-xs font-mono"
                  required
                />
                {CRON_PRESETS.map((p) => (
                  <Button
                    key={p.expr}
                    type="button"
                    size="sm"
                    variant={cronExpr === p.expr ? "default" : "outline"}
                    onClick={() => setCronExpr(p.expr)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="schedule-prompt">Briefing Prompt</Label>
              <Textarea
                id="schedule-prompt"
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                required
              />
            </div>

            <div className="sm:col-span-2">
              <Button type="submit" disabled={isPending || bots.length === 0}>
                {isPending && <Spinner />}
                Create Schedule
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">
          Active Schedules ({schedules.length})
        </h2>
        {schedules.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-10 text-center text-sm text-muted-foreground">
              <CalendarClockIcon className="mb-3 size-8 opacity-60" />
              No scheduled briefings yet. Create your first cron job above.
            </CardContent>
          </Card>
        ) : (
          schedules.map((item) => {
            const bot = bots.find((b) => b.id === item.botId)
            return (
              <Card key={item.id} className="border-border/70">
                <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">
                        {item.name}
                      </span>
                      <Badge variant="outline" className="font-mono text-xs">
                        {item.cronExpr}
                      </Badge>
                      <Badge variant="secondary" className="capitalize">
                        {item.channel}
                      </Badge>
                      {bot && (
                        <span className="text-xs text-muted-foreground">
                          {bot.name}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">{item.prompt}</p>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-center">
                    <Switch
                      checked={item.enabled}
                      onCheckedChange={(checked) =>
                        handleToggle(item.id, Boolean(checked))
                      }
                      aria-label={`Toggle ${item.name}`}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(item.id)}
                      aria-label={`Delete ${item.name}`}
                    >
                      <Trash2Icon className="size-4 text-destructive" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })
        )}
      </div>
    </div>
  )
}
