import { fetchCaptcha } from '@/lib/vtop-scraper'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { NextRequest, NextResponse } from 'next/server'

export async function GET(req: NextRequest) {
  const wait = rateLimit(`captcha:${clientIp(req)}`, 20, 10 * 60_000)
  if (wait !== null) {
    return NextResponse.json(
      { error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` },
      { status: 429, headers: { 'Retry-After': String(wait) } },
    )
  }

  try {
    const result = await fetchCaptcha()
    return NextResponse.json(result)
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || 'Failed to reach VTOP.' },
      { status: 502 },
    )
  }
}
