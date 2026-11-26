"use client"

import { useEffect, useRef } from "react"
import { warmSandbox } from "@/actions/sandbox"

export function SandboxWarmer({ botId }: { botId?: string | null }) {
  const triggeredForRef = useRef<string | null>(null)

  useEffect(() => {
    if (!botId || triggeredForRef.current === botId) return
    triggeredForRef.current = botId
    void warmSandbox(botId).catch(() => undefined)
  }, [botId])

  return null
}
