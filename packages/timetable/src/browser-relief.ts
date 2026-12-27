import type { ExchangeContext } from './browser-exchange'
import type { Reviewed } from './browser-portfolio'
import type { Placement } from './types'

type Card = ExchangeContext['cards'][number]
type Choice = { moves: [string, string][]; resources: number[]; adjacency: number }
type Target = { teacher: number; from: number; to: number; priority: number }

// 네 교시 안에서 가능한 24가지 순서. 교사·교실이 점유할 수 있는 교시 집합의 부분집합도 미리 구한다.
const orders: number[][] = []
for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (b !== a) {
  for (let c = 0; c < 4; c++) if (c !== a && c !== b) orders.push([a, b, c, 6 - a - b - c])
}
const pop = (n: number): number => n ? 1 + pop(n & (n - 1)) : 0
const masks = Array.from({ length: 16 }, (_, i) => i)
const subsets = masks.map(m => masks.reduce((v, i) => (i & m) === i ? v | (1 << i) : v, 0))
const equalSize = masks.map(m => masks.filter(i => pop(i) === pop(m)))
const adjacent = (days: number) => pop(days & (days >> 1))

/** 한 교사의 긴 연속 수업에서 출발해 학급마다 다른 네 교시 순열을 연결한다.
 * 교시 집합은 탐색 생략용이다. 채택은 원본 검증과 교사별 재평가를 통과한 결과에 한한다. */
export function relieveWeek(ctx: ExchangeContext, prev: Reviewed, until: number,
  check: (placements: Placement[]) => Reviewed | null): Reviewed | null {
  const { teachers, staff, classes, width, days, stride, day, bit, table, morning, singles, positions } = ctx
  if (!prev.candidate.runs || width < 4 || classes > 24 || staff > 96 || performance.now() >= until) return null
  const at = new Map(prev.candidate.placements.map(p => [p.lessonId, positions.get(p.slotId)!]))
  const grid = Array.from({ length: classes }, () => Array<Card | undefined>(width))
  const owner = Array.from({ length: staff }, () => new Int16Array(width).fill(-1))
  const calendars = Array.from({ length: staff }, () => new Uint16Array(days))
  const active = new Set(day)
  const courseIds = new Map(ctx.basis.lessons.map(l => [l.id, l.courseId]))
  const meetings = Array.from({ length: classes }, () => new Map<string, number>())
  for (const c of ctx.cards) {
    const t = at.get(c.id)!, id = courseIds.get(c.id)!, times = meetings[c.group]
    times.set(id, (times.get(id) ?? 0) | (1 << day[t]))
    for (let j = t; j < t + c.periods; j++) {
      grid[c.group][j] = c
      for (const r of c.resources) if (r < staff) {
        owner[r][j] = c.group
        calendars[r][day[j]] |= bit[j]
      }
    }
  }
  const loads = teachers.map(id => prev.teachers.get(id)!)
  const counts = Array.from({ length: stride }, (_, m) => pop(m))
  const peaks = counts.map((_, m) => Math.max(...m.toString(2).split('0').map(x => x.length)))

  // 바꿀 교시만 뒤집어 기존보다 악화되는 개인별 배치를 먼저 제외한다.
  function gain(r: number, cells: number[], changes: number) {
    const old = loads[r]
    let runs = 0, am = 0, gaps = 0, max = 0, min = Infinity, heavy = 0, excess = 0, minutes = 0
    for (const d of active) {
      let mask = calendars[r][d]
      for (let i = 0; i < cells.length; i++) if ((changes & (1 << i)) && day[cells[i]] === d) mask ^= bit[cells[i]]
      if (peaks[mask] > old.peak) return -1
      const count = counts[mask]
      runs += table.long[mask]
      if (morning[d] && (mask & 15) === 15) am++
      if (count >= 4) heavy++
      gaps += table.gaps[mask]
      max = Math.max(max, count)
      min = Math.min(min, count)
      const offset = (r * days + d) * stride
      excess += table.excess[offset + mask]
      // 연속 블록은 움직이지 않으므로 블록 내부 쉬는 시간은 차이에서 소거된다.
      minutes += table.idle[offset + mask] - table.idle[offset + calendars[r][d]]
    }
    if (minutes > 0 || runs > old.runs || am > old.morningRuns || heavy > old.heavyDays || gaps > old.gaps ||
      max > old.max || max - min > old.range || excess > old.excess) return -1
    return (old.runs - runs) * (old.runs >= 3 ? 8 : 2) + (old.morningRuns - am) * 3
  }

  // 네 교시 중 두 칸만 달라지는 교사의 경우 나머지 두 교시에 관계없이 판정이 같다.
  const cache = new Int8Array(staff * width * width).fill(-2)
  function change(r: number, cells: number[], delta: number) {
    if (pop(delta) !== 2) return gain(r, cells, delta)
    const a = cells[31 - Math.clz32(delta)], b = cells[31 - Math.clz32(delta & -delta)]
    const key = (r * width + Math.min(a, b)) * width + Math.max(a, b)
    if (cache[key] === -2) cache[key] = gain(r, cells, delta)
    return cache[key]
  }

  const targets: Target[] = []
  for (let r = 0; r < staff; r++) {
    if (performance.now() >= until) return null
    if (!loads[r].runs) continue
    for (let from = 0; from < width; from++) {
      const g = owner[r][from]
      if (g < 0 || !grid[g][from]?.movable || !table.long[calendars[r][day[from]]]) continue
      for (let to = 0; to < width; to++) {
        if (owner[r][to] >= 0) continue
        const priority = change(r, [from, to], 3)
        if (priority > 0) targets.push({ teacher: r, from, to, priority })
      }
    }
  }
  if (!targets.length) return null
  targets.sort((a, b) => b.priority - a.priority)
  const allowed = new Int32Array(ctx.resourceCount), used = new Int32Array(ctx.resourceCount)
  const clean = prev.candidate.quality.courseDailyPairs === 0
  let stopped = false, nodes = 0, checks = 0
  let found: Reviewed | null = null
  function expired() {
    if (performance.now() >= until || checks >= 48 || nodes >= 150_000) stopped = true
    return stopped
  }

  function options(g: number, cells: number[]) {
    const result: Choice[] = []
    const row = grid[g]
    order: for (const order of orders) {
      const moves: Choice['moves'] = [], resources: number[] = []
      const changed = new Map<string, number>()
      let adjacency = 0
      for (let i = 0; i < 4; i++) {
        const a = cells[i], b = cells[order[i]], card = row[a]
        if (a !== b) {
          if (!card?.movable || card.cost[b] < 0 || card.cost[b] > card.cost[a]) continue order
          moves.push([card.id, singles[b].id])
          if (clean && day[a] !== day[b]) {
            const id = courseIds.get(card.id)!
            changed.set(id, (changed.get(id) ?? 0) ^ (1 << day[a]) ^ (1 << day[b]))
          }
        }
        if (!card) continue
        for (const r of card.resources) {
          if (r < staff && allowed[r] === -1) {
            let mask = 0
            for (let k = 0; k < 4; k++) if (owner[r][cells[k]] >= 0) mask |= 1 << k
            allowed[r] = subsets[mask]
            for (const next of equalSize[mask]) {
              if (next !== mask && change(r, cells, mask ^ next) >= 0) allowed[r] |= subsets[next]
            }
          }
          if (!(allowed[r] & (1 << (1 << order[i])))) continue order
          resources.push(4 * r + order[i])
        }
      }
      // 중복이 없는 강좌가 하루에 두 번 들어가면 점유 요일 수가 줄어든다.
      for (const [id, changes] of changed) {
        const old = meetings[g].get(id)!, next = old ^ changes
        if (pop(next) !== pop(old)) continue order
        adjacency += adjacent(next) - adjacent(old)
      }
      result.push({ moves, resources, adjacency })
    }
    return result
  }

  const chain: Choice[] = []
  function visit(lists: Choice[][], depth: number, adjacency: number) {
    if (++nodes % 128 === 0 && expired()) return
    if (depth === lists.length) {
      if (adjacency > 0 || expired()) return
      checks++
      const moves = new Map(chain.flatMap(c => c.moves))
      found = check(prev.candidate.placements.map(p => moves.has(p.lessonId) ? { ...p, slotId: moves.get(p.lessonId)! } : p))
      return
    }
    for (const choice of lists[depth]) {
      let taken = 0
      for (const value of choice.resources) {
        const r = value >> 2, pos = 1 << (value & 3)
        if ((used[r] & pos) || !(allowed[r] & (1 << (used[r] | pos)))) break
        used[r] |= pos
        taken++
      }
      if (taken === choice.resources.length) {
        chain.push(choice)
        visit(lists, depth + 1, adjacency + choice.adjacency)
        chain.pop()
      }
      while (taken) {
        const value = choice.resources[--taken]
        used[value >> 2] ^= 1 << (value & 3)
      }
      if (stopped || found) return
    }
  }

  // 출발·도착 요일 안에서 먼저 찾고 필요할 때만 다른 요일로 넓힌다. 조합은 저장하지 않는다.
  for (let proximity = 2; proximity >= 0; proximity--) for (const { teacher, from, to } of targets) {
    const near = (t: number) => Number(day[t] === day[from] || day[t] === day[to])
    const first = owner[teacher][from]
    for (let a = 0; a < width; a++) {
      if (expired()) return null
      if (a === from || a === to) continue
      pair: for (let b = a + 1; b < width; b++) {
        if (b === from || b === to || near(a) + near(b) !== proximity) continue
        const cells = [from, to, a, b]
        allowed.fill(-1)
        allowed[teacher] = subsets[2 | (owner[teacher][a] >= 0 ? 4 : 0) | (owner[teacher][b] >= 0 ? 8 : 0)]
        const lists: Choice[][] = []
        for (let i = -1; i < classes; i++) {
          if (i === first) continue
          if (expired()) return null
          const choices = options(i < 0 ? first : i, cells)
          if (!choices.length) continue pair
          lists.push(choices)
        }
        lists.sort((x, y) => x.length - y.length)
        visit(lists, 0, 0)
        if (stopped || found) return found
      }
    }
  }
  return null
}
