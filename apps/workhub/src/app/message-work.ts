import { activeAt } from '../domain'
import type { Membership } from '../contracts'
import type { MessageWorkSource, MessageWorkDestination } from '../messaging/MessagingWorkspace'
import { TASK_INPUT_LIMITS, normalizeTaskInput } from '../tasks/validation'
import type { TaskComposeRequest } from '../tasks/TaskPanel'
import { COLLECTION_TEXT_LIMITS } from '../collections/text-limits'
import type { CollectionComposeRequest } from '../collections/collection-editor-model'
import { buildAssistantCalendarDraft, type AssistantCalendarDraftRequest } from '../calendar/assistant-draft'
import { parseCalendarFields } from '../assistant/workspace-commands'
import { draftDateWords } from '../assistant/draft-date'
import { schoolDate } from './school-day'

export const workChoices: readonly MessageWorkDestination[] = ['calendar', 'tasks', 'collections']
export type MessageWorkDraft = { clipped: boolean } & (
  | { destination: 'calendar'; request: AssistantCalendarDraftRequest }
  | { destination: 'tasks'; request: TaskComposeRequest }
  | { destination: 'collections'; request: CollectionComposeRequest }
)

// 시간이나 제목에 들어간 숫자만으로 기한을 짐작하지 않는다. 한글 날짜와 시간은 기존 일정 규칙을 따른다.
function readFields(body: string, createdAt: string) {
  const sent = Date.parse(createdAt)
  if (!Number.isFinite(sent) || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(createdAt)) return
  if (/취소|보류|미정|연기|아니라|제외|미루|변경 전|(?:하루|며칠|\d+\s*일)\s*(?:뒤|후|간)|지난\s*주|어제|그제|다다음|다음\s*날/.test(body)) return
  const fields = parseCalendarFields('', body, schoolDate(sent))
  if (fields.kind === 'calendar') return fields
}

function hasDeadline(text: string) {
  const dates = [...text.matchAll(draftDateWords)]
  if (dates.length !== 1) return false
  const token = dates[0]
  const before = text.slice(0, token.index).trimEnd()
  const after = text.slice(token.index + token[0].length)
  // ‘내일 회의 때 체육관까지’처럼 장소에 붙는 ‘까지’는 날짜와 구분한다.
  return /(?:마감(?:일)?|기한|제출일)\s*[:：은는]?$/.test(before)
    || /^\s*(?:(?:오전|오후)?\s*\d{1,2}(?::\d{2}|시(?:\s*(?:반|\d{1,2}분))?)\s*)?(?:까지|(?:제출\s*)?마감|제출\s*기한)/.test(after)
}

function clip(text: string, limit: number, utf16 = false) {
  let result = ''
  // 수합 한도는 문자열 길이, 할 일은 유니코드 문자 수로 검증한다.
  for (const point of Array.from(text).slice(0, limit)) {
    if (utf16 && result.length + point.length > limit) break
    result += point
  }
  return result.trim()
}

export function prepareMessageWork(destination: MessageWorkDestination, message: MessageWorkSource,
  member: Membership, date: string, key: string): MessageWorkDraft {
  if (!workChoices.includes(destination) || !message?.id || !message.threadId || message.schoolId !== member.schoolId ||
      !activeAt(member, date) || typeof message.body !== 'string' || !message.body.trim()) throw Error('연결할 메시지를 확인해 주세요.')
  const text = message.body.trim().replace(/\r\n?/g, '\n')
  const first = text.split('\n')[0].replace(/\s+/g, ' ')
  const fields = readFields(text, message.createdAt)
  const due = fields?.date && hasDeadline(text) ? fields.date : undefined
  const identity = { schoolId: member.schoolId, memberId: member.id }
  if (destination === 'tasks') {
    const title = clip(first, TASK_INPUT_LIMITS.titleChars)
    const remainder = title === text.split('\n')[0] ? text.slice(title.length).trim() : text
    const notes = clip(remainder, TASK_INPUT_LIMITS.notesChars)
    return { destination, clipped: notes !== remainder, request: { ...identity, key, basisDate: date,
      input: normalizeTaskInput({ title, notes, dueDate: due ?? '' }) } }
  }
  if (destination === 'collections') {
    const instructions = clip(text, COLLECTION_TEXT_LIMITS.instructions, true)
    return { destination, clipped: instructions !== text, request: { ...identity, id: key, origin: 'message', basisDate: date,
      title: clip(first, COLLECTION_TEXT_LIMITS.title, true), instructions, ...(due && due >= date ? { dueDate: due } : {}) } }
  }
  const draft = buildAssistantCalendarDraft({
    title: clip(text === first && fields?.title ? fields.title : first, 100, true),
    date: fields?.date ?? date, allDay: fields?.allDay ?? false, location: fields?.location,
    startTime: fields?.startTime ?? null, endTime: fields?.endTime ?? null,
  }, member, date)
  draft.description = clip(text, 2000, true)
  // 날짜를 찾지 못한 경우 편집기에서 시작일과 종료일을 직접 입력하도록 비운다.
  return { destination, clipped: draft.description !== text, request: { ...identity, id: key, draft,
    origin: 'message', needsDate: !fields?.date, clipped: draft.description !== text } }
}
