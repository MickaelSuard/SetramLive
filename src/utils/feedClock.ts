let offset: number | undefined

/**
 * Learns how far the feed's clock is from this device's. Call it for each new publication: the largest
 * difference is the one seen right after publishing, the others include our own waiting time.
 */
export function observeFeed(published: number, receivedAt: number) {
  const measured = published * 1000 - receivedAt
  if (offset === undefined || measured > offset || offset - measured > 20_000) offset = measured
  else offset -= 20
}

/** Current time in ms on the clock that stamps the fixes. */
export function feedNow(now = Date.now()) { return now + (offset ?? 0) }
