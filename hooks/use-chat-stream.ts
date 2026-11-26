"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { StreamEvent } from "@/lib/ai/core/types"

export interface UseChatStreamOptions {
  chatId: string
  onEvent?: (event: StreamEvent) => void
  onDone?: () => void
  onError?: (message: string) => void
}

export function useChatStream({
  chatId,
  onEvent,
  onDone,
  onError,
}: UseChatStreamOptions) {
  const [streaming, setStreaming] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const [text, setText] = useState("")
  const [events, setEvents] = useState<StreamEvent[]>([])
  const sourceRef = useRef<EventSource | null>(null)
  const lastEventIdRef = useRef<string>("0-0")

  const storageKey = `ai-teammates:active-run:${chatId}`

  const disconnect = useCallback(() => {
    if (sourceRef.current) {
      sourceRef.current.close()
      sourceRef.current = null
    }
    setStreaming(false)
  }, [])

  const connect = useCallback(
    (targetRunId: string, resumeFromId?: string) => {
      disconnect()
      setRunId(targetRunId)
      setStreaming(true)
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(storageKey, targetRunId)
      }

      const lastId = resumeFromId ?? lastEventIdRef.current ?? "0-0"
      const params = new URLSearchParams({
        runId: targetRunId,
        lastEventId: lastId,
      })
      const es = new EventSource(
        `/api/chats/${encodeURIComponent(chatId)}/stream?${params.toString()}`
      )
      sourceRef.current = es

      es.onmessage = (msg) => {
        if (msg.lastEventId) {
          lastEventIdRef.current = msg.lastEventId
        }
        try {
          const parsed = JSON.parse(msg.data) as StreamEvent
          setEvents((prev) => [...prev, parsed])
          if (parsed.type === "text_delta") {
            setText((prev) => prev + parsed.text)
          }
          onEvent?.(parsed)
          if (parsed.type === "done") {
            if (typeof window !== "undefined") {
              window.sessionStorage.removeItem(storageKey)
            }
            es.close()
            sourceRef.current = null
            setStreaming(false)
            onDone?.()
          } else if (parsed.type === "error") {
            if (typeof window !== "undefined") {
              window.sessionStorage.removeItem(storageKey)
            }
            es.close()
            sourceRef.current = null
            setStreaming(false)
            onError?.(parsed.message)
          }
        } catch {
          // Ignore malformed SSE frames
        }
      }

      es.onerror = () => {
        // Browser EventSource automatically reconnects with Last-Event-ID.
      }
    },
    [chatId, disconnect, onDone, onError, onEvent, storageKey]
  )

  // Auto-reconnect on browser reload if a run was in progress.
  useEffect(() => {
    if (typeof window === "undefined") return
    const savedRunId = window.sessionStorage.getItem(storageKey)
    if (savedRunId) {
      lastEventIdRef.current = "0-0"
      queueMicrotask(() => {
        connect(savedRunId, "0-0")
      })
    }
    return () => {
      if (sourceRef.current) {
        sourceRef.current.close()
        sourceRef.current = null
      }
    }
  }, [connect, storageKey])

  return {
    streaming,
    runId,
    text,
    events,
    connect,
    disconnect,
    reset: () => {
      setText("")
      setEvents([])
      lastEventIdRef.current = "0-0"
    },
  }
}
