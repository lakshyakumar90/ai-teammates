export interface SseFrame {
  event?: string
  id?: string
  data: string
}

/**
 * Pure AsyncGenerator SSE parser that consumes a raw ReadableStream<Uint8Array>,
 * decodes UTF-8 incrementally across arbitrary chunk boundaries, splits frames on
 * blank lines (\n\n or \r\n\r\n), and yields parsed `data:` payloads.
 */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array>
): AsyncGenerator<SseFrame, void, unknown> {
  const reader = stream.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: false })
  let buffer = ""

  const parseBlock = (block: string): SseFrame | null => {
    const lines = block.split(/\r?\n/)
    let event: string | undefined
    let id: string | undefined
    const dataLines: string[] = []

    for (const line of lines) {
      if (!line || line.startsWith(":")) continue
      const colonIdx = line.indexOf(":")
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx)
      let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1)
      if (value.startsWith(" ")) value = value.slice(1)

      if (field === "data") {
        dataLines.push(value)
      } else if (field === "event") {
        event = value
      } else if (field === "id") {
        id = value
      }
    }

    if (dataLines.length === 0) return null
    return {
      ...(event ? { event } : {}),
      ...(id ? { id } : {}),
      data: dataLines.join("\n"),
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        buffer += decoder.decode(value, { stream: true })
        // Normalize CRLF to LF for reliable frame boundary splitting.
        buffer = buffer.replace(/\r\n/g, "\n")

        let boundary = buffer.indexOf("\n\n")
        while (boundary !== -1) {
          const rawBlock = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const frame = parseBlock(rawBlock)
          if (frame) yield frame
          boundary = buffer.indexOf("\n\n")
        }
      }
    }

    // Flush any remaining multi-byte characters and trailing frame without final blank line.
    buffer += decoder.decode()
    buffer = buffer.replace(/\r\n/g, "\n")
    const trailing = buffer.trim()
    if (trailing) {
      const frame = parseBlock(trailing)
      if (frame) yield frame
    }
  } finally {
    reader.releaseLock()
  }
}
