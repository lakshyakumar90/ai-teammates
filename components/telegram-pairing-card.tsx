"use client"

import { useState, useTransition } from "react"
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  QrCodeIcon,
  SendIcon,
  UnlinkIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import {
  createTelegramPairLink,
  disconnectTelegram,
} from "@/actions/telegram"

interface TelegramPairingCardProps {
  initialConnected: boolean
  initialPairedAt?: string
  initialChatId?: string
}

export function TelegramPairingCard({
  initialConnected,
  initialPairedAt,
  initialChatId,
}: TelegramPairingCardProps) {
  const [connected, setConnected] = useState(initialConnected)
  const [pairedAt] = useState(initialPairedAt)
  const [pairData, setPairData] = useState<{
    deepLink: string
    qrSvg: string
    expiresAt: string
    botUsername: string
  } | null>(null)
  const [copied, setCopied] = useState(false)
  const [isPending, startTransition] = useTransition()

  function handleGenerate() {
    startTransition(async () => {
      const res = await createTelegramPairLink()
      if ("error" in res && res.error) {
        toast.add({
          title: "Pairing failed",
          description: res.error,
          type: "error",
        })
        return
      }
      if ("success" in res && res.success) {
        setPairData({
          deepLink: res.deepLink,
          qrSvg: res.qrSvg,
          expiresAt: res.expiresAt,
          botUsername: res.botUsername,
        })
        toast.add({
          title: "Pairing link ready",
          description: "Scan the QR code or open the link within 5 minutes.",
          type: "success",
        })
      }
    })
  }

  function handleDisconnect() {
    startTransition(async () => {
      const res = await disconnectTelegram()
      if ("error" in res && res.error) {
        toast.add({
          title: "Disconnect failed",
          description: res.error,
          type: "error",
        })
        return
      }
      setConnected(false)
      setPairData(null)
      toast.add({
        title: "Telegram disconnected",
        description: "Your Telegram account has been unlinked.",
        type: "success",
      })
    })
  }

  async function handleCopy() {
    if (!pairData) return
    await navigator.clipboard.writeText(pairData.deepLink)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Card className="mx-auto mb-8 max-w-4xl border-border/70 bg-card/80 backdrop-blur-sm">
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <SendIcon className="size-4 text-primary" />
            <CardTitle className="text-lg">Telegram Channel</CardTitle>
            <Badge variant={connected ? "default" : "secondary"}>
              {connected ? "Connected" : "Not connected"}
            </Badge>
          </div>
          <CardDescription>
            Chat with your AI Teammates from Telegram, route Forum Topics to
            dedicated threads, approve risky commands, and receive scheduled
            cron briefings.
          </CardDescription>
        </div>
        {connected ? (
          <Button
            variant="outline"
            size="sm"
            disabled={isPending}
            onClick={handleDisconnect}
            className="shrink-0"
          >
            {isPending ? <Spinner /> : <UnlinkIcon className="size-4" />}
            Disconnect Telegram
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={isPending}
            onClick={handleGenerate}
            className="shrink-0"
          >
            {isPending ? <Spinner /> : <QrCodeIcon className="size-4" />}
            Generate Pair Link
          </Button>
        )}
      </CardHeader>

      <CardContent className="space-y-4">
        {connected && (
          <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            Linked to Telegram chat{" "}
            <span className="font-mono text-foreground">
              {initialChatId || "active"}
            </span>
            {pairedAt
              ? ` on ${new Date(pairedAt).toLocaleDateString()}.`
              : "."}
          </div>
        )}

        {pairData && !connected && (
          <div className="grid gap-6 rounded-xl border border-border bg-muted/30 p-5 sm:grid-cols-[184px_1fr] sm:items-center">
            <div
              className="mx-auto overflow-hidden rounded-lg border border-border bg-white p-2 shadow-xs"
              aria-label="Telegram pairing QR code"
              dangerouslySetInnerHTML={{ __html: pairData.qrSvg }}
            />
            <div className="space-y-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  One-time signed deep link (expires in 5 minutes)
                </p>
                <p className="text-xs text-muted-foreground">
                  Open this link in Telegram or scan the QR code with your phone
                  camera to link{" "}
                  <span className="font-mono">@{pairData.botUsername}</span>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="max-w-full truncate rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground">
                  {pairData.deepLink}
                </code>
                <Button variant="outline" size="sm" onClick={handleCopy}>
                  {copied ? (
                    <CheckIcon className="size-3.5" />
                  ) : (
                    <CopyIcon className="size-3.5" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <a
                  href={pairData.deepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                >
                  Open in Telegram
                  <ExternalLinkIcon className="size-3.5" />
                </a>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
