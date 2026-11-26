import { auth } from "@clerk/nextjs/server"
import { getChat } from "@/queries/chats"
import { readStreamEvents } from "@/lib/queue/chat-queue"
import { activeChatRunKey, createRedisConnection } from "@/lib/queue/redis"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(
  request: Request,
  context: { params: Promise<{ chatId: string }> }
) {
  const { userId } = await auth()
  if (!userId) {
    return new Response("Unauthorized", { status: 401 })
  }

  const { chatId } = await context.params
  const chat = await getChat(chatId)
  if (!chat) {
    return new Response("Chat not found", { status: 404 })
  }

  const url = new URL(request.url)
  const redis = createRedisConnection()
  let runId = url.searchParams.get("runId")?.trim() || ""

  if (!runId) {
    runId = (await redis.get(activeChatRunKey(chatId))) || ""
  }

  if (!runId) {
    await redis.quit().catch(() => redis.disconnect())
    return new Response("No active run found for this chat", { status: 404 })
  }

  const initialLastId =
    request.headers.get("last-event-id") ||
    url.searchParams.get("lastEventId") ||
    "0-0"

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastId = initialLastId
      let closed = false

      const sendComment = (comment: string) => {
        if (!closed) {
          controller.enqueue(encoder.encode(`: ${comment}\n\n`))
        }
      }

      const sendFrame = (id: string, data: unknown) => {
        if (!closed) {
          controller.enqueue(
            encoder.encode(`id: ${id}\ndata: ${JSON.stringify(data)}\n\n`)
          )
        }
      }

      const cleanup = async () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // Stream may already be closed
        }
        await redis.quit().catch(() => redis.disconnect())
      }

      request.signal.addEventListener("abort", () => {
        void cleanup()
      })

      try {
        // Phase 1: Replay any missed events immediately without blocking.
        while (!closed && !request.signal.aborted) {
          const missed = await readStreamEvents(runId, lastId, {
            redis,
            count: 200,
          })
          if (missed.length === 0) break
          for (const item of missed) {
            lastId = item.id
            sendFrame(item.id, item.event)
            if (item.event.type === "done" || item.event.type === "error") {
              await cleanup()
              return
            }
          }
        }

        // Phase 2: Tail live events via XREAD BLOCK 5000 until terminal event.
        while (!closed && !request.signal.aborted) {
          const live = await readStreamEvents(runId, lastId, {
            redis,
            blockMs: 5000,
            count: 100,
          })
          if (live.length === 0) {
            sendComment("keepalive")
            continue
          }
          for (const item of live) {
            lastId = item.id
            sendFrame(item.id, item.event)
            if (item.event.type === "done" || item.event.type === "error") {
              await cleanup()
              return
            }
          }
        }
      } catch (err) {
        if (!closed) {
          sendFrame("0-0", {
            type: "error",
            message:
              err instanceof Error ? err.message : "Stream connection error",
          })
        }
      } finally {
        await cleanup()
      }
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
