import type { Sandbox } from "@daytona/sdk"

export const BLOCKED_EGRESS_CIDRS = [
  "169.254.169.254/32", // Cloud instance metadata (AWS/GCP/Azure/DO)
  "169.254.0.0/16", // Link-local metadata & APIPA range
  "10.0.0.0/8", // RFC1918 Class A private
  "172.16.0.0/12", // RFC1918 Class B private
  "192.168.0.0/16", // RFC1918 Class C private
  "100.64.0.0/10", // Carrier-grade NAT / Tailscale / internal mesh
] as const

/**
 * Builds an idempotent shell script that blocks outbound connections to cloud
 * metadata (169.254.169.254) and RFC1918 private CIDRs while preserving
 * localhost (127.0.0.1) for X11/noVNC desktop services.
 */
export function buildEgressHardeningScript(): string {
  const rules = BLOCKED_EGRESS_CIDRS.map(
    (cidr) =>
      `iptables -C OUTPUT -d ${cidr} -j REJECT --reject-with icmp-net-prohibited 2>/dev/null || iptables -I OUTPUT 1 -d ${cidr} -j REJECT --reject-with icmp-net-prohibited`
  ).join(" && ")
  return `if command -v iptables >/dev/null 2>&1; then (${rules}) || true; fi`
}

export function isBlockedEgressIp(ip: string): boolean {
  const clean = ip.trim()
  if (clean === "169.254.169.254" || clean.startsWith("169.254.")) return true
  if (clean.startsWith("10.")) return true
  if (clean.startsWith("192.168.")) return true
  const m172 = /^172\.(\d+)\./.exec(clean)
  if (m172) {
    const second = Number(m172[1])
    if (second >= 16 && second <= 31) return true
  }
  const m100 = /^100\.(\d+)\./.exec(clean)
  if (m100) {
    const second = Number(m100[1])
    if (second >= 64 && second <= 127) return true
  }
  return false
}

export async function applySandboxEgressPolicy(
  sandbox: Pick<Sandbox, "process">
): Promise<void> {
  const script = buildEgressHardeningScript()
  await sandbox.process.executeCommand(script)
}
