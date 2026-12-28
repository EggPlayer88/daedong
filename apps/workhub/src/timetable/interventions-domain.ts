import { canonical, exact, identifier, isoDate, ServiceError, text, validateLocalInput, version } from '../services/service-values'
import type { OperationLesson, OperationLessonChange, OperationTeacher, RequestAction, RequestState } from './operations-contracts'
import type { InterventionInput, InterventionCommand, InterventionPreview, InterventionReceipt, InterventionRequest, InterventionsView, InterventionCloseResult, InterventionSource, InterventionsReadiness, InterventionsSummary } from './interventions-contracts'
import { INTERVENTIONS_LIMITS } from './interventions-contracts'
import limits from './operations-api-limits.json'

export const interventionLabels = { substitute: '대강', cancel: '휴강', makeup: '보강', reopen: '휴업 취소', replace_course:'교과 보강' } as const
export const interventionActionLabels: Record<RequestAction, string> = { accept: '수락', reject: '반려', withdraw: '철회', approve: '최종 승인', rejectApproval: '승인 반려' }
export const interventionStateLabels: Record<RequestState, string> = { awaiting_consent: '교사 동의 대기', awaiting_approval: '담당자 승인 대기', applied: '반영 완료', rejected: '반려', withdrawn: '철회', expired: '기한 만료', stale: '수업 변경으로 재확인 필요' }
function fail(): never { throw new ServiceError('INVALID_RESPONSE') }
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)
const rows = (v: unknown, max: number): unknown[] => Array.isArray(v) && v.length <= max ? v : fail()
const unique = <T>(v: T[]): T[] => new Set(v).size === v.length ? v : fail()
const choice = <T extends string>(v: unknown, allowed: readonly T[]): T => allowed.includes(v as T) ? v as T : fail()
const bool = (v: unknown): boolean => typeof v === 'boolean' ? v : fail()
const count = (v: unknown): number => Number.isSafeInteger(v) && (v as number) >= 0 ? v as number : fail()
const hash = (v: unknown): string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) ? v : fail()
const stateValues: RequestState[] = ['awaiting_consent', 'awaiting_approval', 'applied', 'rejected', 'withdrawn', 'expired', 'stale']
const actionValues: RequestAction[] = ['accept', 'reject', 'withdraw', 'approve', 'rejectApproval']
const activeStates = ['awaiting_consent', 'awaiting_approval']
export type InterventionRequestFilter = 'all' | 'mine' | 'pending' | 'finished'
/** 표시 시점에 만료됐더라도 서버 원문을 바꾸거나 임의로 완료 처리하지 않는다. */
export function interventionDisplayState(row: InterventionRequest, now = Date.now()): RequestState {
  return activeStates.includes(row.state) && Date.parse(row.expiresAt) <= now ? 'expired' : row.state
}
export function interventionNeedsMyAction(row: InterventionRequest, now = Date.now()): boolean {
  return activeStates.includes(interventionDisplayState(row, now)) && row.actions.some(action => ['accept', 'reject', 'approve', 'rejectApproval'].includes(action))
}
export function selectInterventionRequests(list: InterventionRequest[], options: { query: string; filter: InterventionRequestFilter; kind?: InterventionInput['kind'] }, now = Date.now()): InterventionRequest[] {
  const words = options.query.trim().toLocaleLowerCase('ko-KR').split(/\s+/).filter(Boolean)
  return list.filter(row => {
    const state = interventionDisplayState(row, now), active = activeStates.includes(state)
    if (options.kind && row.kind !== options.kind || options.filter === 'mine' && !interventionNeedsMyAction(row, now) ||
        options.filter === 'pending' && !active || options.filter === 'finished' && active) return false
    const search = [row.id, row.reason, row.requester.name, interventionLabels[row.kind], interventionStateLabels[state],
      ...row.participants.map(person => person.name), ...row.changes.flatMap(change => [change.after.label, ...change.after.groupNames])].join(' ').toLocaleLowerCase('ko-KR')
    return words.every(word => search.includes(word))
  }).sort((a, b) => Number(interventionNeedsMyAction(b, now)) - Number(interventionNeedsMyAction(a, now)) ||
    Number(activeStates.includes(interventionDisplayState(b, now))) - Number(activeStates.includes(interventionDisplayState(a, now))) ||
    b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id, 'en'))
}
/** 같은 대상·변경을 새 번호로 또 보내지 않는다. 사유 문구만 달라도 같은 변경이다. */
export function duplicateInterventionRequests(input: InterventionInput, list: InterventionRequest[], now = Date.now()): InterventionRequest[] {
  const meaning = (value: InterventionInput) => { const { reason: _reason, ...rest } = value; return canonical(rest) }
  return list.filter(row => {
    if (row.state === 'applied' && input.kind === 'makeup' && row.input.kind === 'makeup' && row.input.lessonId === input.lessonId) return true
    return activeStates.includes(interventionDisplayState(row, now)) && meaning(row.input) === meaning(input)
  })
}
// 날짜의 경계는 브라우저의 시간대나 교환 전 날짜가 아니라 실제 휴강한 수업의 학교 시간대를 따른다.
function makeupDateProblem(zone: string, original: string, start: number, end: number): string | null {
  if (![Date.parse(original), start, end].every(Number.isFinite) || end <= start) return '보강 시각을 다시 확인해 주세요.'
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const first = formatter.format(start)
  if (first < formatter.format(Date.parse(original))) return '보강은 교환을 반영한 실제 휴강일 당일부터 가능합니다.'
  return first !== formatter.format(end - 1) ? '보강은 학교 시간대의 같은 날 안에 끝나도록 입력해 주세요.' : null
}
/** 권한 판단은 서버에 맡기고 날짜·길이·현재 대상처럼 화면에서 확실한 실수만 안내한다. */
export function interventionInputProblem(input: InterventionInput, source: InterventionsView, now = Date.now()): string | null {
  if (input.kind === 'reopen') {
    const closure = source.closures.find(row => row.id === input.schoolDayChangeId)
    return !closure || closure.reopened ? '현재 휴업 기록을 다시 선택해 주세요.' : null
  }
  const lesson = source.lessons.find(row => row.id === input.lessonId)
  if (!lesson || lesson.version !== input.expectedVersion) return '수업의 현재 판을 다시 확인해 주세요.'
  if (lesson.state !== (input.kind === 'makeup' ? 'cancelled' : 'scheduled')) return '선택한 수업의 상태가 바뀌었습니다. 대상 수업을 다시 선택해 주세요.'
  if (input.kind === 'substitute') {
    if (!source.teachers.some(row => row.id === input.substituteTeacherId)) return '현재 학교의 대강 교사를 선택해 주세요.'
    if (lesson.teachers.some(row => row.id === input.substituteTeacherId)) return '현재 담당 교사와 다른 대강 교사를 선택해 주세요.'
    if (lesson.teachers.length > 1 ? !lesson.teachers.some(t => t.id === input.replacedTeacherId) : !!input.replacedTeacherId)
      return '공동수업에서 교체할 교사 한 명을 다시 선택해 주세요.'
    if (/창체|창의적체험활동|[(]창[)]|자율(·자치)?활동|동아리활동|봉사활동|진로활동/.test(lesson.label.replace(/\s/g, ''))) return '창체는 담임 배정을 유지해야 합니다. 담임이 참여하는 수업으로 다시 조정해 주세요.'
  }
  if (input.kind !== 'makeup') return Date.parse(lesson.time.startsAt) <= now ? '이미 시작한 수업은 변경할 수 없습니다.' : null
  const start = Date.parse(input.target.startsAt), end = Date.parse(input.target.endsAt)
  if (start <= now) return '보강 시작 시각을 현재 시각 이후로 선택해 주세요.'
  if (end - start !== Date.parse(lesson.time.endsAt) - Date.parse(lesson.time.startsAt)) return '보강 길이를 원수업과 같게 맞춰 주세요.'
  return makeupDateProblem(source.timeZone, lesson.time.startsAt, start, end)
}
function response<T>(read: () => T): T { try { return read() } catch { return fail() } }
export function interventionTimestamp(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString() !== v) fail()
  return v
}
function time(v: unknown) {
  exact(v, ['startsAt', 'endsAt'])
  const startsAt = interventionTimestamp(v.startsAt), endsAt = interventionTimestamp(v.endsAt)
  if (!startsAt.endsWith('.000Z') || !endsAt.endsWith('.000Z') || startsAt >= endsAt || Date.parse(endsAt) - Date.parse(startsAt) > limits.lessonMinutes * 60000) fail()
  return { startsAt, endsAt }
}
function teacher(v: unknown): OperationTeacher { exact(v, ['id', 'name']); return { id: identifier(v.id), name: text(v.name, limits.title, true) } }
function teachers(v: unknown) { const list = rows(v, limits.teachers).map(teacher); unique(list.map(row => row.id)); return list }
export function parseInterventionLesson(v: unknown): OperationLesson {
  return response(() => {
    exact(v, ['id', 'version', 'label', 'time', 'teachers', 'groupNames', 'roomNames', 'state', 'canRequest', 'allowedTargets'])
    const names = (value: unknown) => rows(value, limits.namesPerLesson).map(item => text(item, limits.title, true))
    const value: OperationLesson = { id: identifier(v.id), version: version(v.version), label: text(v.label, limits.title, true), time: time(v.time), teachers: teachers(v.teachers), groupNames: names(v.groupNames), roomNames: names(v.roomNames), state: choice(v.state, ['scheduled', 'performed', 'cancelled']), canRequest: bool(v.canRequest), allowedTargets: rows(v.allowedTargets, limits.targets).map(time) }
    if (!value.teachers.length || !value.groupNames.length || value.canRequest && value.state !== 'scheduled') fail()
    unique(value.allowedTargets.map(canonical)); return value
  })
}
export function interventionInput(raw: unknown): InterventionInput {
  return validateLocalInput(() => {
    if (!raw || typeof raw !== 'object' || !('kind' in raw)) fail()
    const value = raw as Record<string, unknown>
    const kind = choice(value.kind, ['substitute', 'cancel', 'makeup', 'reopen', 'replace_course'])
    if (kind === 'replace_course') {
      exact(value,['kind','lessonId','expectedVersion','reason','courseId','teacherId','roomIds','pick'])
      exact(value.pick,['className','date','period','from','to'])
      const { className, date, period, from, to }=value.pick
      const rooms=unique(rows(value.roomIds,limits.namesPerLesson).map(identifier))
      if (!rooms.length || !same(rooms,[...rooms].sort()) || typeof className!=='string' ||
          !/^[1-9]\d?-[1-9]\d?$/.test(className) || version(period)>20 || from===to) fail()
      return {kind,lessonId:identifier(value.lessonId),expectedVersion:version(value.expectedVersion),
        reason:text(value.reason,limits.reason,true),courseId:identifier(value.courseId),teacherId:identifier(value.teacherId),
        roomIds:rooms,pick:{className,date:isoDate(date),period:version(period),from:text(from,100,true),to:text(to,100,true)}}
    }
    if (kind === 'reopen') { exact(value, ['kind', 'schoolDayChangeId', 'reason']); return { kind, schoolDayChangeId: identifier(value.schoolDayChangeId), reason: text(value.reason, limits.reason, true) } }
    exact(value, ['kind', 'lessonId', 'expectedVersion', 'reason', ...(kind === 'substitute' ? ['substituteTeacherId', ...('replacedTeacherId' in value ? ['replacedTeacherId'] : [])] : kind === 'makeup' ? ['target'] : [])])
    const base = { lessonId: identifier(value.lessonId), expectedVersion: version(value.expectedVersion), reason: text(value.reason, limits.reason, true) }
    if (kind === 'substitute') return { kind, ...base, substituteTeacherId: identifier(value.substituteTeacherId),
      ...('replacedTeacherId' in value ? { replacedTeacherId: identifier(value.replacedTeacherId) } : {}) }
    if (kind === 'makeup') return { kind, ...base, target: time(value.target) }
    return { kind, ...base }
  })
}
function changes(raw: unknown): OperationLessonChange[] {
  const list = rows(raw, INTERVENTIONS_LIMITS.reopenedLessons).map(v => {
    exact(v, ['before', 'after'])
    const before = v.before === null ? null : parseInterventionLesson(v.before), after = parseInterventionLesson(v.after)
    if (before ? before.id !== after.id || before.version + 1 !== after.version || before.state === 'performed' : after.version !== 1) fail()
    if (after.state === 'performed') fail()
    return { before, after }
  })
  unique(list.map(row => row.after.id)); return list
}
function lessonIdentity(v: OperationLesson) { return { label: v.label, groupNames: v.groupNames, roomNames: v.roomNames } }
function lessonSnapshot(v: OperationLesson) { const { canRequest: _canRequest, allowedTargets: _targets, ...snapshot } = v; return snapshot }
function checkMeaning(input: InterventionInput, list: OperationLessonChange[], source?: InterventionsView) {
  if (!list.length) return
  if (input.kind !== 'reopen' && list.length !== 1) fail()
  for (const { before, after } of list) {
    if (before && input.kind !== 'replace_course' && !same(lessonIdentity(before), lessonIdentity(after))) fail()
    if (input.kind === 'makeup') {
      if (before || after.id === input.lessonId || after.state !== 'scheduled' || !same(after.time, input.target)) fail()
      const original = source?.lessons.find(row => row.id === input.lessonId)
      if (source && (!original || original.state !== 'cancelled' || original.version !== input.expectedVersion || !same(lessonIdentity(original), lessonIdentity(after)) || !same(original.teachers, after.teachers) || seconds(original) !== seconds(after)
          || makeupDateProblem(source.timeZone, original.time.startsAt, Date.parse(after.time.startsAt), Date.parse(after.time.endsAt)))) fail()
    } else {
      if (!before) fail()
      if (input.kind !== 'reopen' && (before.id !== input.lessonId || before.version !== input.expectedVersion)) fail()
      if (!same(before.time, after.time)) fail()
      if (input.kind === 'replace_course') {
        if (before.state!=='scheduled'||after.state!=='scheduled'||before.groupNames.length!==1||
            !same(before.groupNames,after.groupNames)||after.label===before.label||
            after.teachers.length!==1||after.teachers[0].id!==input.teacherId||after.roomNames.length!==input.roomIds.length) fail()
      }
      if (input.kind === 'substitute') {
        if (before.state !== 'scheduled' || after.state !== 'scheduled' || before.teachers.some(t => t.id === input.substituteTeacherId)) fail()
        const removed = input.replacedTeacherId
        if (removed) {
          if (before.teachers.length < 2 || !before.teachers.some(t => t.id === removed)) fail()
        } else if (source && before.teachers.length !== 1) fail()
        // 예전 일괄 대강 이력은 읽을 수 있지만 새 미리보기는 선택한 담당 한 명만 바꾼다.
        const retained = removed ? before.teachers.filter(t => t.id !== removed) : []
        if (after.teachers.length !== retained.length + 1 || !after.teachers.some(t => t.id === input.substituteTeacherId)
            || retained.some(t => !after.teachers.some(a => a.id === t.id && a.name === t.name))) fail()
      }
      if (input.kind === 'cancel' && (before.state !== 'scheduled' || after.state !== 'cancelled' || !same(before.teachers, after.teachers))) fail()
      if (input.kind === 'reopen' && (before.state !== 'cancelled' || after.state !== 'scheduled' || !same(before.teachers, after.teachers))) fail()
      if (source) {
        const original = source.lessons.find(row => row.id === before.id)
        if (!original || !same(lessonSnapshot(original), lessonSnapshot(before))) fail()
      }
    }
  }
  if (source && input.kind === 'reopen') {
    const closure = source.closures.find(row => row.id === input.schoolDayChangeId)
    if (!closure || closure.reopened || !same([...closure.lessonIds].sort(), list.map(row => row.after.id).sort())) fail()
  }
}
const seconds = (lesson: OperationLesson) => (Date.parse(lesson.time.endsAt) - Date.parse(lesson.time.startsAt)) / 1000
function participantSet(changed: OperationLessonChange[]) {
  const found = new Map<string, OperationTeacher>()
  for (const row of changed) for (const item of [...(row.before?.teachers ?? []), ...row.after.teachers]) {
    if (found.has(item.id) && found.get(item.id)!.name !== item.name) fail()
    found.set(item.id, item)
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'))
}
function sameParticipants(actual: OperationTeacher[], changed: OperationLessonChange[]) {
  if (!same([...actual].sort((a, b) => a.id.localeCompare(b.id, 'en')), participantSet(changed))) fail()
}
export function parseInterventionPreview(raw: unknown, input: InterventionInput, source: InterventionsView, now = Date.now()): InterventionPreview {
  return response(() => {
    exact(raw, ['previewId', 'previewHash', 'createdAt', 'expiresAt', 'input', 'complete', 'changes', 'participants', 'blockers', 'hours'])
    if (!same(interventionInput(raw.input), input) || raw.complete !== true) fail()
    const createdAt = interventionTimestamp(raw.createdAt), expiresAt = interventionTimestamp(raw.expiresAt)
    if (Date.parse(createdAt) > now + limits.clockSkewMs || Date.parse(expiresAt) <= now || createdAt >= expiresAt || Date.parse(expiresAt) - Date.parse(createdAt) > limits.previewLifetimeMs) fail()
    const changed = changes(raw.changes), participants = teachers(raw.participants)
    checkMeaning(input, changed, source); sameParticipants(participants, changed)
    const blockers = rows(raw.blockers, limits.blockers).map(value => {
      exact(value, ['code', 'message', 'lessonIds'])
      if (typeof value.code !== 'string' || !/^[A-Z][A-Z0-9_]{0,99}$/.test(value.code)) fail()
      return { code: value.code, message: text(value.message, limits.message, true), lessonIds: unique(rows(value.lessonIds, INTERVENTIONS_LIMITS.reopenedLessons).map(identifier)) }
    })
    if (!changed.length && !blockers.length) fail()
    exact(raw.hours, ['removedSeconds', 'addedSeconds'])
    const hours = { removedSeconds: count(raw.hours.removedSeconds), addedSeconds: count(raw.hours.addedSeconds) }
    const expected = {
      removedSeconds: changed.reduce((n, row) => n + (row.before?.state === 'scheduled' && row.after.state === 'cancelled' ? seconds(row.before) : 0), 0),
      addedSeconds: changed.reduce((n, row) => n + ((!row.before || row.before.state === 'cancelled') && row.after.state === 'scheduled' ? seconds(row.after) : 0), 0),
    }
    if (!same(hours, expected)) fail()
    return { previewId: identifier(raw.previewId), previewHash: hash(raw.previewHash), createdAt, expiresAt, input, complete: true, changes: changed, participants, blockers, hours }
  })
}
function request(raw: unknown, memberId: string, asOf: string): InterventionRequest {
  exact(raw, ['id', 'version', 'proposalHash', 'state', 'kind', 'input', 'requester', 'requesterIsViewer', 'createdAt', 'expiresAt', 'reason', 'changes', 'participants', 'actions'])
  const input = interventionInput(raw.input), state = choice(raw.state, stateValues), changed = changes(raw.changes)
  if (raw.kind !== input.kind || raw.reason !== input.reason || !changed.length) fail()
  checkMeaning(input, changed)
  const createdAt = interventionTimestamp(raw.createdAt), expiresAt = interventionTimestamp(raw.expiresAt)
  if (createdAt > asOf || createdAt >= expiresAt || activeStates.includes(state) && expiresAt <= asOf || state === 'expired' && expiresAt > asOf) fail()
  const requester = teacher(raw.requester), requesterIsViewer = bool(raw.requesterIsViewer)
  if (requesterIsViewer !== (requester.id === memberId)) fail()
  const participants = rows(raw.participants, limits.teachers).map(value => {
    exact(value, ['id', 'name', 'response', 'respondedAt'])
    const row = { ...teacher({ id: value.id, name: value.name }), response: choice(value.response, ['pending', 'accepted', 'rejected']), respondedAt: value.respondedAt === null ? null : interventionTimestamp(value.respondedAt) }
    if ((row.response === 'pending') !== (row.respondedAt === null) || row.respondedAt && (row.respondedAt < createdAt || row.respondedAt > asOf || row.respondedAt >= expiresAt)) fail()
    return row
  })
  unique(participants.map(row => row.id)); sameParticipants(participants.map(({ id, name }) => ({ id, name })), changed)
  const all = participants.length > 0 && participants.every(row => row.response === 'accepted')
  if (['applied', 'awaiting_approval'].includes(state) && !all || state === 'awaiting_consent' && (all || participants.some(row => row.response === 'rejected'))) fail()
  const actions = unique(rows(raw.actions, actionValues.length).map(value => choice(value, actionValues)))
  for (const action of actions) {
    if (!activeStates.includes(state)) fail()
    if (['accept', 'reject'].includes(action) && (state !== 'awaiting_consent' || !participants.some(row => row.id === memberId && row.response === 'pending'))) fail()
    if (action === 'withdraw' && !requesterIsViewer) fail()
    if (['approve', 'rejectApproval'].includes(action) && (state !== 'awaiting_approval' || !all || requesterIsViewer || participants.some(row => row.id === memberId))) fail()
  }
  if (input.kind === 'substitute' && !input.replacedTeacherId && (changed[0]?.before?.teachers.length ?? 0) > 1) {
    // 구판 요청은 철회·반려만 가능하다.
    for (const key of ['accept', 'approve'] as const) if (actions.includes(key)) actions.splice(actions.indexOf(key), 1)
  }
  return { id: identifier(raw.id), version: version(raw.version), proposalHash: hash(raw.proposalHash), state, kind: input.kind, input, requester, requesterIsViewer, createdAt, expiresAt, reason: input.reason, changes: changed, participants, actions }
}
export function interventionRange(from: unknown, until: unknown) {
  return validateLocalInput(() => {
    const first = isoDate(from), last = isoDate(until), days = (Date.parse(last) - Date.parse(first)) / 86400000
    if (days < 1 || days > limits.listDays) fail()
    return { from: first, until: last }
  })
}
export function parseInterventionsView(raw: unknown, memberId: string, from: string, until: string, now = Date.now()): InterventionsView {
  return response(() => {
    exact(raw, ['asOf', 'timeZone', 'from', 'until', 'lessons', 'teachers', 'closures', 'requests'])
    if (raw.from !== from || raw.until !== until) fail()
    const asOf = interventionTimestamp(raw.asOf), timeZone = text(raw.timeZone, 100, true)
    if (Date.parse(asOf) > now + limits.clockSkewMs) fail()
    new Intl.DateTimeFormat('en', { timeZone })
    const lessons = rows(raw.lessons, limits.lessons).map(parseInterventionLesson), people = teachers(raw.teachers)
    unique(lessons.map(row => row.id))
    const closures = rows(raw.closures, limits.changes).map(value => {
      exact(value, ['id', 'date', 'reason', 'lessonIds', 'reopened'])
      const day = isoDate(value.date), lessonIds = unique(rows(value.lessonIds, INTERVENTIONS_LIMITS.reopenedLessons).map(identifier))
      if (day < from || day >= until || !lessonIds.length) fail()
      return { id: identifier(value.id), date: day, reason: text(value.reason, limits.reason, true), lessonIds, reopened: bool(value.reopened) }
    })
    unique(closures.map(row => row.id))
    const requests = rows(raw.requests, limits.requests).map(value => request(value, memberId, asOf))
    unique(requests.map(row => row.id))
    return { asOf, timeZone, from, until, lessons, teachers: people, closures, requests }
  })
}
export function interventionCommand(raw: unknown): InterventionCommand {
  return validateLocalInput(() => {
    if (!raw || typeof raw !== 'object' || !('kind' in raw)) fail()
    const value = raw as Record<string, unknown>
    if (value.kind === 'action') {
      exact(value, ['kind', 'requestId', 'expectedVersion', 'proposalHash', 'action'])
      return { kind: 'action', requestId: identifier(value.requestId), expectedVersion: version(value.expectedVersion), proposalHash: hash(value.proposalHash), action: choice(value.action, actionValues) }
    }
    exact(value, ['kind', 'preview']); if (value.kind !== 'submit') fail()
    exact(value.preview, ['previewId', 'previewHash', 'expiresAt', 'input'])
    return { kind: 'submit', preview: { previewId: identifier(value.preview.previewId), previewHash: hash(value.preview.previewHash), expiresAt: interventionTimestamp(value.preview.expiresAt), input: interventionInput(value.preview.input) } }
  })
}
export const interventionSubmit = (preview: InterventionPreview) => interventionCommand({ kind: 'submit', preview: { previewId: preview.previewId, previewHash: preview.previewHash, expiresAt: preview.expiresAt, input: preview.input } })
export function interventionAction(row: InterventionRequest, action: RequestAction) {
  if (!row.actions.includes(action)) throw new ServiceError('INVALID_INPUT')
  return interventionCommand({ kind: 'action', requestId: row.id, expectedVersion: row.version, proposalHash: row.proposalHash, action })
}
export async function interventionHash(value: unknown): Promise<string> { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)))), byte => byte.toString(16).padStart(2, '0')).join('') }
export function parseInterventionReceipt(raw: unknown, command: InterventionCommand, key: string, digest: string, now = Date.now()): InterventionReceipt {
  return response(() => {
    exact(raw, ['requestKey', 'commandHash', 'kind', 'entityId', 'version', 'status', 'recordedAt', 'changedLessons'])
    const status = choice(raw.status, stateValues), savedVersion = version(raw.version), recordedAt = interventionTimestamp(raw.recordedAt)
    if (raw.requestKey !== key || raw.commandHash !== digest || raw.kind !== command.kind || Date.parse(recordedAt) > now + limits.clockSkewMs) fail()
    if (command.kind === 'submit' && (savedVersion !== 1 || !activeStates.includes(status))) fail()
    if (command.kind === 'action') {
      const expected: Record<RequestAction, RequestState[]> = { accept: ['awaiting_consent', 'awaiting_approval'], reject: ['rejected'], withdraw: ['withdrawn'], approve: ['applied', 'stale', 'expired'], rejectApproval: ['rejected'] }
      if (raw.entityId !== command.requestId || savedVersion !== command.expectedVersion + 1 || !expected[command.action].includes(status)) fail()
    }
    const changedLessons = rows(raw.changedLessons, INTERVENTIONS_LIMITS.reopenedLessons).map(value => { exact(value, ['id', 'version']); return { id: identifier(value.id), version: version(value.version) } })
    unique(changedLessons.map(row => row.id))
    if ((status === 'applied') !== !!changedLessons.length) fail()
    return { requestKey: key, commandHash: digest, kind: command.kind, entityId: identifier(raw.entityId), version: savedVersion, status, recordedAt, changedLessons }
  })
}
export function parseInterventionClose(raw: unknown, command: InterventionCommand, key: string, digest: string, now = Date.now()): InterventionCloseResult {
  return response(() => {
    exact(raw, ['requestKey', 'commandHash', 'outcome', 'receipt', 'decidedAt'])
    const decidedAt = interventionTimestamp(raw.decidedAt)
    if (raw.requestKey !== key || raw.commandHash !== digest || Date.parse(decidedAt) > now + limits.clockSkewMs) fail()
    if (raw.outcome === 'closed') { if (raw.receipt !== null) fail(); return { requestKey: key, commandHash: digest, decidedAt, outcome: 'closed', receipt: null } }
    if (raw.outcome !== 'applied') fail()
    const receipt = parseInterventionReceipt(raw.receipt, command, key, digest, now)
    if (receipt.recordedAt > decidedAt) fail()
    return { requestKey: key, commandHash: digest, decidedAt, outcome: 'applied', receipt }
  })
}
export function parseInterventionsReadiness(raw: unknown): InterventionsReadiness {
  return response(() => { exact(raw, ['available', 'reason']); if (raw.available === true) { if (raw.reason !== null) fail(); return { available: true, reason: null } } if (raw.available !== false) fail(); return { available: false, reason: choice(raw.reason, ['not_configured', 'not_allowed', 'approvers_missing']) } })
}
export function parseInterventionSource(raw: unknown): InterventionSource {
  return response(() => {
    exact(raw, ['kind', 'requestId', 'schoolDayChangeId', 'date', 'lessonId'])
    const kind = choice(raw.kind, ['intervention', 'exchange', 'school_day']), requestId = raw.requestId === null ? null : identifier(raw.requestId), schoolDayChangeId = raw.schoolDayChangeId === null ? null : identifier(raw.schoolDayChangeId)
    if (kind === 'school_day' ? requestId !== null || schoolDayChangeId === null : requestId === null || schoolDayChangeId !== null) fail()
    return { kind, requestId, schoolDayChangeId, date: isoDate(raw.date), lessonId: raw.lessonId === null ? null : identifier(raw.lessonId) }
  })
}
export function parseInterventionsSummary(raw: unknown, now = Date.now()): InterventionsSummary {
  return response(() => {
    exact(raw, ['asOf', 'pendingConsent', 'pendingApproval', 'makeupNeeded', 'items'])
    const asOf = interventionTimestamp(raw.asOf)
    if (Date.parse(asOf) > now + limits.clockSkewMs) fail()
    const pendingConsent = count(raw.pendingConsent), pendingApproval = count(raw.pendingApproval), makeupNeeded = count(raw.makeupNeeded)
    const items = rows(raw.items, INTERVENTIONS_LIMITS.summaryItems).map(value => {
      exact(value, ['id', 'kind', 'label', 'date', 'lessonId', 'requestId'])
      const kind = choice(value.kind, ['consent', 'approval', 'makeup']), lessonId = value.lessonId === null ? null : identifier(value.lessonId), requestId = value.requestId === null ? null : identifier(value.requestId)
      if (kind === 'makeup' ? !lessonId || requestId !== null : !requestId) fail()
      return { id: identifier(value.id), kind, label: text(value.label, limits.title, true), date: isoDate(value.date), lessonId, requestId }
    })
    unique(items.map(row => row.id))
    for (const [kind, total] of [['consent', pendingConsent], ['approval', pendingApproval], ['makeup', makeupNeeded]] as const) if (items.filter(row => row.kind === kind).length > total) fail()
    return { asOf, pendingConsent, pendingApproval, makeupNeeded, items }
  })
}
