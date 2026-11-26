import {
  handleTelegramUpdate,
  verifyTelegramSecretToken,
  type TelegramUpdate,
} from "@/lib/telegram/webhook-handler"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const secretHeader = request.headers.get("x-telegram-bot-api-secret-token")
  if (!verifyTelegramSecretToken(secretHeader)) {
    return Response.json(
      { error: "Invalid Telegram webhook secret token" },
      { status: 401 }
    )
  }

  let update: TelegramUpdate
  try {
    update = (await request.json()) as TelegramUpdate
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400 })
  }

  const result = await handleTelegramUpdate(update)
  return Response.json(result.body, { status: result.status })
}
