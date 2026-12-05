/** Reads Server-Sent Events frames from a route response (stream tests). */
export interface Frame {
  id?: string
  event?: string
  data?: unknown
  comment?: string
}

/** Reads SSE frames from a response body. */
export class SseReader {
  private reader: ReadableStreamDefaultReader<Uint8Array>
  private buffer = ""
  private decoder = new TextDecoder()
  // One read at a time: a read abandoned on timeout must not swallow a chunk.
  private pending: Promise<ReadableStreamReadResult<Uint8Array>> | null = null
  done = false

  constructor(response: Response) {
    this.reader = response.body!.getReader()
  }

  private parse(raw: string): Frame {
    const frame: Frame = {}
    for (const line of raw.split("\n")) {
      if (line.startsWith(":")) frame.comment = line.slice(1).trim()
      else if (line.startsWith("id: ")) frame.id = line.slice(4)
      else if (line.startsWith("event: ")) frame.event = line.slice(7)
      else if (line.startsWith("data: ")) frame.data = JSON.parse(line.slice(6))
    }
    return frame
  }

  /** The next frame, or null when the stream ended or `timeoutMs` passed. */
  async next(timeoutMs = 3000): Promise<Frame | null> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const split = this.buffer.indexOf("\n\n")
      if (split >= 0) {
        const raw = this.buffer.slice(0, split)
        this.buffer = this.buffer.slice(split + 2)
        return this.parse(raw)
      }
      if (this.done) return null
      const left = deadline - Date.now()
      if (left <= 0) return null
      this.pending ??= this.reader.read()
      const result = await Promise.race([
        this.pending,
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), left)
        ),
      ])
      if (result === "timeout") return null
      this.pending = null
      if (result.done) {
        this.done = true
        continue
      }
      this.buffer += this.decoder.decode(result.value, { stream: true })
    }
  }

  /** Frames of the named events, skipping heartbeats, clock frames and the retry hint. */
  async nextEvent(timeoutMs = 3000): Promise<Frame | null> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const frame = await this.next(Math.max(1, deadline - Date.now()))
      if (!frame) return null
      if (frame.event && frame.event !== "clock") return frame
    }
  }

  async collect(count: number, timeoutMs = 3000): Promise<Frame[]> {
    const frames: Frame[] = []
    while (frames.length < count) {
      const frame = await this.nextEvent(timeoutMs)
      if (!frame) break
      frames.push(frame)
    }
    return frames
  }
}
