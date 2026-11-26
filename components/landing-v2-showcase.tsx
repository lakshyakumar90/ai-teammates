"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import {
  ArrowUpRightIcon,
  BotIcon,
  CpuIcon,
  LayersIcon,
  LockIcon,
  PlugIcon,
  RadioIcon,
  SendIcon,
  ShieldCheckIcon,
  TerminalIcon,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"

gsap.registerPlugin(ScrollTrigger)

const UPGRADE_TABS = [
  {
    id: "ai-core",
    label: "From-Scratch LLM Loop",
    badge: "Phase 1",
    title: "Raw Native-Fetch SSE & Multi-Step Agentic Loop",
    description:
      "Zero Vercel AI SDK black boxes. Our custom AsyncGenerator SSE parser decodes OpenAI, OpenRouter, and Gemini streams directly, validates tool args with Zod, serializes X11 desktop calls, breaks SHA-256 scroll loops, and handles single-stream Bot A -> Bot B handoffs.",
    code: `// lib/ai/core/agent-loop.ts
for await (const event of provider.stream({ apiKey, model, messages, tools })) {
  if (event.type === "text_delta") emit(event)
  if (event.type === "tool_call_complete") {
    const args = tool.schema.parse(JSON.parse(event.argumentsJson))
    if (tool.requiresApproval(args)) return pauseForTelegramApproval(args)
    const out = await runInSerialGroup("x11", () => tool.execute(args))
  }
}`,
    metrics: [
      { label: "Max Steps (Direct)", value: "20 steps" },
      { label: "Max Steps (Group)", value: "6 steps" },
      { label: "Handoff Cap", value: "1 transfer / turn" },
    ],
  },
  {
    id: "bullmq",
    label: "BullMQ + Redis Streams",
    badge: "Phase 2",
    title: "Reload-Safe Durable Workers Without Managed Lock-In",
    description:
      "Self-hosted BullMQ workers stream every token to Redis Streams (XADD MAXLEN ~ 2000). Refresh the browser mid-turn and our Next.js SSE route replays missed frames via Last-Event-ID and tails live chunks with XREAD BLOCK 5000.",
    code: `// app/api/chats/[chatId]/stream/route.ts
const lastId = request.headers.get("last-event-id") ?? "0-0"
const missed = await readStreamEvents(runId, lastId, { redis })
for (const item of missed) sendFrame(item.id, item.event)
// Tail live events until "done" or "error"
const live = await readStreamEvents(runId, lastId, { redis, blockMs: 5000 })`,
    metrics: [
      { label: "Stream Buffer", value: "2,000 events" },
      { label: "Lease Cron", value: "Every 60s" },
      { label: "CAS Stop Lock", value: "3 min atomic" },
    ],
  },
  {
    id: "telegram",
    label: "OpenClaw Telegram",
    badge: "Phase 3",
    title: "Forum Topics, Voice Notes, Approvals & Cron Briefings",
    description:
      "Pair your account with a 5-minute SHA-256 deep link and QR code. Route Forum Topics to isolated chats, transcribe voice notes with your BYOK key, approve destructive bash commands via Inline Keyboards, and receive proactive cron digests.",
    code: `// Telegram Inline Keyboard Approval Waitpoint
[Bot] Approval required for tool \`bash\`:
      git push origin upgrade
      [ ✅ Approve ]   [ ❌ Reject ]

// Callback query -> updates pending_approvals -> enqueues resume-run`,
    metrics: [
      { label: "Edit Throttle", value: "1,000 ms" },
      { label: "Split Limit", value: "4,096 chars" },
      { label: "Pair Token TTL", value: "5 minutes" },
    ],
  },
  {
    id: "mcp-bridge",
    label: "MCP & Local CLI Bridge",
    badge: "Phase 4",
    title: "Streamable HTTP MCP Client + Outbound Local Codex/OpenCode Bridge",
    description:
      "Connect any JSON-RPC 2.0 MCP server (like Excalidraw MCP) per teammate, or run `pnpm bridge:start` on your laptop to expose allow-listed repos to cloud teammates over an outbound WebSocket—zero inbound ports required.",
    code: `// packages/local-bridge (outbound WS, shell: false)
$ pnpm bridge:start
[local-bridge] connected -> wss://worker/bridge
[local-bridge] allowedDirs: ["/home/dev/ai-teammates"]
[local-bridge] local_git_status -> exit 0 (## upgrade)
[local-bridge] local_codex_run -> requiresApproval: true`,
    metrics: [
      { label: "MCP Protocol", value: "JSON-RPC 2.0" },
      { label: "CLI Timeout", value: "5 min hard cap" },
      { label: "Shell Injection", value: "shell: false" },
    ],
  },
  {
    id: "hardening",
    label: "Hardening & BYOK",
    badge: "Phase 5",
    title: "AES-256-GCM Postgres Keys, Egress Blocking & Prefix Caching",
    description:
      "BYOK keys live in AES-256-GCM encrypted Postgres instead of rate-limited Clerk metadata. Opening a 1:1 chat pre-warms its Daytona sandbox, blocks 169.254.169.254 and RFC1918 CIDRs, and attaches provider-aware prompt prefix cache keys.",
    code: `// lib/daytona-egress.ts
BLOCKED_EGRESS_CIDRS = [
  "169.254.169.254/32", // Cloud metadata blocked
  "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"
]
// lib/ai/core/providers/prompt-cache.ts -> deterministic prefix cache keys`,
    metrics: [
      { label: "Key Cipher", value: "AES-256-GCM" },
      { label: "SSRF Defense", value: "6 CIDRs blocked" },
      { label: "Cold Start", value: "Pre-warmed 1:1" },
    ],
  },
] as const

const PILLARS = [
  {
    icon: LockIcon,
    phase: "Phase 0",
    title: "Versioned Migrations & Encrypted Postgres BYOK",
    detail:
      "Committed Drizzle SQL migrations, GitHub Actions CI, Clerk proxy route protection, and AES-256-GCM encrypted BYOK keys.",
  },
  {
    icon: CpuIcon,
    phase: "Phase 1",
    title: "From-Scratch Streaming LLM Engine",
    detail:
      "Native fetch SSE parser, OpenAI/OpenRouter/Gemini adapters, Zod tool validation, X11 serialization, and single-stream bot handoffs.",
  },
  {
    icon: RadioIcon,
    phase: "Phase 2",
    title: "Self-Hosted BullMQ + Redis Streams",
    detail:
      "Durable chat workers, reload-safe Last-Event-ID SSE replay, deduplicated sandbox lease stops, and 1-minute recovery cron.",
  },
  {
    icon: SendIcon,
    phase: "Phase 3",
    title: "OpenClaw-Style Telegram Channel",
    detail:
      "QR pairing, Forum Topics routing, voice/photo inputs, 1s throttled streaming edits, inline approval waitpoints, and cron briefings.",
  },
  {
    icon: PlugIcon,
    phase: "Phase 4",
    title: "JSON-RPC 2.0 MCP & Local CLI Bridge",
    detail:
      "Dynamic per-bot Streamable HTTP MCP discovery plus an outbound-WebSocket CLI bridge for local Codex & OpenCode execution.",
  },
  {
    icon: ShieldCheckIcon,
    phase: "Phase 5",
    title: "Sandbox Hardening & Production UI",
    detail:
      "Optimistic warmSandbox(), RFC1918/metadata egress blocking, prefix caching, collapsible tool timeline, sticky VNC bar, and quota meters.",
  },
]

export function LandingV2Showcase() {
  const containerRef = useRef<HTMLDivElement>(null)
  const [activeTabId, setActiveTabId] = useState<string>(UPGRADE_TABS[0].id)
  const activeTab =
    UPGRADE_TABS.find((t) => t.id === activeTabId) ?? UPGRADE_TABS[0]

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const ctx = gsap.context(() => {
      gsap.from(".gsap-reveal-header", {
        y: 28,
        opacity: 0,
        duration: 0.7,
        ease: "power3.out",
        scrollTrigger: {
          trigger: ".gsap-reveal-header",
          start: "top 85%",
          once: true,
        },
      })

      gsap.from(".gsap-pillar-card", {
        y: 26,
        opacity: 0,
        duration: 0.6,
        stagger: 0.08,
        ease: "power2.out",
        scrollTrigger: {
          trigger: ".gsap-pillar-grid",
          start: "top 82%",
          once: true,
        },
      })

      gsap.from(".gsap-interactive-console", {
        y: 32,
        opacity: 0,
        duration: 0.75,
        ease: "power3.out",
        scrollTrigger: {
          trigger: ".gsap-interactive-console",
          start: "top 84%",
          once: true,
        },
      })
    }, containerRef)

    return () => ctx.revert()
  }, [])

  return (
    <section
      ref={containerRef}
      id="v2-architecture"
      className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6 lg:px-8"
      aria-labelledby="v2-architecture-heading"
    >
      <div className="gsap-reveal-header mx-auto max-w-3xl text-center">
        <Badge
          variant="outline"
          className="mb-4 inline-flex items-center gap-1.5 rounded-full border-border bg-card px-3 py-1 text-xs font-medium text-foreground"
        >
          <LayersIcon className="size-3.5 text-primary" />
          AI Teammates v2 — Built From Scratch
        </Badge>
        <h2
          id="v2-architecture-heading"
          className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl lg:text-5xl"
        >
          Engineered end-to-end for durable, multi-channel AI teammates
        </h2>
        <p className="mt-4 text-base text-muted-foreground sm:text-lg">
          Every layer—from raw SSE streaming and BullMQ Redis Streams to
          Telegram approvals, MCP tool discovery, and local Codex/OpenCode
          bridges—is built transparently in-repo with zero black-box lock-in.
        </p>
      </div>

      {/* Interactive Architecture Explorer */}
      <div className="gsap-interactive-console mt-12 overflow-hidden rounded-3xl border border-border bg-card/90 shadow-xl backdrop-blur-sm">
        <div
          className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 p-3 sm:px-5"
          role="tablist"
          aria-label="v2 upgrade architecture tabs"
        >
          {UPGRADE_TABS.map((tab) => {
            const selected = tab.id === activeTab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTabId(tab.id)}
                className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium transition-all ${
                  selected
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-background/80 text-muted-foreground hover:bg-background hover:text-foreground"
                }`}
              >
                <span className="opacity-75">{tab.badge}</span>
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>

        <div className="grid gap-8 p-6 lg:grid-cols-[1.05fr_1.15fr] lg:p-8">
          <div className="flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
                <BotIcon className="size-4" />
                {activeTab.badge} Architecture
              </div>
              <h3 className="text-2xl font-semibold tracking-tight text-foreground">
                {activeTab.title}
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                {activeTab.description}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3">
              {activeTab.metrics.map((metric) => (
                <div
                  key={metric.label}
                  className="rounded-xl border border-border/70 bg-background/80 p-3"
                >
                  <p className="text-[11px] font-medium text-muted-foreground">
                    {metric.label}
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold text-foreground">
                    {metric.value}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col overflow-hidden rounded-2xl border border-border bg-zinc-950 text-zinc-100 shadow-inner">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-2.5 text-xs text-zinc-400">
              <span className="flex items-center gap-2 font-mono">
                <TerminalIcon className="size-3.5 text-emerald-400" />
                {activeTab.label}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-400" />
                Live in v2
              </span>
            </div>
            <pre className="flex-1 overflow-x-auto p-4 font-mono text-xs leading-relaxed text-zinc-200 sm:text-[13px]">
              <code>{activeTab.code}</code>
            </pre>
          </div>
        </div>
      </div>

      {/* 6-Phase Staggered Upgrade Grid */}
      <div className="gsap-pillar-grid mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {PILLARS.map((pillar) => {
          const Icon = pillar.icon
          return (
            <article
              key={pillar.phase}
              className="gsap-pillar-card flex flex-col justify-between rounded-2xl border border-border bg-card/80 p-6 transition-colors hover:border-primary/40"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Icon className="size-5" />
                  </span>
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    {pillar.phase}
                  </Badge>
                </div>
                <h3 className="text-base font-semibold tracking-tight text-foreground">
                  {pillar.title}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {pillar.detail}
                </p>
              </div>
            </article>
          )
        })}
      </div>

      <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
        <Link
          href="/docs/17-v2-architecture-upgrade-guide"
          className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          Read the v2 Architecture Upgrade Guide
          <ArrowUpRightIcon className="size-4" />
        </Link>
        <Link
          href="/schedules"
          className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-5 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          Explore Proactive Cron Schedules
          <ArrowUpRightIcon className="size-4" />
        </Link>
      </div>
    </section>
  )
}
