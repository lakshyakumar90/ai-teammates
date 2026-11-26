import type { Metadata } from "next"
import { auth } from "@clerk/nextjs/server"
import { eq } from "drizzle-orm"
import { listScheduledJobs } from "@/actions/schedules"
import { SchedulesManager } from "@/components/schedules-manager"
import { db } from "@/lib/db"
import { bots } from "@/lib/db/schema"

export const metadata: Metadata = {
  title: "Scheduled Briefings — AI Teammates",
}

export default async function SchedulesPage() {
  const { userId } = await auth.protect()
  const [userBots, initialSchedules] = await Promise.all([
    db
      .select({ id: bots.id, name: bots.name, job: bots.job })
      .from(bots)
      .where(eq(bots.userId, userId)),
    listScheduledJobs(),
  ])

  return (
    <section className="min-w-0 flex-1 px-4 py-8 sm:px-8 sm:py-12">
      <div className="mx-auto max-w-4xl space-y-6">
        <header>
          <h1 className="text-3xl font-semibold tracking-tight">
            Scheduled Briefings
          </h1>
          <p className="mt-2 text-muted-foreground">
            Run recurring teammate checks and proactive digests pushed straight
            to Telegram via BullMQ repeatable jobs.
          </p>
        </header>

        <SchedulesManager bots={userBots} initialSchedules={initialSchedules} />
      </div>
    </section>
  )
}
