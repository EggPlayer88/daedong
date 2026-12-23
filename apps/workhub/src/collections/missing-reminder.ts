import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import type { MessagingServer, Recipient } from '../messaging/contracts'
import { parseDraftRecipients } from '../messaging/draft-recipients'
import type { CollectionRequest } from '../workflows/types'
import { operationsState, type CollectionOperationsState } from './operations'

export interface MissingReminder {
  schoolId: string
  managerId: string
  requestId: string
  version: number
  dueDate: string
  units: { id: string; memberId: string; version: number }[]
}
export interface ReminderBridge {
  messaging: Pick<MessagingServer, 'readiness' | 'recipients'>
  open: (draft: { body: string; recipients: Recipient[]; reminder: MissingReminder }) => boolean
}

// 기한 변경 등 운영 판은 수합 원본의 판과 별개다. 보완 요청·공동 작성자·본인은 제외한다.
export function missingReminder(request: CollectionRequest, data: CollectionOperationsState | undefined,
  member: Membership, date: string): MissingReminder | undefined {
  if (!data || !request || request.status !== 'published' || typeof request.title !== 'string' || !request.title.trim() ||
      request.schoolId !== member.schoolId || request.managerMemberId !== member.id || !activeAt(member, date)) return
  try {
    const state = operationsState(data, request.id)
    if (!state.canManage || state.phase !== 'open' || state.dueDate !== request.dueDate) return
    const units = state.units.filter(unit => unit.state === 'missing' && unit.responsibleMemberId !== member.id)
      .map(unit => ({ id: unit.id, memberId: unit.responsibleMemberId, version: unit.version }))
    if (units.length) return { schoolId: member.schoolId, managerId: member.id, requestId: request.id,
      version: state.version, dueDate: state.dueDate, units }
  } catch { /* 조회가 불완전하면 기존 운영 화면만 유지한다. */ }
}

export function reminderText(title: string, dueDate: string, date: string): string {
  const deadline = dueDate < date ? '제출 기한(' + dueDate + ')이 지났습니다. 확인 후 제출해 주세요.'
    : dueDate + '까지 제출해 주세요.'
  return '「' + title.trim() + '」 제출 안내입니다.\n' + deadline + '\n자료 수합에서 제출하실 수 있습니다.'
}

// 한 사람이 여러 단위를 맡아도 한 번만 선택한다. 바뀐 명단은 이름으로 추정하지 않는다.
export async function reminderPeople(server: ReminderBridge['messaging'], member: Membership, reminder: MissingReminder,
  current: () => boolean) {
  const ready = await server.readiness(member.id)
  if (!current() || !ready.available || !ready.limits || !ready.limits.recipients) return
  const needed = new Set(reminder.units.map(unit => unit.memberId))
  const matched: Recipient[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  while (needed.size) {
    const page = await server.recipients(member.id, '', cursor)
    if (!current()) return
    const recipients = parseDraftRecipients(page.items, member)
    if (!recipients) return
    for (const person of recipients) if (needed.delete(person.memberId)) matched.push(person)
    if (!page.nextCursor || seen.has(page.nextCursor) || !page.items.length) break
    cursor = page.nextCursor
    seen.add(cursor)
  }
  return { matched, missing: needed.size, limit: ready.limits.recipients }
}

// 수신자나 단위가 누락·추가·교체됐거나 이미 제출했으면 일부 전송하지 않고 전부 멈춘다.
export function matchesReminder(reminder: MissingReminder, member: Membership, date: string, ids: string[],
  raw: CollectionOperationsState): boolean {
  try {
    if (reminder.schoolId !== member.schoolId || reminder.managerId !== member.id || !activeAt(member, date)) return false
    const state = operationsState(raw, reminder.requestId)
    if (!state.canManage || state.phase !== 'open' || state.version !== reminder.version ||
        state.dueDate !== reminder.dueDate || !ids.length || ids.includes(member.id)) return false
    const targets = new Set(ids), units = new Map(reminder.units.map(unit => [unit.id, unit]))
    const expected = new Set(reminder.units.map(unit => unit.memberId))
    if (targets.size !== ids.length || targets.size !== expected.size || ids.some(id => !expected.has(id)) ||
        !units.size || units.size !== reminder.units.length) return false
    for (const unit of state.units) {
      if (unit.state !== 'missing' || !targets.has(unit.responsibleMemberId)) continue
      const prior = units.get(unit.id)
      if (!prior || unit.responsibleMemberId !== prior.memberId || unit.version !== prior.version) return false
      units.delete(unit.id)
    }
    return units.size === 0
  } catch { return false }
}
