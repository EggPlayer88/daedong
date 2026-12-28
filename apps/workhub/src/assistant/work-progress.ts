import { workflowResultLabel, type WorkflowResult } from '../app/workflow-results'
import { recoveryScope } from '../services/recovery-scope'
import { activeAt } from '../domain'
import type { PageId } from '../modules'
import type { useAssistantWorkspace } from './useAssistantWorkspace'
import { progressReceipts, recordedWorkspacePlanTarget } from './plan-workflow-results'
import { unavailableWorkspaceCommand } from './workspace-availability'
import type { SavedWorkspacePlan } from './plan-control'
import type { WorkspacePlanStep } from './workspace-plan'

export type ProgressModel = ReturnType<typeof useAssistantWorkspace>
export type WorkDraft = { page: PageId; label: string; resume: () => boolean }
export const progressLabels = {
  pending: '결과 미확정', check: '확인 필요', working: '처리 중', editing: '작성 중',
  draft: '초안 저장', ready: '시작 전', opened: '화면 열림', waiting: '대기 중', done: '처리 완료',
}
type Status = keyof typeof progressLabels
type Jump = 'operation' | 'dialogue' | 'proposal' | 'recovery' | 'input' | 'search' | 'results' | 'evidence' | 'plan'
export interface ProgressItem {
  title: string; state: Status; detail?: string; prior?: string[]
  jump?: Jump; open?: string; choose?: string; prepare?: string; resume?: WorkDraft
}

function receiptState(result: WorkflowResult): Status {
  switch (result.kind) {
    case 'collection':
      return ['create', 'update', 'save_draft'].includes(result.action) ? 'draft' : 'done'
    case 'document': return result.action === 'archive' ? 'done' : result.action === 'confirm' ? 'check' : 'draft'
    case 'knowledge': return ['create', 'update', 'import'].includes(result.action) ? 'draft' : 'done'
    case 'transition': return ['awaiting_admin', 'pending'].includes(result.state) ? 'waiting' : 'done'
    case 'cooperation': return ['create', 'accept', 'request_completion', 'retract_completion', 'return_completion'].includes(result.action) ? 'waiting' : 'done'
    case 'record_export': case 'guided': return 'check'
    case 'teaching':
      if (result.action === 'assessment_save' && !result.confirmed) return 'draft'
      return ['activity_import', 'activity_correct'].includes(result.action) ? 'check' : 'done'
    case 'execution': return result.outcome === 'completed' ? 'done' : 'check'
    default: return 'done'
  }
}

function destination(step: WorkspacePlanStep) {
  switch (step.command.kind) {
    case 'messageDraft': return 'messages'
    case 'collectionDraft': return 'collections'
    case 'task': case 'taskChange': return 'tasks'
    case 'calendar': return 'calendar'
    case 'navigate': return step.command.page
  }
}

function stepTitle({ command, label }: WorkspacePlanStep) {
  switch (command.kind) {
    case 'messageDraft': return '메시지'
    case 'collectionDraft': return '자료 수합'
    case 'task': return '할 일 등록'
    case 'taskChange': return command.change?.kind === 'complete' ? '할 일 완료' : '할 일 수정'
    case 'calendar': return '일정 등록'
    case 'search': return '자료 찾기'
    default: return label
  }
}

// 업무 목록과 현황이 같은 검증 결과로 완료를 센다. 초안·대기 단계도 접수됐으면 다시 실행하지 않는다.
export function planStepResult(saved: SavedWorkspacePlan, step: WorkspacePlanStep): Omit<ProgressItem, 'title'> | undefined {
  if (!step?.command || !step.id || (step.command.kind === 'search' && !Array.isArray(step.command.kinds))) return
  const outcome = saved.outcomes?.[step.id]
  if (!outcome || outcome.kind === 'opened') return
  if (outcome.kind === 'confirmed') {
    const receipt = outcome.receipt
    const kind = step.command.kind === 'task' ? 'taskCreate' : step.command.kind === 'calendar' ? 'calendarCreate' : 'taskChange'
    if (!['task', 'taskChange', 'calendar'].includes(step.command.kind) || receipt?.kind !== kind ||
        typeof receipt.title !== 'string' || !receipt.title.trim() ||
        typeof receipt.key !== 'string' || !receipt.key.trim() || typeof receipt.id !== 'string' || !receipt.id.trim() ||
        !Number.isSafeInteger(receipt.version) || receipt.version < 1) return
    return { state: 'done', detail: receipt.title, open: step.id }
  }
  if (outcome.kind !== 'recorded' || !Array.isArray(outcome.results)) return
  const receipts = progressReceipts(step, outcome.results, saved.scope)
  const result = receipts?.at(-1)
  if (!result || !receipts) return
  const target = recordedWorkspacePlanTarget(saved, step.id, saved.scope)
  if (step.command.kind === 'collectionDraft' && target?.kind !== 'collection' ||
      step.command.kind === 'messageDraft' && result.kind !== 'message') return
  return { state: receiptState(result), detail: workflowResultLabel(result),
    prior: receipts.length > 1 ? receipts.slice(0, -1).map(workflowResultLabel) : undefined,
    open: target ? step.id : undefined }
}

function currentWork(model: ProgressModel, scope: string, pages: readonly PageId[]): (ProgressItem & { prompt?: string }) | undefined {
  const { calendarFollowup, draftFollowup, workspaceOperation, session, member, date, draft, recovery, busy } = model
  if (recovery.request) {
    const proposalId = model.pending?.kind === 'confirmTask' ? model.pending.input.proposalId : undefined
    return { title: proposalId ? '할 일 등록' : '비서 요청', state: busy ? 'working' : 'pending', jump: 'recovery',
      prompt: proposalId ? session.proposalPlanOrigins?.[proposalId]?.prompt : undefined }
  }
  const operation = workspaceOperation.state, review = operation?.review
  let savedResult: ProgressItem | undefined
  if (operation && review?.schoolId === member.schoolId && review.memberId === member.id && review.userId === member.userId &&
      pages.includes(review.kind === 'calendarCreate' ? 'calendar' : 'tasks') &&
      (operation.status === 'pending' || review.basisDate === date)) {
    const title = review.kind === 'calendarCreate' ? '일정 등록' : review.kind === 'taskCreate' ? '할 일 등록' : '할 일 변경'
    if (operation.status !== 'saved') return {
      title, detail: review.title, jump: 'operation',
      state: operation.status === 'pending' ? 'pending' : operation.status === 'saving' ? 'working' : 'check',
      prompt: review.kind === 'calendarCreate' ? session.calendarReviewDialogue?.planPrompt ?? operation.prompt : operation.prompt,
    }
    const receipt = operation.receipt
    const linked = Object.values(model.workspacePlan.saved?.outcomes ?? {}).some(outcome =>
      outcome?.kind === 'confirmed' && outcome.receipt?.key === review.key)
    if (!linked && receipt && receipt.key === review.key && review.key && receipt.kind === review.kind &&
        typeof receipt.title === 'string' && receipt.title.trim() && typeof receipt.id === 'string' &&
        receipt.id.trim() && Number.isSafeInteger(receipt.version) && receipt.version > 0)
      savedResult = { title, detail: receipt.title, state: 'done', jump: 'operation' }
  }
  if (draft && pages.includes('tasks')) return { title: '할 일 등록', state: session.taskReview ? 'check' : 'editing', jump: 'proposal',
    prompt: session.proposalPlanOrigins?.[draft.id]?.prompt }
  if (calendarFollowup && pages.includes('calendar') && session.calendarDialogue?.scope === scope) return {
    title: '일정 등록', detail: calendarFollowup.title, state: 'editing', jump: 'dialogue',
    prompt: session.calendarDialogue.planPrompt ?? calendarFollowup.prompt,
  }
  if (draftFollowup?.scope === scope && draftFollowup.basisDate === date &&
      pages.includes(draftFollowup.command.kind === 'messageDraft' ? 'messages' : 'collections')) return {
    title: draftFollowup.command.kind === 'messageDraft' ? '메시지' : '자료 수합',
    state: 'editing', jump: 'dialogue', prompt: draftFollowup.command.prompt,
  }
  if (model.workspaceResult?.taskChange && pages.includes('tasks')) return {
    title: '변경할 할 일 선택', state: 'check', jump: 'search', prompt: model.workspaceResult.prompt,
  }
  return savedResult
}

export function workProgress(model: ProgressModel, drafts?: readonly WorkDraft[]): ProgressItem[] {
  const { enabled, member, date, workspacePlan, workspaceActions, session } = model
  const pages = workspaceActions?.availablePages
  if (!enabled || !member || !activeAt(member, date) || !Array.isArray(pages) || !pages.includes('assistant')) return []
  const scope = recoveryScope(member), saved = workspacePlan.saved
  const items: ProgressItem[] = []
  const editors = new Map<PageId, WorkDraft>()
  for (const draft of Array.isArray(drafts) ? drafts : []) {
    if (draft && pages.includes(draft.page) && typeof draft.label === 'string' && typeof draft.resume === 'function')
      editors.set(draft.page, draft)
  }
  const current = currentWork(model, scope, pages)
  // 계획에서 생성한 검토 카드와 별도의 업무를 구별한다. 제목만 같은 업무를 합치지 않는다.
  let attached = false
  if (saved?.scope === scope && Array.isArray(saved.plan?.steps)) {
    for (const [index, step] of saved.plan.steps.entries()) {
      if (!step?.command || !step.id || typeof step.label !== 'string' || typeof step.prompt !== 'string') continue
      if (step.command.kind === 'search' && (!Array.isArray(step.command.kinds) ||
          !Array.isArray(workspaceActions?.availableSearchKinds) || (saved.plan.goal && !pages.includes('knowledge')))) continue
      const page = destination(step)
      if (page && !pages.includes(page) || unavailableWorkspaceCommand(step.command, workspaceActions)) continue
      const title = `${index + 1}. ${stepTitle(step)}`
      const outcome = saved.outcomes?.[step.id], selected = saved.selectedId === step.id
      if (outcome && outcome.kind !== 'opened') {
        const result = planStepResult(saved, step)
        if (result) items.push({ title, ...result })
      } else if (selected && current && current.prompt === step.prompt && !workspacePlan.stale) {
        const { prompt: _, ...entry } = current
        items.push({ ...entry, title })
        attached = true
      } else if (outcome?.kind === 'opened') {
        items.push({ title, state: 'opened', jump: 'plan' })
      } else if (workspacePlan.stale) {
        items.push({ title, state: 'check', detail: '기준 날짜 변경', jump: 'plan' })
      } else if (step.command.kind === 'search' && saved.plan.goal && model.eventKit?.batch && !workspacePlan.stale) {
        const batch = model.eventKit.batch
        items.push({ title, state: 'check', detail: batch.loading ? '원본 확인 중' : batch.data && !batch.data.incomplete
          ? '자료 ' + batch.data.count + '건 · 선택 ' + batch.selection.length + '개' : '원본 재확인 필요', jump: 'evidence' })
      } else if (selected && step.command.kind === 'search' && model.workspaceResult?.prompt === step.prompt &&
          Array.isArray(model.workspaceResult.result?.items)) {
        const found = model.workspaceResult.result.items.length
        items.push({ title, state: 'check', detail: found ? '검색 결과 ' + found + '건' : '일치하는 자료 없음', jump: 'results' })
      } else if (selected && session.prompt === step.prompt) {
        items.push({ title, state: 'editing', jump: 'input' })
      } else if (saved.plan.goal) {
        // 행사 준비는 평문을 입력란으로 옮기지 않고 검증된 단일 단계를 연다.
        if (model.sequence?.canStartGoal(step.id))
          items.push({ title, state: 'ready', prepare: step.id })
        else items.push({ title, state: 'check', detail: '단계 확인 필요', jump: 'plan' })
      } else {
        items.push({ title, state: 'ready', choose: step.id })
      }
    }
  }
  if (current && !attached) {
    const { prompt: _, ...entry } = current
    items.unshift(entry)
  }
  for (const draft of editors.values()) items.push({ title: draft.label, state: 'editing', resume: draft })
  return items.map(item => ({ ...item, detail: typeof item.detail === 'string' ? item.detail : undefined }))
}
