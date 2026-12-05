import type { NextRequest } from 'next/server'

// Best-effort, in-memory fixed-window rate limiter.
// On serverless (Vercel) each warm instance keeps its own counters, so this slows abuse down
// rather than giving a hard global guarantee. For a strict limit, back it with a shared store
// (e.g. Upstash Redis / Vercel KV).

type Bucket = { count: number; resetAt: number }
const buckets = new Map<string, Bucket>()
const MAX_KEYS = 5000

export function clientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim()
  return req.headers.get('x-real-ip') ?? 'unknown'
}

/** Returns null when allowed, or the number of seconds to wait when the limit is exceeded. */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): number | null {
  if (buckets.size > MAX_KEYS) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
  }
  const b = buckets.get(key)
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return null
  }
  if (b.count >= limit) return Math.ceil((b.resetAt - now) / 1000)
  b.count++
  return null
}

export function resetRateLimits() {
  buckets.clear()
}
