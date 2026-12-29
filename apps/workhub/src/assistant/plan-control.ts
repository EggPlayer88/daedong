import { isCalendarSpace, validWorkspaceText } from './workspace-commands'
import { appendGoalDraft, parseWorkspacePlan, type WorkspacePlan } from './workspace-plan'
import type { WorkspaceOperationReceipt } from './workspace-operations'
import type { WorkflowResult } from '../app/workflow-results'
import type { LinkedFields, NoticeTime } from './linked-requests'

export type WorkspacePlanControl =
  | { kind: 'next' }
  | { kind: 'show' }
  | { kind: 'restore' }
  | { kind: 'dismiss' }
  | { kind: 'choose'; number: number }
export type WorkspacePlanOutcome =
  | { kind: 'opened' }
  | { kind: 'confirmed'; sourceDate?: string; noticeTime?: NoticeTime; receipt: Pick<WorkspaceOperationReceipt, 'kind' | 'key' | 'id' | 'title' | 'version'> | { kind: 'taskCreate'; key: string; id: string; title: string; version: number } }
  | { kind: 'recorded'; results: WorkflowResult[] }
export interface SavedWorkspacePlan {
  instanceId?: string
  plan: WorkspacePlan
  scope: string
  selectedId?: string
  outcomes?: Record<string, WorkspacePlanOutcome>
}

// 날짜·제목을 고친 뒤에는 전달된 최종 값으로 명시적인 연결 표현만 다시 해석한다.
export function replayWorkspacePlan(saved: SavedWorkspacePlan) {
  const confirmed = new Map<string, LinkedFields>()
  for (const [id, outcome] of Object.entries(saved.outcomes ?? {})) {
    if (outcome?.kind === 'confirmed')
      confirmed.set(id, { title: outcome.receipt.title, date: outcome.sourceDate, noticeTime: outcome.noticeTime })
  }
  let plan = parseWorkspacePlan(saved.plan.prompt, saved.plan.basisDate, confirmed)
  if (plan?.kind !== 'plan' || !plan.goal) return plan
  // 보관한 본문을 명령으로 신뢰하지 않고 직접 추가했던 업무 종류와 표준 초안만 복원한다.
  for (const added of saved.plan.steps.filter(item => item?.addedDraft)) {
    const kind = added.command?.kind
    if (kind !== 'collectionDraft' && kind !== 'messageDraft') return null
    plan = appendGoalDraft(plan, kind) ?? null
    if (!plan) return null
  }
  return plan
}

export function hasWorkspacePlanResult(outcome?: WorkspacePlanOutcome): boolean {
  return outcome?.kind === 'confirmed' || outcome?.kind === 'recorded'
}

const ordinalNumbers: Record<string, number> = { 첫: 1, 첫째: 1, 두: 2, 둘째: 2, 세: 3, 셋째: 3, 네: 4, 넷째: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 }
const prepare = '(?:\\s*(?:으로|로))?(?:\\s*(?:선택해\\s*줘|선택해\\s*주세요|준비해\\s*줘|준비해\\s*주세요|진행해\\s*줘|진행해\\s*주세요|넘어가\\s*줘|넘어가\\s*주세요))?'

// 목록 조작만 분류한다. 일반 질문·인용·부정문이나 업무 본문은 실행 지시로 해석하지 않는다.
export function parseWorkspacePlanControl(prompt: string): WorkspacePlanControl | null {
  if (typeof prompt !== 'string' || !validWorkspaceText(prompt)) return null
  const text = prompt.trim().replace(/[.!?。！？]+$/, '').trim()
  if (new RegExp(`^다음\\s*(?:업무|단계)${prepare}$`).test(text)) return { kind: 'next' }
  const numbered = new RegExp(`^(\\d+)\\s*(?:번(?:째)?(?:\\s*단계)?|단계)${prepare}$`).exec(text)
  if (numbered) return { kind: 'choose', number: Number(numbered[1]) }
  const ordinal = new RegExp(`^(첫|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*번째(?:\\s*(?:단계|업무))?${prepare}$`).exec(text)
    ?? new RegExp(`^(첫째|둘째|셋째|넷째)(?:\\s*(?:단계|업무))?${prepare}$`).exec(text)
  if (ordinal) return { kind: 'choose', number: ordinalNumbers[ordinal[1]] }
  if (/^(?:업무|단계)\s*목록(?:\s*(?:보여\s*줘|보여\s*주세요|확인|확인해\s*줘|확인해\s*주세요))?$/.test(text)) return { kind: 'show' }
  if (/^(?:전체\s*요청|원문)\s*(?:다시\s*)?(?:검토|복원)(?:해\s*(?:줘|주세요))?$/.test(text)) return { kind: 'restore' }
  if (/^(?:업무|단계)\s*목록\s*(?:닫아\s*줘|닫아\s*주세요|닫기)$/.test(text)) return { kind: 'dismiss' }
  return null
}

export function nextWorkspacePlanStep(saved: SavedWorkspacePlan) {
  const index = saved.plan.steps.findIndex(step => step.id === saved.selectedId)
  if (saved.selectedId && index < 0) return undefined
  return saved.plan.steps.slice(index + 1).find(step => !hasWorkspacePlanResult(saved.outcomes?.[step.id]))
}

// 선택/화면 열기는 서버 완료가 아니다. 확인된 개인 업무의 접수증 요약만 별도로 기록한다.
export function recordWorkspacePlanOutcome(saved: SavedWorkspacePlan | undefined, prompt: string,
  kind: 'opened' | 'confirmed', scope: string, date: string, receipt?: WorkspaceOperationReceipt): SavedWorkspacePlan | undefined {
  if (!saved || saved.scope !== scope || !saved.plan || saved.plan.basisDate !== date || !Array.isArray(saved.plan.steps)) return saved
  const step = saved.plan.steps.find(item => item.id === saved.selectedId)
  if (!step || step.prompt !== prompt || hasWorkspacePlanResult(saved.outcomes?.[step.id])) return saved
  let outcome: WorkspacePlanOutcome
  if (kind === 'opened') outcome = { kind }
  else {
    if (!receipt || !((step.command.kind === 'task' && receipt.kind === 'taskCreate') ||
      (step.command.kind === 'taskChange' && receipt.kind === 'taskChange') ||
      (step.command.kind === 'calendar' && receipt.kind === 'calendarCreate')) ||
      typeof receipt.key !== 'string' || !receipt.key.trim() || typeof receipt.id !== 'string' || !receipt.id.trim() ||
      typeof receipt.title !== 'string' || !receipt.title.trim() || !Number.isSafeInteger(receipt.version) || receipt.version < 1) return saved
    const { kind: receiptKind, key, id, title, version } = receipt
    const next = saved.plan.steps[saved.plan.steps.indexOf(step) + 1]
    const sourceDate = !next?.fromPrevious ? undefined : receipt.kind === 'calendarCreate' ? receipt.result?.startDate
      : receipt.kind === 'taskCreate' ? receipt.result?.dueDate : undefined
    // 요청한 회의 안내에만 확정 시각과 정해진 장소를 전달한다. 일정의 설명·공개 범위·참석자는 제외한다.
    const event = next?.scheduleNotice && receipt.kind === 'calendarCreate' ? receipt.result : undefined
    const noticeTime = event && sourceDate && sourceDate === event.endDate &&
      (!event.location || isCalendarSpace(event.location)) && event.title === title && event.status !== 'cancelled'
      ? { allDay: event.allDay, startTime: event.startTime, endTime: event.endTime, location: event.location } : undefined
    outcome = { kind, receipt: { kind: receiptKind, key, id, title, version },
      ...(sourceDate ? { sourceDate } : {}), ...(noticeTime ? { noticeTime } : {}) }
  }
  const updated = { ...saved, outcomes: { ...saved.outcomes, [step.id]: outcome } }
  if (kind === 'confirmed' && saved.plan.steps.some(row => row.fromPrevious)) {
    const replay = replayWorkspacePlan(updated)
    // 이미 열었거나 저장한 업무는 어떤 경우에도 다시 쓰지 않는다.
    if (replay?.kind === 'plan' && replay.steps.length === saved.plan.steps.length &&
        replay.steps.every((row, index) => row.id === saved.plan.steps[index].id &&
          row.command.kind === saved.plan.steps[index].command.kind &&
          (!updated.outcomes[row.id] || row.prompt === saved.plan.steps[index].prompt))) {
      updated.plan = replay
    }
  }
  return updated
}
