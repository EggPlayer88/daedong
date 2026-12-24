import { normalizeTaskInput } from '../tasks/validation'
import { parseCalendarFields, planTaskText, validWorkspaceText } from './workspace-commands'
import { outsideLiterals, requestText } from './request-expression'
import { sequenceTaskInput } from './plan-task-input'
import { draftDateWords } from './draft-date'

const fields = /(?:[,，]\s*(?=기한은\s|마감일은\s|메모는\s)|[,，\s]\s*(?=(?:기한|마감일|메모)\s*[:：]))/u
export const taskDetailSignal = /[\r\n]|메모|(?:기한|마감일)(?:은\s|\s*[:：])|\d+\s*(?:시|분|:|교시)|오전|오후|아침|저녁|점심|이번\s*주말|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두)\s*시\s*(?:반\s*)?까지/u

// 할 일에는 날짜만 저장할 수 있다. 명시한 시각은 검토 화면과 저장할 메모에 원문으로 남긴다.
export function taskWithDetails(prompt: string, date: string) {
  if (!validWorkspaceText(prompt)) return
  const labelled = /^할\s*일\s*(?:추가|등록|작성)\s*[:：]\s*/u
  const request = requestText(prompt)
  const explicit = labelled.test(request)
  const raw = explicit ? request.replace(labelled, '') : planTaskText(prompt)
  if (!raw || (!explicit && /[\r\n]/.test(prompt))) return
  const [body, ...extras] = raw.split(fields)
  // 인용문 안의 메모·기한 표지를 새 항목으로 해석하지 않는다.
  if (!body.trim() || extras.length > 2 || outsideLiterals(raw).split(fields).length !== extras.length + 1) return
  let deadline = '', memo = ''
  for (const value of extras) {
    const match = /^(기한|마감일|메모)(?:\s*[:：]\s*|[은는]\s+)([\s\S]+)$/u.exec(value)
    if (!match || !match[2].trim()) return
    if (match[1] === '메모' && !memo) memo = match[2].trim()
    else if (match[1] !== '메모' && !deadline) {
      deadline = match[2].trim().replace(/\s*까지$/u, '')
      if (!deadline) return
    } else return
  }
  if (/[\r\n]/.test(body + deadline) || /^(?:기한|마감일|메모)\s*[:：]/.test(body)) return
  let text = deadline ? deadline + '까지 ' + body : body
  const dates = Array.from(text.matchAll(draftDateWords))
  if (dates.length > 1 || (deadline && dates[0]?.index !== 0) ||
      dates.length !== Array.from(outsideLiterals(text).matchAll(draftDateWords)).length) return
  let time = ''
  if (dates.length) {
    const [found] = dates
    const end = found.index! + found[0].length
    const until = text.indexOf('까지', end)
    if (until < 0 || text.indexOf('까지') !== until || (deadline && until !== deadline.length)) return
    time = text.slice(end, until).trim().replace(/^에\s+(?=\S)/u, '')
    if (time) {
      // 일정과 같은 한글·24시간제 규칙을 적용하고, 오전·오후를 추정하지 않는다.
      if (!/^(?:(?:오전|오후)\s*)?(?:\d{1,2}:\d{2}|(?:\d{1,2}|[가-힣]{1,2})\s*시(?:\s*(?:반|\d{1,2}\s*분))?)$/u.test(time)) return
      const parsed = parseCalendarFields(prompt, time + '까지', date)
      if (parsed.kind !== 'calendar' || !parsed.endTime || parsed.startTime || parsed.date || parsed.title ||
          parsed.location || parsed.allDay) return
      text = text.slice(0, end) + text.slice(until)
    }
  }
  if (taskDetailSignal.test(text) || (!time && !memo && !deadline)) return
  const input = sequenceTaskInput(explicit ? '할 일 추가: ' + text : text + ' 할 일로 추가해줘', date)
  if (!input || (dates.length && (!input.dueDate || input.dueDate < date)) ||
      /(?:이번\s*주|다음\s*주|월말|다음\s*달|주말)/u.test(input.title)) return
  const notes = [time && '요청 시각 · ' + time + '까지 (알림 없음)', memo].filter(Boolean).join('\n')
  try { return normalizeTaskInput({ ...input, notes }) } catch { return }
}
