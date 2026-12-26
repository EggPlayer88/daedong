import { solveTimetable } from '../../../../packages/timetable/src/solver'
import { solveBrowserPortfolio, type BrowserSelection } from '../../../../packages/timetable/src/browser-search'

// 계산은 별도 스레드에 격리한다. 취소는 클라이언트가 이 작업자 자체를 종료한다.
self.onmessage = (event: MessageEvent) => {
  const message = event.data
  if (!message || typeof message.id !== 'string' || !Object.hasOwn(message, 'basis')) return
  const id = message.id
  try {
    if (message.portfolio === true) {
      const keep = (checked: BrowserSelection) => self.postMessage({ id, checkpoint: true, ...checked })
      self.postMessage({ id, ...solveBrowserPortfolio(message.basis, keep) })
    } else self.postMessage({ id, result: solveTimetable(message.basis) })
  } catch {
    self.postMessage({ id, error: 'CALCULATION_FAILED' })
  }
}
