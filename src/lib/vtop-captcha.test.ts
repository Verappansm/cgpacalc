import { describe, expect, it, vi, beforeEach } from 'vitest'

const IMG = 'data:image/jpeg;base64,AAAA'
const LOGIN_LANDING = `<form id="stdForm" action="/vtop/prelogin/setup"><input name="_csrf" value="tok"/><input name="flag" value="VTOP"/></form>
  <img class="py-0" src="assets/img/google-play-badge.png" height="80" width="180">`
const SETUP_WITH_IMAGE = `<input name="_csrf" value="tok"/><div id="captchaBlock"><img height="325" src="${IMG}"/></div><input name="captchaStr"/>`
const LOGIN_RECAPTCHA = `<input name="_csrf" value="tok"/><div class="g-recaptcha" data-sitekey="x"></div><input name="gResponse"/>
  <img class="py-0" src="assets/img/google-play-badge.png" height="80" width="180">`

const calls: string[] = []
let routes: Record<string, string> = {}

vi.mock('undici', async (orig) => {
  const m = await orig<typeof import('undici')>()
  return {
    ...m,
    fetch: async (url: string, init?: { method?: string }) => {
      const path = url.replace('https://vtopcc.vit.ac.in/vtop', '')
      const key = `${init?.method ?? 'GET'} ${path}`
      calls.push(key)
      return new Response(routes[key] ?? '', { status: 200 })
    },
  }
})

describe('fetchCaptcha', () => {
  beforeEach(() => { calls.length = 0 })

  it('uses the image captcha from the prelogin setup response instead of re-fetching /login', async () => {
    routes = {
      'GET /login': LOGIN_LANDING,
      'POST /prelogin/setup': SETUP_WITH_IMAGE,
    }
    const { fetchCaptcha } = await import('./vtop-scraper')
    const r = await fetchCaptcha()
    expect(r.captchaBase64).toBe(IMG)
    expect(r.isRecaptcha).toBe(false)
    expect(calls.filter(c => c === 'GET /login')).toHaveLength(1)
    expect(JSON.parse(Buffer.from(r.sessionState, 'base64').toString()).csrf).toBe('tok')
  })

  it('reports reCAPTCHA (not a random page image) when no image captcha is available', async () => {
    routes = {
      'GET /login': LOGIN_RECAPTCHA,
      'GET /get/new/captcha': '',
    }
    const { fetchCaptcha } = await import('./vtop-scraper')
    const r = await fetchCaptcha()
    expect(r.captchaBase64).toBeNull()
    expect(r.isRecaptcha).toBe(true)
  })

  it('falls back to /get/new/captcha when the login page has no captcha image', async () => {
    routes = {
      'GET /login': LOGIN_RECAPTCHA,
      'GET /get/new/captcha': `<img src="${IMG}"/>`,
    }
    const { fetchCaptcha } = await import('./vtop-scraper')
    const r = await fetchCaptcha()
    expect(r.captchaBase64).toBe(IMG)
    expect(r.isRecaptcha).toBe(false)
  })
})
