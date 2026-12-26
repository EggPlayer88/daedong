import { courseKeys } from './browser-portfolio'
import { balancedContext } from './balanced'
import { hasMorningPeriods, teachingGrid } from './browser-spread'
import { overlaps, timetablePolicy, validateBasis, validatePlacements } from './validate'
import type { Placement, TimetableBasis, TimetableSlot } from './types'

type Card = {
  id: string
  group: number
  course: number
  periods: number
  resources: number[]
  movable: boolean
  cost: Int32Array
}

/** 한 교사의 하루 점유를 비트로 나타낸다. 고정 블록 안의 휴식 시간은 교환 전후 같아서 차이에서 사라진다. */
function teacherTable(
  basis: TimetableBasis, grid: Map<number, TimetableSlot[]>, teachers: string[], days: number, stride: number,
) {
  const { calendars, targets } = balancedContext(basis)
  const gaps = new Uint8Array(stride), long = new Uint8Array(stride)
  const search = new Int32Array(teachers.length * days * stride)
  const polish = new Int32Array(search.length), excess = new Uint8Array(search.length)
  const idle = new Int16Array(search.length)
  for (const [day, slots] of grid) {
    const bounds = teachers.map(id => calendars.get(JSON.stringify([id, day])) ?? [])
    for (let mask = 1; mask < 1 << slots.length; mask++) {
      let first = slots.length, last = -1, taught = 0, minutes = 0, run = 0, peak = 0
      for (let i = 0; i < slots.length; i++) {
        if (mask & (1 << i)) {
          first = Math.min(first, i)
          last = i
          peak = Math.max(peak, ++run)
          taught++
          minutes += slots[i].endMinute - slots[i].startMinute
        } else run = 0
      }
      gaps[mask] = last - first + 1 - taught
      long[mask] = Number(peak >= 4)
      const from = slots[first].startMinute, to = slots[last].endMinute
      for (let r = 0; r < teachers.length; r++) {
        const id = teachers[r], at = (r * days + day - 1) * stride + mask
        let available = 0
        for (const [a, b] of bounds[r]) {
          available += Math.max(0, Math.min(to, b) - Math.max(from, a))
        }
        // 이 가중치는 교환 방향만 정한다. 최종 순위와 채택 여부는 기존 균형 평가로 재검사한다.
        excess[at] = Math.max(0, taught - targets.get(id)!) ** 2
        idle[at] = available - minutes
        const base = available - minutes + gaps[mask] * 7 + Math.max(0, peak - 3) ** 2 * 36 + Math.max(0, taught - 4) * 600
        search[at] = base + excess[at] * 95
        polish[at] = base + excess[at] * 30 + long[mask] * 5
      }
    }
  }
  return { gaps, long, search, polish, excess, idle }
}

function prepare(basis: TimetableBasis) {
  if (!validateBasis(basis).valid || basis.unsupportedFeatures.length) return null
  const budget = timetablePolicy.maxDomainEntries
  const work = basis.lessons.reduce((n, l) => n + l.allowedSlotIds.length * l.resourceIds.length, 0)
  if (work * Math.max(1, basis.unavailable.length) > budget) return null
  const grid = teachingGrid(basis.slots)
  const longest = Math.max(...[...grid.values()].map(day => day.length))
  // 겹치거나 분해되지 않는 교시, 같은 시각의 다른 단일 슬롯은 일반 계산기에 맡긴다.
  if (longest > 10 || [...grid.values()].some(day => !day.length)) return null
  const singles = [...grid.values()].flat(), width = singles.length
  if (width !== basis.slots.filter(s => s.periods === 1).length) return null
  const days = Math.max(...grid.keys()), stride = 1 << longest
  const day = singles.map(s => s.day - 1)
  const bit = singles.map(s => 1 << grid.get(s.day)!.indexOf(s))
  const positions = new Map(basis.slots.map(s => [s.id, singles.findIndex(t => t.day === s.day && t.startMinute === s.startMinute)]))
  const used = new Set(basis.lessons.flatMap(l => l.resourceIds))
  const resources = basis.resources.filter(r => used.has(r.id))
  if (resources.some(r => r.capacity !== 1)) return null
  const groups = resources.filter(r => r.kind === 'class' || r.kind === 'student_group').map(r => r.id).sort()
  const teachers = resources.filter(r => r.kind === 'teacher').map(r => r.id).sort()
  const others = resources.filter(r => r.kind === 'room' || r.kind === 'equipment').map(r => r.id).sort()
  const resource = new Map([...teachers, ...others].map((id, i) => [id, i]))
  if (teachers.length * days * stride > budget || resource.size * width > budget) return null
  const group = new Map(groups.map((id, i) => [id, i]))
  const fixed = new Set(basis.fixed.map(f => f.lessonId))
  const costs = new Map(basis.preferences.map(p => [p.lessonId + '/' + p.slotId, p.weight]))
  const subjects = courseKeys(basis)
  const courses = new Map<string, number>(), cards: Card[] = []
  for (const l of basis.lessons) {
    const students = l.resourceIds.filter(id => group.has(id))
    if (students.length !== 1 || l.resourceIds.length > 16) return null
    const section = group.get(students[0])!, key = subjects.get(l.id)!
    if (!courses.has(key)) courses.set(key, courses.size * days)
    const movable = l.periods === 1 && !fixed.has(l.id)
    const cost = new Int32Array(width).fill(-1)
    if (movable) for (const id of l.allowedSlotIds) {
      const t = positions.get(id)!
      if (!basis.unavailable.some(u => l.resourceIds.includes(u.resourceId) && overlaps(u, singles[t]))) {
        cost[t] = costs.get(l.id + '/' + id) ?? 0
      }
    }
    cards.push({
      id: l.id, group: section, course: courses.get(key)!, periods: l.periods, movable, cost,
      resources: l.resourceIds.filter(id => resource.has(id)).map(id => resource.get(id)!).sort((a, b) => a - b),
    })
  }
  const table = teacherTable(basis, grid, teachers, days, stride)
  const morning = Array.from({ length: days }, (_, i) => hasMorningPeriods(grid.get(i + 1) ?? []))
  return { basis, singles, width, day, days, bit, stride, positions, cards, table, teachers, morning,
    classes: groups.length, staff: teachers.length, resourceCount: resource.size, courseCount: courses.size }
}

export type ExchangeContext = NonNullable<ReturnType<typeof prepare>>
export function prepareExchange(basis: TimetableBasis): ExchangeContext | null {
  return prepare(basis)
}

type WeekCard = Card & { limit: number }

/**
 * 유효한 원안을 복제해 탐색한다. 연결 교환은 같은 자원을 쓰는 다른 반도 함께 움직이며,
 * 보완 단계에서는 개인별 부담이 늘지 않은 경우에만 새 배치를 남긴다.
 */
export function exchangeWeek(
  ctx: ExchangeContext, placements: Placement[], random: () => number, iterations: number, deadline: number, polish = false,
  linked = polish, initialHeat = 130, diversify = false,
): Placement[] {
  const { basis, singles, width, day, days, bit, stride, table, staff, classes } = ctx
  if (performance.now() >= deadline || iterations < 1 || !validatePlacements(basis, placements).valid) return placements
  const at = new Map(placements.map(p => [p.lessonId, p.slotId]))
  const grid: (WeekCard | undefined)[] = new Array(width * classes)
  const owners = new Int32Array(ctx.resourceCount * width).fill(-1)
  const calendar = new Uint16Array(staff * days)
  const meetings = new Uint8Array(ctx.courseCount * days), hours = new Uint8Array(meetings.length)
  function assign(card: Card, slot: number, owner: number) {
    for (const r of card.resources) owners[r * width + slot] = owner
  }
  for (const c of ctx.cards) {
    const t = ctx.positions.get(at.get(c.id)!)!, card = { ...c, limit: c.cost[t] }
    meetings[c.course + day[t]]++
    hours[c.course + day[t]] += c.periods
    for (let i = t; i < t + c.periods; i++) {
      grid[c.group * width + i] = card
      assign(card, i, c.group)
      for (const r of c.resources) if (r < staff) calendar[r * days + day[i]] |= bit[i]
    }
  }
  const pairs: number[] = []
  for (let x = 0; x < grid.length; x++) {
    if (!grid[x]?.movable) continue
    for (let y = x + 1; y < (grid[x]!.group + 1) * width; y++) if (grid[y]?.movable) pairs.push(x * width + y % width)
  }
  if (!pairs.length) return placements

  // 교사별 주간 공강·긴 연속일·요일 초과 부담의 원안 대비 증감을 추적한다.
  const gaps = new Int16Array(staff), runs = new Int16Array(staff), excess = new Int16Array(staff)
  const score = polish ? table.polish : table.search
  let over = 0
  const burden = (r: number) => Math.max(0, gaps[r]) + Math.max(0, runs[r]) + Math.max(0, excess[r])
  function toggle(r: number, d: number, bits: number) {
    const index = r * days + d, prev = calendar[index], next = prev ^ bits
    calendar[index] = next
    const a = index * stride + prev, b = index * stride + next
    if (polish) {
      gaps[r] += table.gaps[next] - table.gaps[prev]
      runs[r] += table.long[next] - table.long[prev]
      excess[r] += table.excess[b] - table.excess[a]
    }
    return score[b] - score[a]
  }
  // 연속 블록은 만남 한 번으로 세되 하루 세 교시 몰림에는 실제 시수로 반영한다.
  function courseCost(course: number) {
    let value = 0, adjacent = 0
    for (let i = course; i < course + days; i++) {
      const n = meetings[i]
      if (n) value += adjacent + n * (n - 1) * (polish ? 120 : 175) + Math.max(0, hours[i] - 2) * 5000
      adjacent = n ? 14 : 0
    }
    return value
  }
  function move(a: Card, b: Card, from: number, to: number) {
    const d = day[from], e = day[to]
    let delta = (a.cost[to] - a.cost[from]) * 10
    for (const r of a.resources) {
      if (r >= staff || b.resources.includes(r)) continue
      const prior = polish ? burden(r) : 0
      delta += d === e ? toggle(r, d, bit[from] | bit[to]) : toggle(r, d, bit[from]) + toggle(r, e, bit[to])
      if (polish) {
        const change = burden(r) - prior
        over += change
        delta += pressure * change
      }
    }
    if (d !== e && a.course !== b.course) {
      const c = a.course
      delta -= courseCost(c)
      meetings[c + d]--; meetings[c + e]++
      hours[c + d]--; hours[c + e]++
      delta += courseCost(c)
    }
    return delta
  }

  // 한 쌍에서 시작하여 두 교시의 참여 자원이 겹치는 반을 한 번씩 따라간다.
  const chain = new Int32Array(classes), seen = new Uint32Array(classes)
  let size = 0
  function possible(card: WeekCard | undefined, to: number, stamp: number) {
    if (!card || card.cost[to] < 0 || card.cost[to] > card.limit) return false
    for (const r of card.resources) {
      const group = owners[r * width + to]
      if (group < 0 || seen[group] === stamp) continue
      if (!linked) return false
      seen[group] = stamp
      chain[size++] = group * width
    }
    return true
  }
  function change(t: number, u: number, reverse = false) {
    const from = reverse ? u : t, to = reverse ? t : u
    let delta = 0
    for (let j = 0; j < size; j++) {
      const a = grid[chain[j] + t]!, b = grid[chain[j] + u]!
      delta += move(a, b, from, to) + move(b, a, to, from)
    }
    return delta
  }
  function swap(t: number, u: number) {
    // 점유를 모두 비운 후에만 다시 기록해야 다른 반에서 넘어온 자원이 지워지지 않는다.
    for (let j = 0; j < size; j++) {
      const row = chain[j], a = grid[row + t]!, b = grid[row + u]!
      assign(a, t, -1); assign(b, u, -1)
      grid[row + t] = b; grid[row + u] = a
    }
    for (let j = 0; j < size; j++) {
      const a = grid[chain[j] + t]!, b = grid[chain[j] + u]!
      assign(a, t, a.group); assign(b, u, b.group)
    }
  }

  const steps = Math.min(iterations, 1_000_000), phase = Math.max(1, Math.ceil(steps / 3))
  const heat = polish ? [20, 44, 28, 60, 16][Math.floor(random() * 5)] : initialHeat
  const pressure = polish && random() < 0.5 ? 55 : 100
  // 다른 안을 찾을 때는 시작점의 복제 대신 충분히 탐색한 이후의 최저 손실 상태를 돌려준다.
  // 시작점은 호출자가 따로 보관하며 모든 후보를 원본으로 재검사한다.
  let best: typeof grid | undefined, current = 0, low = diversify ? Infinity : 0
  search: for (let i = 0; i < steps; i++) {
    if (i % 256 === 0 && performance.now() >= deadline) break
    const pair = pairs[Math.floor(random() * pairs.length)], x = Math.floor(pair / width)
    const t = x % width, u = pair % width, a = grid[x]!, b = grid[x - t + u]!
    if (a.course === b.course && a.resources.length === b.resources.length
      && a.resources.every((r, j) => b.resources[j] === r) && a.cost[t] === a.cost[u] && b.cost[t] === b.cost[u]) continue
    chain[0] = x - t
    size = 1
    seen[a.group] = i + 1
    for (let j = 0; j < size; j++) {
      if (!possible(grid[chain[j] + t], u, i + 1) || !possible(grid[chain[j] + u], t, i + 1)) continue search
    }
    const delta = change(t, u)
    const scale = i < phase ? heat : i < phase * 2 ? Math.min(55, heat * 0.68) : Math.min(26, heat * 0.4)
    const temperature = scale * (1 - i % phase / phase) ** 1.35 + 0.4
    if (delta > 0 && random() >= Math.exp(-delta / temperature)) {
      change(t, u, true)
      continue
    }
    swap(t, u)
    current += delta
    if (!over && (!diversify || i >= phase) && current < low) { low = current; best = grid.slice() }
  }
  if (!best) return placements
  for (let x = 0; x < best.length; x++) {
    const card = best[x]
    if (card?.movable) at.set(card.id, singles[x % width].id)
  }
  const result = placements.map(({ lessonId }) => ({ lessonId, slotId: at.get(lessonId)! }))
  return validatePlacements(basis, result).valid ? result : placements
}
