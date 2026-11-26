import { spawn } from "node:child_process"
import { assertAllowedRepoPath } from "./security"

export const BRIDGE_COMMAND_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes

export type BridgeToolName =
  | "local_codex_run"
  | "local_opencode_run"
  | "local_git_status"
  | "local_read_diff"

export interface BridgeExecResult {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

function spawnSafe(
  command: string,
  args: string[],
  cwd: string,
  options: {
    timeoutMs?: number
    onChunk?: (stream: "stdout" | "stderr", chunk: string) => void
  } = {}
): Promise<BridgeExecResult> {
  const timeoutMs = options.timeoutMs ?? BRIDGE_COMMAND_TIMEOUT_MS

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      env: process.env,
    })

    let stdout = ""
    let stderr = ""
    let timedOut = false

    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGTERM")
      setTimeout(() => child.kill("SIGKILL"), 3000).unref()
    }, timeoutMs)

    child.stdout?.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8")
      stdout += text
      options.onChunk?.("stdout", text)
    })

    child.stderr?.on("data", (buf: Buffer) => {
      const text = buf.toString("utf8")
      stderr += text
      options.onChunk?.("stderr", text)
    })

    child.on("error", (err) => {
      clearTimeout(timer)
      reject(err)
    })

    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ exitCode: code, stdout, stderr, timedOut })
    })
  })
}

export async function executeLocalBridgeTool(
  toolName: BridgeToolName,
  args: Record<string, unknown>,
  allowedDirs: string[],
  options: {
    timeoutMs?: number
    onChunk?: (stream: "stdout" | "stderr", chunk: string) => void
  } = {}
): Promise<BridgeExecResult> {
  const repo = assertAllowedRepoPath(String(args.repo ?? ""), allowedDirs)

  switch (toolName) {
    case "local_git_status":
      return spawnSafe("git", ["status", "--short", "--branch"], repo, options)

    case "local_read_diff":
      return spawnSafe("git", ["diff", "--stat", "--patch"], repo, options)

    case "local_codex_run": {
      const prompt = String(args.prompt ?? "").trim()
      if (!prompt) throw new Error("prompt is required for local_codex_run")
      return spawnSafe("codex", ["exec", prompt], repo, options)
    }

    case "local_opencode_run": {
      const prompt = String(args.prompt ?? "").trim()
      if (!prompt) throw new Error("prompt is required for local_opencode_run")
      return spawnSafe("opencode", ["run", prompt], repo, options)
    }

    default:
      throw new Error(`Unsupported bridge tool: ${String(toolName)}`)
  }
}
