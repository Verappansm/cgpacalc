import { loginAndFetch } from '@/lib/vtop-scraper'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

const REQUIRED = 'Username and password are required.'

const Body = z.object({
  sessionState: z.string().max(8192).default(''),
  username: z.string({ error: REQUIRED }).trim().min(1, REQUIRED).max(32, 'Registration number is too long.'),
  password: z.string({ error: REQUIRED }).min(1, REQUIRED).max(128, 'Password is too long.'),
  captchaAnswer: z.string().trim().max(16).default(''),
})

export async function POST(req: NextRequest) {
  // Login attempts are the expensive / abusable call: keep this limit tight.
  const wait = rateLimit(`connect:${clientIp(req)}`, 8, 10 * 60_000)
  if (wait !== null) {
    return NextResponse.json(
      { error: `Too many login attempts. Try again in ${Math.ceil(wait / 60)} min.` },
      { status: 429, headers: { 'Retry-After': String(wait) } },
    )
  }

  const raw = await req.json().catch(() => ({}))
  const parsed = Body.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    )
  }

  try {
    const data = await loginAndFetch(parsed.data)
    return NextResponse.json({ data })
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Connection failed.' },
      { status: 401 },
    )
  }
}
