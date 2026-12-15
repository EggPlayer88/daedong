import type { Placement } from './contracts'
import limits from './adjustments-limits.json'

// 편집 이력에는 배치만 보관한다. 권한·판·필수 조건·작업 고정은 언제나 현재 것을 쓴다.
export type EditHistory = { original: Placement[]; past: Placement[][]; future: Placement[][] }
export type HistoryAction = 'undo' | 'redo' | 'reset'
type Input = { placements: Placement[] | null; previous: Placement[] | null; history?: EditHistory }

export function readHistory(session: Input): EditHistory {
  return session.history ?? {
    original: session.previous ?? session.placements ?? [],
    past: session.previous ? [session.previous] : [],
    future: [],
  }
}

export function recordPlacement(session: Input): EditHistory | undefined {
  if (!session.placements) return undefined
  const { original, past } = readHistory(session)
  return { original, past: [...past, session.placements].slice(-limits.historySteps), future: [] }
}

export function historyTarget(session: Input, action: HistoryAction) {
  if (!session.placements) return
  const { original, past, future } = readHistory(session)
  if (action === 'undo') {
    if (!past.length) return
    return {
      placements: past[past.length - 1],
      history: { original, past: past.slice(0, -1), future: [...future, session.placements] },
    }
  }
  const placements = action === 'reset' ? original : future[future.length - 1]
  if (!placements) return
  return {
    placements,
    history: { original, past: [...past, session.placements].slice(-limits.historySteps),
      future: action === 'reset' ? [] : future.slice(0, -1) },
  }
}

export function placementChanges(before: Placement[], after: Placement[]) {
  const previous = new Map(before.map(p => [p.lessonId, p.slotId]))
  const next = new Map(after.map(p => [p.lessonId, p.slotId]))
  return [...new Set([...previous.keys(), ...next.keys()])].filter(id => previous.get(id) !== next.get(id))
    .map(id => ({ id, before: previous.get(id), after: next.get(id) }))
}
