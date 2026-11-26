import type { Metadata } from "next"
import { UserProfile } from "@clerk/nextjs"
import { auth } from "@clerk/nextjs/server"
import Link from "next/link"
import { getTelegramConnectionStatus } from "@/actions/telegram"
import { TelegramPairingCard } from "@/components/telegram-pairing-card"

export const metadata: Metadata = { title: "Profile — AI Teammates" }

export default async function ProfilePage() {
  const { userId } = await auth.protect()
  const telegramStatus = await getTelegramConnectionStatus(userId)

  return (
    <section className="min-w-0 flex-1 px-4 py-8 sm:px-8 sm:py-12">
      <header className="mx-auto mb-8 max-w-4xl">
        <h1 className="text-3xl font-semibold tracking-tight">Profile</h1>
        <p className="mt-2 text-muted-foreground">
          Manage your account details, Telegram channel pairing, and security.{" "}
          <Link
            href="/api-keys"
            className="font-medium text-foreground underline underline-offset-4"
          >
            Manage your API keys
          </Link>
          .
        </p>
      </header>

      <TelegramPairingCard
        initialConnected={telegramStatus.connected}
        initialPairedAt={
          telegramStatus.connected ? telegramStatus.pairedAt : undefined
        }
        initialChatId={
          telegramStatus.connected ? telegramStatus.telegramChatId : undefined
        }
      />

      <div className="flex min-w-0 justify-center">
        <UserProfile
          routing="hash"
          appearance={{
            elements: {
              rootBox: "w-full max-w-4xl",
              cardBox: "w-full max-w-full",
            },
          }}
        />
      </div>
    </section>
  )
}
