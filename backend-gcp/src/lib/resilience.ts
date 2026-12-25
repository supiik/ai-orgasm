// Resilience helpers (DEV-SOP-INT-003): explicit HTTP timeouts + circuit breaker for external APIs.
import { ConsecutiveBreaker, circuitBreaker, handleAll } from 'cockatiel'
import { UpstreamError } from './errors.ts'

export function createExternalPolicy(name: string, timeoutMs = 8000, threshold = 5, halfOpenAfterMs = 30_000) {
  const breaker = circuitBreaker(handleAll, {
    halfOpenAfter: halfOpenAfterMs,
    breaker: new ConsecutiveBreaker(threshold),
  })

  return async function fetchResilient(url: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await breaker.execute(async () => {
        const res = await fetch(url, {
          ...init,
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (res.status >= 500) {
          throw new UpstreamError(`${name} returned HTTP ${res.status}`)
        }
        return res
      })
    } catch (e) {
      if (e instanceof UpstreamError) throw e
      throw new UpstreamError(`${name} request failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
