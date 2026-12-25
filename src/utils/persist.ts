const PAUSES_MS = [1_500, 4_000, 12_000]

/** A phone on the move loses the network for a moment: ask a few more times before giving up. */
export async function fetchAgain(path: string, signal: AbortSignal, pauses: readonly number[] = PAUSES_MS): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(path, { signal })
      if (response.status < 500 && response.status !== 429 || attempt >= pauses.length) return response
    } catch (error) {
      if (signal.aborted || attempt >= pauses.length) throw error
    }
    await new Promise((done) => setTimeout(done, pauses[attempt]))
    signal.throwIfAborted()
  }
}
