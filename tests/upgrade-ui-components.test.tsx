import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { ToolStepTimeline } from "@/components/tool-step-timeline"
import { VncTakeoverBar } from "@/components/vnc-takeover-bar"
import { UsageQuotaBar } from "@/components/usage-quota-bar"
import { PageShimmer } from "@/components/page-shimmer"

describe("Phase 5.2 product-grade UI components", () => {
  it("renders collapsible ToolStepTimeline with exit badge, duration, and expandable output", async () => {
    const user = userEvent.setup()
    render(
      <ToolStepTimeline
        steps={[
          {
            id: "s1",
            toolName: "bash",
            summary: "pnpm test:unit",
            status: "success",
            exitCode: 0,
            durationMs: 1500,
            inputPreview: "pnpm test:unit",
            outputPreview: "81 tests passed",
          },
        ]}
      />
    )

    expect(screen.getByText(/Execution Timeline \(1 step\)/i)).toBeTruthy()
    expect(screen.getByText("exit 0")).toBeTruthy()
    expect(screen.getByText("1.5s")).toBeTruthy()
    expect(screen.queryByText("81 tests passed")).toBeNull()

    await user.click(screen.getByRole("button", { name: /bash/i }))
    expect(screen.getByText("81 tests passed")).toBeTruthy()
  })

  it("renders sticky VncTakeoverBar with status, countdown, and Stop Lease button", async () => {
    const user = userEvent.setup()
    const onStop = vi.fn()
    const future = new Date(Date.now() + 125_000).toISOString()

    render(
      <VncTakeoverBar
        status="connected"
        leaseEndsAt={future}
        onStopLease={onStop}
      />
    )

    expect(screen.getByText("Live Desktop")).toBeTruthy()
    expect(screen.getByText("connected")).toBeTruthy()
    expect(screen.getByLabelText("Sandbox lease countdown")).toBeTruthy()

    await user.click(screen.getByRole("button", { name: /Stop Lease/i }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it("renders UsageQuotaBar with 20h sandbox quota and estimated BYOK spend", () => {
    render(
      <UsageQuotaBar
        sandboxHoursUsed={6.5}
        sandboxHoursLimit={20}
        estimatedByokSpendUsd={3.42}
        inputTokens={120000}
        outputTokens={45000}
      />
    )

    expect(screen.getByText(/6\.5h \/ 20h \(33%\)/)).toBeTruthy()
    expect(screen.getByText("$3.42")).toBeTruthy()
    expect(screen.getByLabelText("Sandbox runtime quota usage")).toBeTruthy()
  })

  it("renders PageShimmer without plain Loading... text", () => {
    const { container } = render(<PageShimmer variant="chat" />)
    expect(container.textContent?.trim()).toBe("")
    expect(container.querySelectorAll(".shimmer-block").length).toBeGreaterThan(3)
  })
})
