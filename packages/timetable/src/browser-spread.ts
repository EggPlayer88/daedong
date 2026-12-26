import type { balancedContext } from './balanced'
import type { TimetableSlot } from './types'

// 최대 7일 중 실제 수업이 가능한 날의 부분집합만 확인한다. 일→월은 같은 주의 이웃이 아니다.
const bits = (n: number): number => n === 0 ? 0 : 1 + bits(n & (n - 1))
const pairs = (mask: number) => bits(mask & (mask >> 1))
export const dayMask = (slots: TimetableSlot[]) => slots.reduce((mask, s) => mask | (1 << (s.day - 1)), 0)

/** 블록 한 건은 한 번의 만남이다. 가능한 요일 수보다 많이 배정한 주의 중복도 별도 집계한다. */
export function coursePattern(slots: TimetableSlot[], possible: number) {
  const counts = Array<number>(7).fill(0)
  for (const s of slots) counts[s.day - 1]++
  const days = dayMask(slots), distinct = bits(days)
  const adjacent = pairs(days)
  let minimum = adjacent
  for (let subset = possible; minimum && subset; subset = (subset - 1) & possible) {
    if (bits(subset) === distinct) minimum = Math.min(minimum, pairs(subset))
  }
  // 같은 이웃 1쌍이라도 주 2회처럼 띄울 수 있는 요일이 많을수록 먼저 검토한다.
  // 다른 교사나 교실의 점유는 반영 전 별도 검증한다. 이 값은 탐색 순위에만 사용한다.
  const spacing = (adjacent - minimum) * Math.max(1, bits(possible) - slots.length + 1)
  return {
    distinct, adjacent, spacing, peak: Math.max(...counts),
    repeats: counts.reduce((n, x) => n + x * (x - 1) / 2, 0),
    heavy: counts.reduce((n, x) => n + Math.max(0, x - 2) ** 2, 0),
    longRuns: bits(days & (days >> 1) & (days >> 2)),
  }
}

type Context = ReturnType<typeof balancedContext>

/** 교시 공강·연속 수업은 시간표의 단일 교시 순서로 센다. 모호한 날은 추가 이동을 보류한다. */
export function teachingGrid(slots: TimetableSlot[]) {
  const days = [...new Set(slots.map(s => s.day))].sort((a, b) => a - b)
  const grid = new Map<number, TimetableSlot[]>()
  for (const day of days) {
    const singles = slots.filter(s => s.day === day && s.periods === 1).sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute)
    const periods = singles.filter((s, i) => !i || s.startMinute !== singles[i - 1].startMinute || s.endMinute !== singles[i - 1].endMinute)
    const ambiguous = periods.some((s, i) => i && s.startMinute < periods[i - 1].endMinute)
      || slots.some(s => {
        if (s.day !== day || s.periods === 1) return false
        const first = periods.findIndex(p => p.startMinute === s.startMinute)
        return first < 0 || periods[first + s.periods - 1]?.endMinute !== s.endMinute
      })
    grid.set(day, ambiguous ? [] : periods)
  }
  return grid
}

// 오후 시작 일과를 오전으로 오인하지 않는다. 실제 교시의 시작·종료 시각으로 구분한다.
export function hasMorningPeriods(periods: TimetableSlot[]) {
  return periods.length >= 4 && periods[3].startMinute < 12 * 60 && periods[3].endMinute <= 13 * 60
}

export function teacherLoad(id: string, slots: TimetableSlot[], grid: ReturnType<typeof teachingGrid>, context: Context) {
  const loads: number[] = []
  let gaps = 0, peak = 0, excess = 0, minutes = 0, runs = 0, morningRuns = 0, heavyDays = 0
  for (const [day, periods] of grid) {
    const rows = slots.filter(s => s.day === day).sort((a, b) => a.startMinute - b.startMinute)
    const count = rows.reduce((n, s) => n + s.periods, 0)
    loads.push(count)
    if (!count) continue
    if (count >= 4) heavyDays++
    excess += Math.max(0, count - context.targets.get(id)!) ** 2
    let last = -1, run = 0, dailyPeak = 0
    for (const slot of rows) {
      const first = periods.findIndex(p => p.startMinute === slot.startMinute)
      const end = first + slot.periods - 1
      if (first < 0 || first <= last || periods[end]?.endMinute !== slot.endMinute) return null
      if (last >= 0 && first > last + 1) { gaps += first - last - 1; run = 0 }
      run += slot.periods
      if (end >= 3 && last < 3 && run === end + 1 && hasMorningPeriods(periods)) morningRuns++
      dailyPeak = Math.max(dailyPeak, run)
      last = end
    }
    if (dailyPeak >= 4) runs++
    peak = Math.max(peak, dailyPeak)
    // 기존 균형 벌점과 동일하게 실제 수업 가능 시간만 분으로 누적한다.
    const start = rows[0].startMinute, end = rows[rows.length - 1].endMinute
    for (const [a, b] of context.calendars.get(JSON.stringify([id, day])) ?? []) {
      minutes += Math.max(0, Math.min(b, end) - Math.max(a, start))
    }
    minutes -= rows.reduce((n, s) => n + s.endMinute - s.startMinute, 0)
  }
  const max = Math.max(...loads)
  return { gaps, peak, runs, morningRuns, heavyDays, excess, minutes, max, range: max - Math.min(...loads) }
}
