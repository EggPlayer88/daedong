import type { TaskInput } from '../tasks/contracts'
import { normalizeTaskInput } from '../tasks/validation'
import { draftDateWords, resolveDraftDate } from './draft-date'
import { planTaskText } from './workspace-commands'
import { requestText } from './request-expression'

// 제목에 쓰인 날짜와 기한을 구별한다. 시간·여러 날짜가 섞인 요청은 원문 검토로 남긴다.
export function sequenceTaskInput(prompt: string, date: string): TaskInput | undefined {
  let title = planTaskText(prompt)
  if (!title) return
  let dueDate = ''
  const dates = Array.from(title.matchAll(draftDateWords))
  if (title.includes('까지')) {
    if (dates.length !== 1 || /\d+\s*(?:시|분|:)|오전|오후|부터/.test(title)) return
    const [match] = dates, before = title.slice(0, match.index), after = title.slice(match.index! + match[0].length)
    if ((before && !/\s$/u.test(before)) || !/^\s*까지(?:\s|$)/u.test(after)) return
    const parsed = resolveDraftDate(match[0], date)
    if (!parsed) return
    title = (before + after.replace(/^\s*까지\s*/u, '')).trim()
    if (title.includes('까지')) return
    dueDate = parsed
  }
  if (!/^할\s*일\s*(추가|등록|작성)\s*[:：]/u.test(requestText(prompt)))
    title = title.replace(/(준비|정리|예약|연락|비교|검토|제출|작성|확인|발송|신청|등록|점검|회의|자료|["”’])(?:을|를)$/u, '$1')
  try { return normalizeTaskInput({ title, notes: '', dueDate }) } catch { return }
}
