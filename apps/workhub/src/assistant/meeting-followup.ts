import type { CalendarEvent, Membership } from '../contracts'
import { canRead } from '../domain'
import { eventResponse } from '../calendar/event-response'
import { parseWorkspacePlan } from './workspace-plan'
import { sequenceTaskInput } from './plan-task-input'

// 다른 학교나 이전 판에서 가져온 제목이 새 업무에 붙지 않도록 열린 원본과 다시 읽은 원본을 비교한다.
export function sameMeeting(opened: CalendarEvent, latest: unknown, member: Membership, members: Membership[], date: string) {
  try {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date) return
    const current = eventResponse(latest, member.schoolId, members)
    if (current.id !== opened.id || current.version !== opened.version || current.updatedAt !== opened.updatedAt ||
        current.schoolId !== opened.schoolId || current.authorMemberId !== opened.authorMemberId ||
        current.status === 'cancelled' || current.status !== opened.status || current.visibility !== opened.visibility ||
        current.title !== opened.title || current.startDate !== opened.startDate || current.endDate !== opened.endDate ||
        !canRead(opened, member, date) || !canRead(current, member, date)) return
    return current
  } catch { return }
}

function linkedPrompt(title: string, start: string, date: string) {
  // 오늘 일정은 이미 끝났을 수 있다. 지난 일정과 마찬가지로 시점을 명시하고 기한은 따로 묻는다.
  const due = start > date ? start : ''
  const taskTitle = due ? title + ' 자료 준비' : start + ' ' + title + ' 후속 업무 정리'
  const collectionTitle = title + (due ? ' 자료' : ' 후속 자료')
  const prompt = '1. 할 일 추가: ' + (due ? due + '까지 ' : '') + taskTitle +
    '\n2. 수합 초안: 제목: ' + collectionTitle + (due ? ', 기한: ' + due : '')

  // 제목 속 단어나 날짜가 별도 요청으로 해석될 여지를 막는다. 수신자와 안내는 늘 비워 둔다.
  const plan = parseWorkspacePlan(prompt, date)
  if (plan?.kind !== 'plan' || plan.steps.length !== 2) return
  const [task, collection] = plan.steps.map(step => step.command)
  if (task.kind !== 'task' || collection.kind !== 'collectionDraft') return
  const input = sequenceTaskInput(task.prompt, date)
  if (input?.title !== taskTitle || input.dueDate !== due || input.notes ||
      collection.title !== collectionTitle || collection.instructions || !collection.firstTurn ||
      collection.firstTurn.names.length || collection.firstTurn.dateIssue ||
      (collection.firstTurn.dueDate ?? '') !== due) return
  return prompt
}

export function meetingFollowup(opened: CalendarEvent, latest: unknown, member: Membership, members: Membership[], date: string) {
  const event = sameMeeting(opened, latest, member, members, date)
  if (!event) return
  // 학교 공개 일정 중 짧고 단순한 제목만 쓴다. 공개 범위가 제한된 일정은 날짜와 일반 제목으로 시작한다.
  const safeTitle = event.visibility === 'school' && /^[가-힣A-Za-z0-9 ·()]+$/u.test(event.title) &&
    !/상담|학생|건강|진료|질환|장애|성적|징계|인사|비밀|개인|민감|보안|비공개|학번|선생님|교사|에게|한테|연락처|전화|\d{4,}|\d+\s*(?:반|번)/.test(event.title)
  const original = safeTitle ? linkedPrompt(event.title, event.startDate, date) : undefined
  return original ?? linkedPrompt('회의', event.startDate, date)
}
