import type { TimetableBasis, Placement } from './contracts'
import { browserReviewer, type BrowserCandidate } from '../../../../packages/timetable/src/browser-portfolio'
import { reviewAdjustment } from './adjustments'
import type { SlotOption } from './slot-options'
import limits from './adjustments-limits.json'

type Choice = { slot: string; option: SlotOption; result: BrowserCandidate }
const measures = (c:BrowserCandidate) => [c.quality.totalPenalty, c.triples, c.frequentTeachers, c.maxRuns, c.morningRuns, c.runs, c.gaps]
function better(a:BrowserCandidate,b:BrowserCandidate) {
  const left = measures(a), right = measures(b)
  const index = left.findIndex((value,i) => value !== right[i])
  return index >= 0 && left[index] < right[index]
}

// 이미 열어 본 이동·맞교환 범위에서만 추천한다. 바뀐 배치는 편집기가 다시 검사한다.
export function recommendSlot(basis: TimetableBasis, placements: Placement[], locks:string[], selected:string, options: Map<string, SlotOption>) {
  const start = performance.now()
  const evaluate = browserReviewer(basis)
  const baseline = evaluate?.(placements)?.candidate
  if (!evaluate || !baseline) return
  let best: Choice | undefined
  const eligible = [...options].filter(([,o]) => o.command?.lessonId === selected && (o.status === 'move' || o.status === 'swap'))
  let count = 0
  for (const [slot,option] of eligible) {
    if (count >= limits.candidateChecks || performance.now()-start >= limits.candidateBudgetMs) break
    count++
    const check = reviewAdjustment(basis,placements,locks,option.command!)
    if (!check.valid || !check.complete || !check.changes.some(c => c.lessonId === selected && c.afterSlotId === slot)) continue
    const result = evaluate(check.placements)?.candidate
    if (!result || result.triples > baseline.triples || result.frequentTeachers > baseline.frequentTeachers ||
        result.maxRuns > baseline.maxRuns || result.morningRuns > baseline.morningRuns ||
        result.runs > baseline.runs || result.longest > baseline.longest ||
        result.maxGaps > baseline.maxGaps || result.quality.preferencePenalty > baseline.quality.preferencePenalty) continue
    if (better(result,best?.result ?? baseline)) best = {slot,option,result}
  }
  return {best,baseline,count,limited:count < eligible.length}
}
