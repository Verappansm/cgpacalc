import * as cheerio from 'cheerio'
import tls from 'node:tls'
import { Agent, fetch as undiciFetch } from 'undici'
import { SECTIGO_DV_R36_PEM } from './vtop-ca'
import type {
  VtopCourse, VtopCourseMarks, VtopData,
  VtopGradeHistory, VtopSemester,
} from './vtop-types'

const BASE = 'https://vtopcc.vit.ac.in/vtop'
const UA   = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

// Certificate verification stays ON. VTOP omits its intermediate cert, so we add it to the
// default trust store instead of disabling verification (which would expose passwords to MITM).
const tlsAgent = new Agent({ connect: { ca: [...tls.rootCertificates, SECTIGO_DV_R36_PEM] } })

// ── Cookie merging ────────────────────────────────────────────────────────────
function mergeCookies(existing: string, newHeader: string | null): string {
  if (!newHeader) return existing
  const jar = new Map<string, string>()
  for (const pair of existing.split(';').map(s => s.trim()).filter(Boolean)) {
    const i = pair.indexOf('=')
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim())
  }
  const parts = newHeader.split(/,(?=\s*[A-Za-z][A-Za-z0-9_-]*\s*=)/)
  for (const part of parts) {
    const nameValue = part.split(';')[0].trim()
    const i = nameValue.indexOf('=')
    if (i > 0) jar.set(nameValue.slice(0, i).trim(), nameValue.slice(i + 1).trim())
  }
  return Array.from(jar).map(([k, v]) => `${k}=${v}`).join('; ')
}

// ── HTTP helpers ──────────────────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type UndiciInit = any

async function vtopGet(path: string, cookies: string) {
  const r = await undiciFetch(`${BASE}${path}`, {
    method: 'GET',
    headers: { 'User-Agent': UA, Cookie: cookies, Accept: 'text/html,*/*' },
    dispatcher: tlsAgent,
    redirect: 'follow',
  } as UndiciInit)
  return { text: await r.text(), cookies: mergeCookies(cookies, r.headers.get('set-cookie')) }
}

async function vtopPost(path: string, cookies: string, data: Record<string, string>) {
  const r = await undiciFetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
      Cookie: cookies,
      Referer: `${BASE}/login`,
      Origin: 'https://vtopcc.vit.ac.in',
      Accept: 'text/html,*/*',
    },
    body: new URLSearchParams(data).toString(),
    dispatcher: tlsAgent,
    redirect: 'follow',
  } as UndiciInit)
  return { text: await r.text(), cookies: mergeCookies(cookies, r.headers.get('set-cookie')) }
}

// ── Parsers ───────────────────────────────────────────────────────────────────

function parseSemesters($: ReturnType<typeof cheerio.load>): VtopSemester[] {
  const sems: VtopSemester[] = []
  $('select').each((_, sel) => {
    const attr = (($(sel).attr('name') ?? '') + ($(sel).attr('id') ?? '')).toLowerCase()
    if (!attr.includes('sem') && !attr.includes('semester')) return
    $(sel).find('option').each((_, opt) => {
      const val = ($(opt).attr('value') ?? '').trim()
      const label = $(opt).text().trim()
      if (val && val !== '' && val !== '0' && !/select/i.test(val)) {
        sems.push({ id: val, label })
      }
    })
  })
  return sems
}

// VTOP course-type codes: TH (theory only), ETH (embedded theory), ELA (embedded lab),
// LO (lab only), EPJ (embedded project), PJT (project), SS (soft skills) …
export function courseTypeToVtop(typeStr: string): VtopCourse['type'] {
  const t = typeStr.toUpperCase().trim()
  if (['ELA', 'EL', 'LAB', 'LO'].includes(t) || /\b(EMBEDDED LAB|LAB ONLY)\b/.test(t)) return 'LAB'
  if (['PBL', 'PJT', 'EPJ', 'PROJECT'].includes(t) || t.includes('PROJECT')) return 'PROJECT'
  return 'THEORY'
}


function parseCourseTable($: ReturnType<typeof cheerio.load>): VtopCourse[] {
  const courses: VtopCourse[] = []
  const root = $('#studentDetailsList').length > 0 ? $('#studentDetailsList') : $('body')

  root.find('table').each((_, table) => {
    const hdrs = $(table).find('th').map((_, th) => $(th).text().trim().toLowerCase()).get()
    if (hdrs.length === 0) return
    if (!hdrs.some(h => h.includes('course') || h.includes('code'))) return

    const idx = {
      code:    hdrs.findIndex(h => h.includes('code')),
      name:    hdrs.findIndex(h => h === 'course' || (h.includes('course') && !h.includes('type') && !h.includes('code') && !h.includes('title'))) >= 0
               ? hdrs.findIndex(h => h === 'course' || (h.includes('course') && !h.includes('type') && !h.includes('code') && !h.includes('title')))
               : hdrs.findIndex(h => h.includes('title')),
      type:    hdrs.findIndex(h => h.includes('type')),
      credits: hdrs.findIndex(h => h.includes('l t p j c') || h.includes('ltpjc') || h === 'credit' || h === 'credits'),
      faculty: hdrs.findIndex(h => h.includes('faculty') || h.includes('staff') || h.includes('lecturer')),
    }
    if (idx.code < 0 && idx.name < 0) return

    $(table).find('tr').slice(1).each((_, row) => {
      const cells = $(row).find('td').map((_, td) => $(td).text().trim()).get()
      if (cells.length < 3) return

      const code    = idx.code >= 0 ? cells[idx.code] : ''
      const name    = idx.name >= 0 ? cells[idx.name] : (idx.code >= 0 ? cells[idx.code] : '')
      const typeStr = (idx.type >= 0 ? cells[idx.type] : '').toUpperCase().trim()

      let creds = 0
      if (idx.credits >= 0) {
        const credCell = cells[idx.credits] ?? ''
        const nums = credCell.split(/\s+/).map(Number).filter(n => !isNaN(n) && n >= 0)
        creds = nums[nums.length - 1] ?? 0
        if (creds === 0) creds = nums.find(n => n > 0) ?? 0
      }

      const faculty = idx.faculty >= 0 ? cells[idx.faculty] : ''
      if ((!code && !name) || creds <= 0) return

      courses.push({
        code: code || name,
        name: name || code,
        type: courseTypeToVtop(typeStr),
        credits: creds,
        faculty,
      })
    })

    if (courses.length > 0) return false
  })
  return courses
}

function parseCGPAFromPage($: ReturnType<typeof cheerio.load>): { cgpa: number; totalCredits: number; totalProgramCredits: number } {
  let cgpa = 0, totalCredits = 0, totalProgramCredits = 0

  // Strategy 1: row-based label|value format (VTOP grade history summary table)
  // e.g. <tr><td>Total Credits</td><td>151.0</td>...</tr>
  $('tr').each((_, row) => {
    const cells = $(row).find('td')
    if (cells.length < 2) return
    const label = cells.first().text().trim().toLowerCase()
    if (label === 'total credits') {
      const v = parseFloat(cells.eq(1).text().trim())
      if (!isNaN(v) && v > 0) totalProgramCredits = v
    } else if (label.includes('earned') && label.includes('credit')) {
      const v = parseFloat(cells.eq(1).text().trim())
      if (!isNaN(v) && v > 0) totalCredits = v
    } else if (label === 'cgpa') {
      const v = parseFloat(cells.eq(1).text().trim())
      if (!isNaN(v) && v > 0) cgpa = v
    }
  })

  // Strategy 2: column-header format (fallback)
  // e.g. <tr><td>Credits Earned</td><td>CGPA</td></tr> / <tr><td>148</td><td>8.65</td></tr>
  if (cgpa === 0 && totalCredits === 0) {
    $('table').each((_, table) => {
      const firstRowTds = $(table).find('tr').first().find('td')
      if (firstRowTds.length < 2) return
      if (!firstRowTds.first().text().toLowerCase().includes('credit')) return

      let earnedIdx = -1, cgpaIdx = -1, totalIdx = -1
      firstRowTds.each((j, td) => {
        const txt = $(td).text().trim().toLowerCase()
        if (txt.includes('earned')) earnedIdx = j
        else if (txt.includes('cgpa')) cgpaIdx = j
        else if (txt === 'total credits' || txt === 'total') totalIdx = j
      })
      if (earnedIdx < 0 && cgpaIdx < 0) return

      const n = firstRowTds.length
      const allTds = $(table).find('td').toArray()
      if (allTds.length < n * 2) return
      if (earnedIdx >= 0) {
        const v = parseFloat($(allTds[earnedIdx + n]).text().trim())
        if (!isNaN(v) && v > 0) totalCredits = v
      }
      if (cgpaIdx >= 0) {
        const v = parseFloat($(allTds[cgpaIdx + n]).text().trim())
        if (!isNaN(v) && v > 0) cgpa = v
      }
      if (totalIdx >= 0 && totalIdx !== earnedIdx) {
        const v = parseFloat($(allTds[totalIdx + n]).text().trim())
        if (!isNaN(v) && v > totalCredits) totalProgramCredits = v
      }
      return false
    })
  }

  return { cgpa, totalCredits, totalProgramCredits }
}

export function examMonthToSemLabel(examMonth: string): string {
  const parts = examMonth.split('-')
  const month = (parts[0] ?? '').toLowerCase().slice(0, 3)
  const year  = parseInt(parts[1] ?? '0')
  if (!year) return examMonth
  const yy   = String(year).slice(2)
  const prev  = year - 1
  if (['jan', 'feb', 'mar'].includes(month)) return `Fall Semester ${prev}-${yy}`
  if (['apr', 'may', 'jun'].includes(month)) return `Winter Semester ${prev}-${yy}`
  // July/August exams are summer-term courses and re-FATs from the academic year that just ended,
  // not the upcoming Fall semester.
  if (['jul', 'aug'].includes(month)) return `Summer Semester ${prev}-${yy}`
  if (['sep', 'oct', 'nov', 'dec'].includes(month)) return `Fall Semester ${year}-${String(year + 1).slice(2)}`
  return `Semester ${examMonth}`
}

// Normalise a raw VTOP semester code/label to a canonical "Fall|Winter Semester YYYY-YY" form.
function normSemCode(raw: string): string | null {
  const u = raw.toUpperCase().trim()
  const m1 = u.match(/\bFS(\d{2})(\d{2})\b/)
  if (m1) return `Fall Semester 20${m1[1]}-${m1[2]}`
  const m2 = u.match(/\bWS(\d{2})(\d{2})\b/)
  if (m2) return `Winter Semester 20${m2[1]}-${m2[2]}`
  if (/WINTER/i.test(u)) {
    const ym = u.match(/(\d{4})[- ](\d{2})/)
    if (ym) return `Winter Semester ${ym[1]}-${ym[2]}`
  }
  if (/FALL|ODD/i.test(u)) {
    const ym = u.match(/(\d{4})[- ](\d{2})/)
    if (ym) return `Fall Semester ${ym[1]}-${ym[2]}`
  }
  if (/SUMMER/i.test(u)) {
    const ym = u.match(/(\d{4})[- ](\d{2})/)
    if (ym) return `Summer Semester ${ym[1]}-${ym[2]}`
  }
  return null
}

// Parse the semester-wise performance summary table that appears at the bottom of the
// VTOP grade history page. Returns official { semLabel, sgpa } pairs.
function parseSemesterSummaryTable($: ReturnType<typeof cheerio.load>): { semLabel: string; sgpa: number }[] {
  const entries: { semLabel: string; sgpa: number }[] = []
  $('table').each((_, table) => {
    const rows = $(table).find('tr').toArray()
    if (rows.length < 2) return
    const hdrs = $(rows[0]).find('td, th').map((_, el) => $(el).text().trim().toLowerCase()).get()
    if (!hdrs.some(h => h.includes('sgpa'))) return

    const sgpaIdx   = hdrs.findIndex(h => h.includes('sgpa'))
    const semIdx    = hdrs.findIndex(h => h.includes('register') || (h.includes('sem') && !h.includes('credit')))
    const effSemIdx = semIdx >= 0 ? semIdx : (hdrs[0] === 'sl.no' || hdrs[0] === 'sl' ? 1 : 0)

    for (let i = 1; i < rows.length; i++) {
      const cells = $(rows[i]).find('td').map((_, td) => $(td).text().trim()).get()
      if (cells.length <= sgpaIdx) continue
      const rawSem = (cells[effSemIdx] ?? '').trim()
      const sgpa   = parseFloat(cells[sgpaIdx] ?? '')
      if (!rawSem || isNaN(sgpa) || sgpa <= 0 || sgpa > 10) continue
      const label = normSemCode(rawSem)
      if (label) entries.push({ semLabel: label, sgpa })
    }
    if (entries.length > 0) return false
  })
  return entries
}

// Find the semester in `sems` whose year is closest to the year embedded in `label`.
function findNearestSem(label: string, sems: VtopGradeHistory[]): VtopGradeHistory | undefined {
  const ym = label.match(/(\d{4})-(\d{2})/)
  if (!ym) return undefined
  const yr = parseInt(ym[1])
  let best: VtopGradeHistory | undefined
  let minDist = Infinity
  for (const s of sems) {
    const m = s.semLabel.match(/(\d{4})-(\d{2})/)
    if (!m) continue
    const d = Math.abs(parseInt(m[1]) - yr)
    if (d < minDist) { minDist = d; best = s }
  }
  return best
}

export function parseGradeHistory($: ReturnType<typeof cheerio.load>): VtopGradeHistory[] {
  let codeIdx = 1, nameIdx = 2, creditsIdx = 4, gradeIdx = 5, examMonthIdx = 6, typeIdx = -1

  $('table tr.tableHeader').each((_, row) => {
    const tds = $(row).find('td')
    if (tds.length < 4) return
    const txts = tds.map((_, td) => $(td).text().trim().toLowerCase()).get()
    if (!txts.some(t => t.includes('course code'))) return
    tds.each((i, td) => {
      const t = $(td).text().trim().toLowerCase()
      if (t.includes('course code'))                              codeIdx      = i
      else if (t.includes('course title') || t === 'title')      nameIdx      = i
      else if (t === 'credits' || t.includes('credit'))           creditsIdx   = i
      else if (t === 'grade')                                     gradeIdx     = i
      else if (t.includes('exam month'))                          examMonthIdx = i
      else if (t.includes('course type') || t === 'type' || t.includes('crs') && t.includes('type')) typeIdx = i
    })
    return false
  })

  const GP: Record<string, number> = { S: 10, A: 9, B: 8, C: 7, D: 6, E: 5, F: 0, N: 0 }
  const semGroups = new Map<string, VtopGradeHistory>()

  $('table tr.tableContent').each((_, row) => {
    const cells = $(row).find('td').map((_, td) => $(td).text().trim()).get()
    if (cells.length <= gradeIdx) return

    const code       = (cells[codeIdx]      ?? '').trim()
    const name       = (cells[nameIdx]      ?? '').trim()
    const credStr    = (cells[creditsIdx]   ?? '').trim()
    const grade      = (cells[gradeIdx]     ?? '').trim()
    const examMonth  = (cells[examMonthIdx] ?? '').trim()
    const courseType = (typeIdx >= 0 ? cells[typeIdx] : '').trim().toUpperCase()

    if (!code || !/^[A-Z]{2,5}\d{3,5}[A-Z]?$/.test(code)) return

    const credits = parseFloat(credStr)
    if (isNaN(credits) || credits <= 0) return
    if (!grade || grade === '-') return
    const gradeChar = grade.charAt(0)
    if (!/^[SABCDEFN]/.test(gradeChar)) return

    const semLabel = examMonth ? examMonthToSemLabel(examMonth) : 'Unknown Semester'
    const semId    = semLabel.replace(/[^a-z0-9]/gi, '_').toLowerCase().slice(0, 40)

    if (!semGroups.has(semId)) semGroups.set(semId, { semId, semLabel, gpa: 0, credits: 0, courses: [] })
    const group = semGroups.get(semId)!
    group.courses.push({ code, name, credits, grade: gradeChar, courseType: courseType || undefined })
    group.credits += credits
  })

  const result = Array.from(semGroups.values())
  for (const sem of result) {
    const tw = sem.courses.reduce((s, c) => s + c.credits * (GP[c.grade] ?? 0), 0)
    if (sem.credits > 0) sem.gpa = Math.round((tw / sem.credits) * 100) / 100
  }

  // If VTOP publishes an official semester-wise SGPA table, use it as the source of truth.
  // This corrects wrong SGPAs and removes phantom semesters created by re-appear exams.
  const summary = parseSemesterSummaryTable($)
  if (summary.length > 0) {
    const officialSet = new Set(summary.map(e => e.semLabel.toLowerCase()))
    const sgpaMap     = new Map(summary.map(e => [e.semLabel.toLowerCase(), e.sgpa]))

    const official = result.filter(g =>  officialSet.has(g.semLabel.toLowerCase()))
    const extra    = result.filter(g => !officialSet.has(g.semLabel.toLowerCase()))

    // Attach courses from extra (re-appear / supplementary) groups to the nearest official semester
    // so analytics still sees the attempt, but flag them: they were not registered in that semester,
    // so they must not be pre-filled into its GPA list or counted in its credit total.
    for (const ex of extra) {
      const target = findNearestSem(ex.semLabel, official) ?? official[official.length - 1]
      if (!target) continue
      for (const c of ex.courses) {
        if (!target.courses.find(tc => tc.code === c.code)) {
          target.courses.push({ ...c, reappear: true })
        }
      }
    }

    // Replace calculated SGPA with official value
    for (const g of official) {
      const off = sgpaMap.get(g.semLabel.toLowerCase())
      if (off !== undefined) g.gpa = off
    }

    return official.reverse()
  }

  return result.reverse()
}

// Classify a VTOP mark-title cell. Handles "CAT-1", "CAT 2", "CAT-II", "Continuous Assessment Test - I",
// "Cycle Test 2", "FAT", "Final Assessment Test", "Internal" …
export function classifyMarkTitle(title: string): 'cat1' | 'cat2' | 'internals' | 'fat' | 'other' {
  const t = title.toUpperCase().replace(/\s+/g, ' ').trim()
  const cat = t.match(/\b(?:CAT|CYCLE TEST|CONTINUOUS ASSESSMENT TEST)\s*[-–:]?\s*(II|I|2|1)\b/)
  if (cat) return cat[1] === '1' || cat[1] === 'I' ? 'cat1' : 'cat2'
  if (/\bFAT\b|FINAL ASSESSMENT/.test(t)) return 'fat'
  if (t.includes('INTERNAL') || /^IA\b/.test(t) || t === 'INT') return 'internals'
  return 'other'
}

const isNumeric = (s: string) => s !== '' && !isNaN(Number(s))

export function parseMarks($: ReturnType<typeof cheerio.load>): VtopCourseMarks[] {
  // Keyed by code + component, so an embedded course's theory and lab parts (same course code)
  // don't overwrite each other.
  const byKey = new Map<string, VtopCourseMarks>()
  let curKey = ''
  // Column positions, learned from a header row like
  // "Sl.No. | Mark Title | Max. Mark | Weightage % | Status | Scored Mark | …" when present.
  let titleIdx = -1
  let scoreIdx = -1

  $('table tr').each((_, row) => {
    const cells = $(row).find('td, th').map((_, td) => $(td).text().replace(/\s+/g, ' ').trim()).get()
    const lower = cells.map(c => c.toLowerCase())

    if (lower.some(c => c.includes('mark title')) && lower.some(c => c.includes('scored'))) {
      titleIdx = lower.findIndex(c => c.includes('mark title'))
      scoreIdx = lower.findIndex(c => c.includes('scored'))
      return
    }

    if ($(row).find('td[colspan]').length > 0 || cells.length === 1) {
      const txt = (cells[0] || $(row).text()).trim()
      const m = txt.match(/([A-Z]{2,5}\d{3,5}[A-Z]?)/i)
      if (m) {
        const code = m[1].toUpperCase()
        const courseType: VtopCourseMarks['courseType'] =
          /\b(ELA|LO)\b|EMBEDDED LAB|LAB ONLY/i.test(txt) ? 'LAB' : undefined
        curKey = `${code}|${courseType ?? ''}`
        if (!byKey.has(curKey)) byKey.set(curKey, {
          courseCode: code,
          courseName: txt.replace(m[1], '').replace(/[-–:]/g, ' ').replace(/\s+/g, ' ').trim(),
          ...(courseType ? { courseType } : {}),
        })
      }
      return
    }

    if (!curKey || cells.length < 2) return

    // Title: header-indexed column, else the first non-numeric cell (skips a leading Sl.No).
    const title = titleIdx >= 0 && cells[titleIdx] !== undefined
      ? cells[titleIdx]
      : (cells.find(c => !isNumeric(c)) ?? '')
    const testName = title.toUpperCase()
    if (!testName) return
    // Skip average/total rows — they pollute lab internal accumulation
    if (testName.includes('AVERAGE') || testName === 'TOTAL' || testName === 'GRAND TOTAL' || testName === 'GRADE') return

    let score: number | undefined
    if (scoreIdx >= 0 && isNumeric(cells[scoreIdx] ?? '')) {
      score = Number(cells[scoreIdx])
    } else {
      const after = cells.slice(cells.indexOf(title) + 1).filter(isNumeric).map(Number).filter(n => n >= 0)
      score = after[0]
    }
    if (score === undefined) return

    const entry = byKey.get(curKey)!
    switch (classifyMarkTitle(title)) {
      case 'cat1': entry.cat1 = score; break
      case 'cat2': entry.cat2 = score; break
      case 'internals': entry.internals = score; break
      case 'fat': entry.fat = score; break
      default:
        // All other rows: accumulate as lab internal components
        entry.labInternal = (entry.labInternal ?? 0) + score
    }
  })

  return Array.from(byKey.values())
}

function parseProfile($: ReturnType<typeof cheerio.load>): { name: string; cgpa: number; credits: number } {
  const text = $.text()
  let name = ''
  $('td, span, p').each((_, el) => {
    const label = $(el).text().trim()
    if (/Student\s+Name/i.test(label) || /Name\s*:/i.test(label)) {
      const next = $(el).next().text().trim() || $(el).closest('tr').find('td').eq(1).text().trim()
      if (next && next.length > 1 && next.length < 80) { name = next; return false as unknown as void }
    }
  })
  const cgpaMatch = text.match(/CGPA[\s:]*(\d+\.\d+)/i) || text.match(/Cumulative[^0-9]*(\d+\.\d+)/i)
  const cgpa = cgpaMatch ? parseFloat(cgpaMatch[1]) : 0
  const credMatch = text.match(/(?:Total|Earned|Completed)\s+Credits[^\d]*(\d+)/i)
  const credits = credMatch ? parseInt(credMatch[1], 10) : 0
  return { name, cgpa, credits }
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function fetchCaptcha(): Promise<{
  sessionState: string
  captchaBase64: string | null
  isRecaptcha: boolean
}> {
  let { text: loginHtml, cookies } = await vtopGet('/login', '')
  let $ = cheerio.load(loginHtml)

  const stdFormData: Record<string, string> = {}
  $('#stdForm').find('input, select, textarea').each((_, el) => {
    const name = $(el).attr('name')
    const val  = ($(el).val() ?? '') as string
    if (name) stdFormData[name] = val
  })

  if (Object.keys(stdFormData).length > 0) {
    try {
      const setup = await vtopPost('/prelogin/setup', cookies, stdFormData)
      cookies = setup.cookies
      const $setup = cheerio.load(setup.text)
      // The setup response is itself the login form, usually carrying an image captcha.
      // Re-fetching /login afterwards often swaps it for a Google reCAPTCHA we can't solve server-side.
      if ($setup('input[name="captchaStr"]').length > 0 || $setup('#captchaBlock img').length > 0) {
        loginHtml = setup.text
      } else {
        const refreshed = await vtopGet('/login', cookies)
        cookies = refreshed.cookies
        loginHtml = refreshed.text
      }
      $ = cheerio.load(loginHtml)
    } catch { /* continue if setup fails */ }
  }

  const csrf = (($('input[name="_csrf"]').val() ?? '') as string)

  let captchaImgSrc = (
    ($('#captchaBlock img').first().attr('src') ?? '') ||
    ($('img[src^="data:image"]').first().attr('src') ?? '')
  ).trim()

  // Last resort: ask VTOP for a fresh image captcha fragment.
  if (!captchaImgSrc) {
    try {
      const fresh = await vtopGet('/get/new/captcha', cookies)
      cookies = fresh.cookies
      captchaImgSrc = (cheerio.load(fresh.text)('img[src^="data:image"]').first().attr('src') ?? '').trim()
    } catch { /* fall through to reCAPTCHA detection */ }
  }

  const hasRecaptchaWidget = $('[class*="g-recaptcha"]').length > 0 || $('[data-sitekey]').length > 0
  const isRecaptcha = !captchaImgSrc && hasRecaptchaWidget

  let captchaBase64: string | null = null
  if (captchaImgSrc) {
    if (captchaImgSrc.startsWith('data:')) {
      captchaBase64 = captchaImgSrc
    } else {
      try {
        const abs = captchaImgSrc.startsWith('http')
          ? captchaImgSrc
          : `https://vtopcc.vit.ac.in${captchaImgSrc.startsWith('/') ? captchaImgSrc : '/' + captchaImgSrc}`
        const r   = await undiciFetch(abs, { headers: { Cookie: cookies, 'User-Agent': UA }, dispatcher: tlsAgent } as UndiciInit)
        const buf = await r.arrayBuffer()
        const ct  = r.headers.get('content-type') ?? 'image/jpeg'
        captchaBase64 = `data:${ct};base64,${Buffer.from(buf).toString('base64')}`
      } catch { /* captcha image not fetchable */ }
    }
  }

  // Encode pre-login session state as opaque base64 blob — sent to client,
  // returned on the login request so no server-side session store is needed.
  const sessionState = Buffer.from(JSON.stringify({ cookies, csrf })).toString('base64')
  return { sessionState, captchaBase64, isRecaptcha }
}

export async function loginAndFetch(params: {
  sessionState: string
  username: string
  password: string
  captchaAnswer: string
}): Promise<VtopData> {
  let cookies: string
  let csrf: string
  try {
    const decoded = JSON.parse(Buffer.from(params.sessionState, 'base64').toString()) as { cookies?: string; csrf?: string }
    cookies = decoded.cookies ?? ''
    csrf    = decoded.csrf ?? ''
  } catch {
    throw new Error('Session expired — refresh the captcha and try again.')
  }
  if (!cookies || !csrf) throw new Error('Session expired — refresh the captcha and try again.')

  // VTOP sets JSESSIONID on the 302 redirect, not on the final 200. Use manual redirect.
  const loginRes = await undiciFetch(`${BASE}/login`, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookies,
      Referer: `${BASE}/login`,
      Origin: 'https://vtopcc.vit.ac.in',
      Accept: 'text/html,*/*',
    },
    body: new URLSearchParams({
      _csrf: csrf,
      username: params.username,
      password: params.password,
      captchaStr: params.captchaAnswer,
      gResponse:  params.captchaAnswer,
    }).toString(),
    dispatcher: tlsAgent,
    redirect: 'manual',
  } as UndiciInit)

  cookies = mergeCookies(cookies, loginRes.headers.get('set-cookie'))

  let loginText: string
  if (loginRes.status >= 300 && loginRes.status < 400) {
    const location = loginRes.headers.get('location') ?? ''
    const fullUrl  = location.startsWith('http') ? location : `https://vtopcc.vit.ac.in${location}`
    const followed = await vtopGet(fullUrl.replace('https://vtopcc.vit.ac.in/vtop', ''), cookies)
    cookies   = followed.cookies
    loginText = followed.text
  } else {
    loginText = await loginRes.text()
  }

  const $l = cheerio.load(loginText)
  const errMsg = $l('.error-message, .alert-danger, #errorMsg, .errormesg, [class*="error"]').first().text().trim()
  const stillOnLogin = $l('input[name="captchaStr"]').length > 0 && $l('input[name="authorizedIDX"]').length === 0
  if (stillOnLogin || /invalid|wrong|incorrect|captcha|locked|maximum/i.test(errMsg)) {
    throw new Error(errMsg || 'Login failed — check your credentials or captcha.')
  }

  const authorizedID = (
    ($l('input[name="authorizedIDX"]').val() as string) ||
    ($l('input[name="authorizedID"]').val() as string) ||
    params.username
  )
  const newCsrf = (($l('input[name="_csrf"]').val() as string) || csrf)

  const postBase = {
    _csrf: newCsrf,
    authorizedID,
    verifyMenu: 'true',
    nocache: Date.now().toString(),
  }

  // ── Student profile ────────────────────────────────────────────────────────
  let name = '', cgpa = 0, totalCredits = 0
  try {
    const r = await vtopPost('/studentsRecord/StudentProfileAllView', cookies, postBase)
    cookies = r.cookies
    const prof = parseProfile(cheerio.load(r.text))
    name = prof.name; cgpa = prof.cgpa; totalCredits = prof.credits
  } catch { /* partial ok */ }

  // ── Grade history + CGPA ──────────────────────────────────────────────────
  let gradeHistory: VtopGradeHistory[] = []
  let totalProgramCredits = 0
  try {
    const r = await vtopPost('/examinations/examGradeView/StudentGradeHistory', cookies, { ...postBase, nocache: Date.now().toString() })
    cookies = r.cookies
    const $gh = cheerio.load(r.text)
    gradeHistory = parseGradeHistory($gh)

    const ghCGPA = parseCGPAFromPage($gh)
    if (cgpa === 0 && ghCGPA.cgpa > 0) cgpa = ghCGPA.cgpa
    if (ghCGPA.totalCredits > 0) totalCredits = ghCGPA.totalCredits
    if (ghCGPA.totalProgramCredits > 0) totalProgramCredits = ghCGPA.totalProgramCredits

    if (cgpa === 0 && gradeHistory.length > 0) {
      const GP: Record<string, number> = { S: 10, A: 9, B: 8, C: 7, D: 6, E: 5, F: 0, N: 0 }
      const totalW = gradeHistory.reduce((s, h) => s + h.courses.reduce((cs, c) => cs + c.credits * (GP[c.grade] ?? 0), 0), 0)
      const totalC = gradeHistory.reduce((s, h) => s + h.credits, 0)
      if (totalC > 0) { cgpa = Math.round((totalW / totalC) * 100) / 100; totalCredits = totalC }
    }
  } catch { /* partial ok */ }

  // ── Current timetable ─────────────────────────────────────────────────────
  let semesters: VtopSemester[] = []
  const coursesBySem: Record<string, VtopCourse[]> = {}

  try {
    const r = await vtopPost('/academics/common/StudentTimeTableChn', cookies, { ...postBase, nocache: Date.now().toString() })
    cookies = r.cookies
    const $tt = cheerio.load(r.text)
    semesters = parseSemesters($tt)

    if (semesters.length > 0) {
      const latest = semesters[0]
      const r2 = await vtopPost('/processViewTimeTable', cookies, { ...postBase, semesterSubId: latest.id, nocache: Date.now().toString() })
      cookies = r2.cookies
      const parsed = parseCourseTable(cheerio.load(r2.text))
      coursesBySem[latest.id] = parsed
    } else {
      const courses = parseCourseTable($tt)
      if (courses.length > 0) {
        const sid = 'current'
        semesters.push({ id: sid, label: 'Current Semester' })
        coursesBySem[sid] = courses
      }
    }
  } catch { /* partial ok */ }

  // Fill past semesters from grade history
  const normLabel = (s: string) => s
    .toLowerCase()
    .replace(/^[a-z]{1,4}\d{3,10}\s*[-–]\s*/, '') // strip "CH2022235 - " type prefixes
    .replace(/\b(i{1,3}v?|iv)\s+year\b/gi, '')     // strip "I Year", "II Year", "III Year", "IV Year"
    .replace(/\b\d+\s*(?:st|nd|rd|th)\s+year\b/gi, '') // strip "1st Year", "2nd Year", etc.
    .replace(/\s+/g, ' ')
    .trim()
  for (const h of gradeHistory) {
    const match = semesters.find(s => normLabel(s.label) === normLabel(h.semLabel))
    const key   = match ? match.id : h.semId
    const label = match ? match.label : h.semLabel

    if (!semesters.find(s => s.id === key)) semesters.push({ id: key, label })
    if (!coursesBySem[key]) {
      coursesBySem[key] = h.courses.filter(c => !c.reappear).map(c => ({
        code: c.code,
        name: c.name,
        type: courseTypeToVtop(c.courseType ?? ''),
        credits: c.credits,
      }))
    }
    h.semId = key
  }

  // Deduplicate semesters by normalized label (keeps first occurrence — timetable sems take priority)
  const seenLabels = new Set<string>()
  semesters = semesters.filter(s => {
    const nl = normLabel(s.label)
    if (seenLabels.has(nl)) return false
    seenLabels.add(nl)
    return true
  })

  // ── Current marks — try semesters in order until one returns marks ────────
  let currentSemMarks: VtopCourseMarks[] = []
  let currentSemMarksId: string | undefined
  try {
    for (const sem of semesters.slice(0, 3)) {
      const r = await vtopPost('/examinations/doStudentMarkView', cookies, {
        ...postBase,
        semesterSubId: sem.id,
        nocache: Date.now().toString(),
      })
      const marks = parseMarks(cheerio.load(r.text))
      if (marks.length > 0) {
        currentSemMarks = marks
        currentSemMarksId = sem.id
        break
      }
    }
  } catch { /* partial ok */ }

  return {
    name: name || params.username,
    regNumber: authorizedID,
    cgpa,
    totalCredits,
    totalProgramCredits: totalProgramCredits > 0 ? totalProgramCredits : undefined,
    semesters,
    coursesBySem,
    gradeHistory,
    currentSemMarks,
    currentSemMarksId,
  }
}
