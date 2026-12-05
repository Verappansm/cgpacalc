export const GRADE_POINTS: Record<string, number> = {
  S: 10, A: 9, B: 8, C: 7, D: 6, E: 5, F: 0,
}

export const GRADE_ORDER = ['S', 'A', 'B', 'C', 'D', 'E', 'F'] as const
export type Grade = typeof GRADE_ORDER[number]

export const GRADE_CONFIG: Record<Grade, {
  points: number
  label: string
  color: string       // tailwind text
  bg: string          // tailwind bg
  border: string      // tailwind border
  hex: string         // raw hex for SVG/recharts
  fillHex: string     // semi-transparent hex
}> = {
  S: { points: 10, label: 'Outstanding', color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/60', border: 'border-emerald-200 dark:border-emerald-800/60', hex: '#10b981', fillHex: 'rgba(16,185,129,0.22)' },
  A: { points: 9,  label: 'Excellent',   color: 'text-blue-600 dark:text-blue-400',       bg: 'bg-blue-50 dark:bg-blue-950/60',       border: 'border-blue-200 dark:border-blue-800/60',       hex: '#3b82f6', fillHex: 'rgba(59,130,246,0.22)'  },
  B: { points: 8,  label: 'Very Good',   color: 'text-violet-600 dark:text-violet-400',   bg: 'bg-violet-50 dark:bg-violet-950/60',   border: 'border-violet-200 dark:border-violet-800/60',   hex: '#8b5cf6', fillHex: 'rgba(139,92,246,0.22)' },
  C: { points: 7,  label: 'Good',        color: 'text-yellow-700 dark:text-yellow-400',   bg: 'bg-yellow-50 dark:bg-yellow-950/60',   border: 'border-yellow-200 dark:border-yellow-800/60',   hex: '#eab308', fillHex: 'rgba(234,179,8,0.22)'  },
  D: { points: 6,  label: 'Average',     color: 'text-orange-600 dark:text-orange-400',   bg: 'bg-orange-50 dark:bg-orange-950/60',   border: 'border-orange-200 dark:border-orange-800/60',   hex: '#f97316', fillHex: 'rgba(249,115,22,0.22)'  },
  E: { points: 5,  label: 'Pass',        color: 'text-red-600 dark:text-red-400',         bg: 'bg-red-50 dark:bg-red-950/60',         border: 'border-red-200 dark:border-red-800/60',         hex: '#ef4444', fillHex: 'rgba(239,68,68,0.22)' },
  F: { points: 0,  label: 'Fail',        color: 'text-red-800 dark:text-red-300',         bg: 'bg-red-100 dark:bg-red-950/80',        border: 'border-red-300 dark:border-red-900',            hex: '#b91c1c', fillHex: 'rgba(185,28,28,0.18)' },
}

export const NAV_ITEMS = [
  { id: 'gpa',       label: 'GPA',            icon: 'Calculator' },
  { id: 'cgpa',      label: 'CGPA',           icon: 'TrendingUp' },
  { id: 'grade',     label: 'Grade Predictor', icon: 'Target'     },
  { id: 'analytics', label: 'Analytics',       icon: 'BarChart3'  },
] as const

export type TabId = typeof NAV_ITEMS[number]['id']

export function toTabId(raw: string | null): TabId {
  return NAV_ITEMS.some(n => n.id === raw) ? (raw as TabId) : 'gpa'
}


// Chronological sort key for semester labels: academic year, then Fall → Winter → Summer.
export function semSortKey(label: string): number {
  const m = label.match(/(\d{4})-(\d{2})/)
  const year = m ? parseInt(m[1]) : 0
  const term = /summer/i.test(label) ? 2 : /winter/i.test(label) ? 1 : 0
  return year * 3 + term
}

export function shortSemLabel(label: string): string {
  return label.replace(/Fall Semester/i, 'Fall').replace(/Winter Semester/i, 'Winter').replace(/Summer Semester/i, 'Summer')
}
