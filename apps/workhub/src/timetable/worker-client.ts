import type { TimetableBasis, SolveResult } from '../../../../packages/timetable/src/types'
import { timetablePolicy, validateSolveResult } from '../../../../packages/timetable/src/validate'
import { portfolioTimeoutMs, readBrowserCandidates, type BrowserCandidate } from '../../../../packages/timetable/src/browser-portfolio'

export interface SolverTask {
  promise: Promise<SolveResult>
  readonly candidates?: BrowserCandidate[]
  readonly singlePreview?: boolean
  cancel(): void
}
export type TimetableSolver = (basis: TimetableBasis, options?: { portfolio: boolean }) => SolverTask
export class TimetableSolverError extends Error {
  constructor(readonly code: 'CANCELLED' | 'UNAVAILABLE' | 'TIMEOUT' | 'FAILED') {
    super({ CANCELLED: '계산을 중지했습니다. 입력은 유지됩니다.', UNAVAILABLE: '이 브라우저에서 별도 계산 작업자를 시작하지 못했습니다.', TIMEOUT: '계산 응답을 확인하지 못했습니다. 불가능하다고 판정한 것은 아닙니다.', FAILED: '계산 결과를 확인하지 못했습니다. 조건과 입력은 유지됩니다.' }[code])
  }
}
export function startTimetableSolve(basis: TimetableBasis, options?: { portfolio: boolean }): SolverTask {
  const source = structuredClone(basis), portfolio = options?.portfolio === true
  let worker: Worker | undefined, timer: ReturnType<typeof setTimeout> | undefined, settled = false
  let candidates: BrowserCandidate[] | undefined
  let fail: (error: TimetableSolverError) => void = () => {}
  const promise = new Promise<SolveResult>((resolve, reject) => {
    const finish = (value?: SolveResult, error?: TimetableSolverError) => {
      if (settled) return
      settled = true; clearTimeout(timer); worker?.terminate()
      if (error) reject(error); else resolve(value!)
    }
    // 중지는 명시적 취소다. 장애·제한 시간일 때만 앞서 검증한 응답으로 복구한다.
    fail = error => finish(undefined, error)
    let kept: { result: SolveResult; rows?: BrowserCandidate[] } | undefined
    const recover = (error: TimetableSolverError) => {
      if (!kept) return fail(error)
      candidates = kept.rows
      finish(kept.result)
    }
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      const id = crypto.randomUUID()
      worker.onmessage = event => {
        const msg = event.data
        if (settled || msg?.id !== id) return
        try {
          if (msg.error || !validateSolveResult(source, msg.result)) return recover(new TimetableSolverError('FAILED'))
          const result: SolveResult = msg.result
          let rows: BrowserCandidate[] | undefined
          if (msg.alternatives !== undefined) {
            if (!portfolio || result.status !== 'feasible') return recover(new TimetableSolverError('FAILED'))
            rows = readBrowserCandidates(source, result.placements, msg.alternatives) ?? undefined
            if (!rows) return recover(new TimetableSolverError('FAILED'))
          }
          if (msg.checkpoint === true) {
            if (portfolio && result.status === 'feasible' && (rows?.length ?? 1) >= (kept?.rows?.length ?? 1)) {
              kept = { result, rows }
            }
            return
          }
          if (kept && (result.status !== 'feasible' || (kept.rows?.length ?? 1) > (rows?.length ?? 1)))
            return recover(new TimetableSolverError('FAILED'))
          candidates = rows
          finish(result)
        } catch { recover(new TimetableSolverError('FAILED')) }
      }
      worker.onerror = () => recover(new TimetableSolverError('FAILED'))
      worker.onmessageerror = () => recover(new TimetableSolverError('FAILED'))
      const budget = portfolio ? portfolioTimeoutMs : timetablePolicy.defaultMaxMs + 5000
      timer = setTimeout(() => recover(new TimetableSolverError('TIMEOUT')), budget)
      worker.postMessage({ id, basis: source, portfolio })
    } catch { fail(new TimetableSolverError('UNAVAILABLE')) }
  })
  return {
    promise,
    get candidates() { return candidates },
    get singlePreview() { return portfolio && !candidates },
    cancel() { fail(new TimetableSolverError('CANCELLED')) },
  }
}
