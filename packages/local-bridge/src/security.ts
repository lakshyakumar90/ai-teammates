import { existsSync, realpathSync } from "node:fs"
import path from "node:path"

export class PathTraversalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PathTraversalError"
  }
}

function canonicalize(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  if (existsSync(resolved)) {
    try {
      return realpathSync(resolved)
    } catch {
      return resolved
    }
  }
  return resolved
}

/**
 * Strictly validates that `requestedRepo` resolves inside one of `allowedDirs`.
 * Blocks `../` traversal, null bytes, and prefix-collision attacks (e.g. `/repos/app-evil`).
 */
export function assertAllowedRepoPath(
  requestedRepo: string,
  allowedDirs: string[]
): string {
  if (!requestedRepo || typeof requestedRepo !== "string") {
    throw new PathTraversalError("Repository path is required.")
  }
  if (requestedRepo.includes("\0")) {
    throw new PathTraversalError("Repository path contains illegal null byte.")
  }
  if (!Array.isArray(allowedDirs) || allowedDirs.length === 0) {
    throw new PathTraversalError("No allowedDirs configured in bridge config.")
  }

  const candidate = canonicalize(requestedRepo)

  for (const rawAllowed of allowedDirs) {
    if (!rawAllowed || typeof rawAllowed !== "string") continue
    const allowedRoot = canonicalize(rawAllowed)
    if (
      candidate === allowedRoot ||
      candidate.startsWith(
        allowedRoot.endsWith(path.sep) ? allowedRoot : allowedRoot + path.sep
      )
    ) {
      return candidate
    }
  }

  throw new PathTraversalError(
    `Access denied: "${requestedRepo}" is outside allowedDirs.`
  )
}
