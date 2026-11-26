"use client"

import { useState, useTransition } from "react"
import { PlugIcon, PlusIcon, Trash2Icon } from "lucide-react"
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
import { toast } from "@/components/ui/toast"
import {
  addBotMcpServer,
  deleteBotMcpServer,
  toggleBotMcpServer,
} from "@/actions/mcp"

export interface McpServerItem {
  id: string
  botId: string
  name: string
  url: string
  enabled: boolean
  hasAuthHeader: boolean
}

export function BotMcpPanel({
  botId,
  initialServers,
}: {
  botId: string
  initialServers: McpServerItem[]
}) {
  const [servers, setServers] = useState<McpServerItem[]>(initialServers)
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")
  const [authHeader, setAuthHeader] = useState("")
  const [isPending, startTransition] = useTransition()

  function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const res = await addBotMcpServer({
        botId,
        name,
        url,
        authHeader: authHeader || undefined,
      })
      if ("error" in res && res.error) {
        toast.add({ title: "MCP server error", description: res.error, type: "error" })
        return
      }
      if ("server" in res && res.server) {
        setServers((prev) => [...prev, res.server])
        setName("")
        setUrl("")
        setAuthHeader("")
        toast.add({
          title: "MCP server connected",
          description: `${res.server.name} tools will be discovered on the next turn.`,
          type: "success",
        })
      }
    })
  }

  function handleToggle(serverId: string, enabled: boolean) {
    startTransition(async () => {
      await toggleBotMcpServer(botId, serverId, enabled)
      setServers((prev) =>
        prev.map((s) => (s.id === serverId ? { ...s, enabled } : s))
      )
    })
  }

  function handleDelete(serverId: string) {
    startTransition(async () => {
      await deleteBotMcpServer(botId, serverId)
      setServers((prev) => prev.filter((s) => s.id !== serverId))
    })
  }

  return (
    <Card className="border-border/70 bg-card/80">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <PlugIcon className="size-4 text-primary" />
          Skills &amp; MCP Servers
        </CardTitle>
        <CardDescription>
          Connect Streamable HTTP JSON-RPC 2.0 MCP servers (such as Excalidraw
          MCP, GitHub, or Linear) to dynamically extend this teammate&apos;s tools.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="mcp-name" className="text-xs">
              Server Name
            </Label>
            <Input
              id="mcp-name"
              placeholder="Excalidraw"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mcp-url" className="text-xs">
              Streamable HTTP URL
            </Label>
            <Input
              id="mcp-url"
              type="url"
              placeholder="https://mcp.example.com/rpc"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mcp-auth" className="text-xs">
              Bearer Token (optional)
            </Label>
            <div className="flex gap-2">
              <Input
                id="mcp-auth"
                type="password"
                placeholder="Encrypted at rest"
                value={authHeader}
                onChange={(e) => setAuthHeader(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={isPending}>
                <PlusIcon className="size-4" />
                Add
              </Button>
            </div>
          </div>
        </form>

        <div className="space-y-2">
          {servers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              No external MCP servers configured for this teammate yet.
            </p>
          ) : (
            servers.map((server) => (
              <div
                key={server.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background/80 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">
                      {server.name}
                    </span>
                    {server.hasAuthHeader && (
                      <Badge variant="outline" className="h-4 px-1 text-[10px]">
                        Auth Encrypted
                      </Badge>
                    )}
                  </div>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {server.url}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={server.enabled}
                    onCheckedChange={(v) => handleToggle(server.id, Boolean(v))}
                    aria-label={`Enable ${server.name}`}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDelete(server.id)}
                    aria-label={`Remove ${server.name}`}
                  >
                    <Trash2Icon className="size-3.5 text-destructive" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  )
}
