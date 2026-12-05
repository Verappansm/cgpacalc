import { describe, expect, it } from 'vitest'
import * as cheerio from 'cheerio'
import {
  classifyMarkTitle, courseTypeToVtop, examMonthToSemLabel, parseGradeHistory, parseMarks,
} from './vtop-scraper'

describe('classifyMarkTitle', () => {
  it.each([
    ['CAT-1', 'cat1'], ['CAT 1', 'cat1'], ['CAT-I', 'cat1'], ['Continuous Assessment Test - I', 'cat1'],
    ['CAT-2', 'cat2'], ['CAT 2', 'cat2'], ['CAT-II', 'cat2'], ['Continuous Assessment Test - II', 'cat2'],
    ['Cycle Test 2', 'cat2'],
    ['FAT', 'fat'], ['Final Assessment Test', 'fat'],
    ['Internal', 'internals'],
    ['Digital Assignment 1', 'other'], ['Quiz 2', 'other'], ['Lab Assessment 1', 'other'],
  ])('%s → %s', (title, expected) => {
    expect(classifyMarkTitle(title)).toBe(expected)
  })
})

describe('courseTypeToVtop', () => {
  it.each([
    ['ELA', 'LAB'], ['LO', 'LAB'], ['Lab Only', 'LAB'], ['Embedded Lab', 'LAB'],
    ['EPJ', 'PROJECT'], ['PJT', 'PROJECT'],
    ['TH', 'THEORY'], ['ETH', 'THEORY'], ['SS', 'THEORY'],
  ])('%s → %s', (t, expected) => {
    expect(courseTypeToVtop(t)).toBe(expected)
  })
})

describe('examMonthToSemLabel', () => {
  it.each([
    ['Nov-2023', 'Fall Semester 2023-24'],
    ['Jan-2024', 'Fall Semester 2023-24'],
    ['Apr-2024', 'Winter Semester 2023-24'],
    ['Jul-2024', 'Summer Semester 2023-24'],
    ['Aug-2024', 'Summer Semester 2023-24'],
  ])('%s → %s', (m, expected) => {
    expect(examMonthToSemLabel(m)).toBe(expected)
  })
})

describe('parseMarks', () => {
  it('reads a header-indexed table with a leading Sl.No column', () => {
    const $ = cheerio.load(`<table>
      <tr><td colspan="8">BCSE302L - Database Systems - Embedded Theory</td></tr>
      <tr><td>Sl.No.</td><td>Mark Title</td><td>Max. Mark</td><td>Weightage %</td><td>Status</td><td>Scored Mark</td><td>Weightage Mark</td></tr>
      <tr><td>1</td><td>CAT-I</td><td>50</td><td>15</td><td>Present</td><td>41</td><td>12.3</td></tr>
      <tr><td>2</td><td>CAT-II</td><td>50</td><td>15</td><td>Present</td><td>44.5</td><td>13.35</td></tr>
      <tr><td>3</td><td>Final Assessment Test</td><td>100</td><td>40</td><td>Present</td><td>72</td><td>28.8</td></tr>
    </table>`)
    expect(parseMarks($)).toEqual([
      { courseCode: 'BCSE302L', courseName: 'Database Systems Embedded Theory', cat1: 41, cat2: 44.5, fat: 72 },
    ])
  })

  it('still reads the legacy title-first layout', () => {
    const $ = cheerio.load(`<table>
      <tr><td colspan="4">CSE2001 Data Structures</td></tr>
      <tr><td>CAT 1</td><td>38</td></tr>
      <tr><td>CAT 2</td><td>42</td></tr>
      <tr><td>Average</td><td>30</td></tr>
    </table>`)
    const [m] = parseMarks($)
    expect(m).toMatchObject({ courseCode: 'CSE2001', cat1: 38, cat2: 42 })
    expect(m.labInternal).toBeUndefined()
  })

  it('keeps theory and lab components of the same course code apart', () => {
    const $ = cheerio.load(`<table>
      <tr><td colspan="4">CSE2005 Operating Systems (ETH)</td></tr>
      <tr><td>CAT 1</td><td>40</td></tr>
      <tr><td colspan="4">CSE2005 Operating Systems (ELA)</td></tr>
      <tr><td>Lab Assessment 1</td><td>9</td></tr>
      <tr><td>Lab Assessment 2</td><td>10</td></tr>
    </table>`)
    const marks = parseMarks($)
    expect(marks).toHaveLength(2)
    expect(marks.find(m => !m.courseType)).toMatchObject({ cat1: 40 })
    expect(marks.find(m => m.courseType === 'LAB')).toMatchObject({ labInternal: 19 })
  })
})

describe('parseGradeHistory', () => {
  const header = `<tr class="tableHeader"><td>Sl.No</td><td>Course Code</td><td>Course Title</td><td>Course Type</td><td>Credits</td><td>Grade</td><td>Exam Month</td></tr>`
  const row = (code: string, credits: number, grade: string, month: string, type = 'TH') =>
    `<tr class="tableContent"><td>1</td><td>${code}</td><td>Course ${code}</td><td>${type}</td><td>${credits}</td><td>${grade}</td><td>${month}</td></tr>`

  it('groups courses by semester, keeps fractional credits and computes SGPA', () => {
    const $ = cheerio.load(`<table>${header}
      ${row('MAT1001', 4, 'S', 'Nov-2022')}
      ${row('CSE1001', 1.5, 'A', 'Nov-2022')}
      ${row('PHY1001', 3, 'B', 'Apr-2023')}
    </table>`)
    const hist = parseGradeHistory($)
    const fall = hist.find(h => h.semLabel === 'Fall Semester 2022-23')!
    expect(fall.credits).toBe(5.5)
    expect(fall.gpa).toBeCloseTo((4 * 10 + 1.5 * 9) / 5.5, 2)
    expect(hist.find(h => h.semLabel === 'Winter Semester 2022-23')!.gpa).toBe(8)
  })

  it('uses the official SGPA table and flags re-appear courses instead of adding their credits', () => {
    const $ = cheerio.load(`<table>${header}
      ${row('MAT1001', 4, 'F', 'Nov-2022')}
      ${row('PHY1001', 3, 'A', 'Nov-2022')}
      ${row('MAT1001', 4, 'C', 'Jul-2023')}
    </table>
    <table>
      <tr><td>Sl.No</td><td>Semester</td><td>Credits</td><td>SGPA</td></tr>
      <tr><td>1</td><td>FS2223</td><td>7</td><td>3.86</td></tr>
    </table>`)
    const [fall] = parseGradeHistory($)
    expect(fall.semLabel).toBe('Fall Semester 2022-23')
    expect(fall.gpa).toBe(3.86)
    expect(fall.credits).toBe(7)
    // The re-attempt of MAT1001 is already represented by code, so it is not duplicated
    expect(fall.courses.filter(c => c.code === 'MAT1001')).toHaveLength(1)
  })

  it('attaches a supplementary-only course as reappear', () => {
    const $ = cheerio.load(`<table>${header}
      ${row('PHY1001', 3, 'A', 'Nov-2022')}
      ${row('CHY1001', 3, 'B', 'Jul-2023')}
    </table>
    <table>
      <tr><td>Sl.No</td><td>Semester</td><td>Credits</td><td>SGPA</td></tr>
      <tr><td>1</td><td>FS2223</td><td>3</td><td>9.00</td></tr>
    </table>`)
    const [fall] = parseGradeHistory($)
    expect(fall.credits).toBe(3)
    expect(fall.courses.find(c => c.code === 'CHY1001')).toMatchObject({ reappear: true })
  })
})
