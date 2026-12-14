import { createTabCheckpoint } from '../app/tab-checkpoint'

export interface ParticipantAccess { userId:string;schoolId:string;memberId:string;scopes:string[];expiresAt:string;revision:number }

// 일반 참여자는 허용받은 업무의 문자 입력과 기존 재확인 명령만 보관한다.
// 새로고침 복구를 지원하지 않는 시간표 교환·대강과 첨부 원본은 포함하지 않는다.
const groups = [
  { page: 'messages', label: '메시지 초안', drafts: ['messaging-composer'], pending: ['messaging'] },
  { page: 'tasks', label: '할 일 입력', drafts: ['task-editor', 'task-panel'], pending: ['task'] },
  { page: 'calendar', label: '일정 입력', drafts: ['calendar-editor', 'calendar-cancel', 'calendar-panel', 'calendar-browse'], pending: ['calendar', 'calendarLifecycle'] },
  { page: 'collections', label: '수합 초안', drafts: ['collection-editor'], pending: ['collection'] },
] as const

export function participantAccessKey(access: ParticipantAccess) {
  return JSON.stringify([access.userId, access.schoolId, access.memberId, access.revision, access.expiresAt, [...access.scopes].sort()])
}

export function participantCheckpoint(access: ParticipantAccess) {
  const available = groups.filter(group => access.scopes.includes(group.page))
  const checkpoint = createTabCheckpoint(access.userId, undefined, Date.now, {
    partition: 'participant:' + participantAccessKey(access),
    permits: (channel, slot) => available.some(group => group[channel].some(value => value === slot)),
  })
  return {
    checkpoint,
    restoreGroups(slots: readonly string[]) {
      return available.filter(group => group.drafts.some(slot => slots.includes(slot)))
    },
    firstPendingPage(scope: string) {
      const slots = checkpoint.read('pending', scope)
      return available.find(group => group.pending.some(slot => slots.some(item => item.slot === slot)))?.page
    },
  }
}
