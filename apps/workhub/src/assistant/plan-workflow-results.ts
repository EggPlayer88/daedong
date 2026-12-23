import { copyWorkflowResult, workflowResultLabel, type WorkflowResult } from '../app/workflow-results'
import { collectionIdentifier } from '../collections/validation'
import { identifier as messageIdentifier } from '../messaging/validation'
import type { SearchItem } from '../search/contracts'
import type { SavedWorkspacePlan } from './plan-control'
import type { WorkspacePlan, WorkspacePlanStep } from './workspace-plan'

export interface WorkflowPlanOrigin {
  plan: WorkspacePlan; stepId: string; prompt: string; scope: string; date: string
  target?: { kind: string; id: string }
  reopened?: { instanceId?: string; firstKey: string }
}

export function captureWorkflowPlanOrigin(saved: SavedWorkspacePlan | undefined, prompt: string, scope: string, date: string,
  target?: WorkflowPlanOrigin['target']): WorkflowPlanOrigin | undefined {
  if (!saved || saved.scope !== scope || saved.plan.basisDate !== date) return
  const step = saved.plan.steps.find(row => row.id === saved.selectedId && row.prompt === prompt)
  if (!step || (saved.outcomes?.[step.id] && saved.outcomes[step.id].kind !== 'opened')) return
  if ((step.command.kind === 'messageDraft' || step.command.kind === 'collectionDraft') && target?.kind !== 'compose') return
  return { plan: saved.plan, stepId: step.id, prompt, scope, date, target: target ? { ...target } : undefined }
}

// 원본을 다시 열 때는 현재 선택한 단계 대신, 누른 단계의 최초 접수와 단일 원본에만 후속 처리를 연결한다.
export function captureReopenedPlanOrigin(saved: SavedWorkspacePlan | undefined, stepId: string, target: SearchItem,
  scope: string, date: string): WorkflowPlanOrigin | undefined {
  if (!saved || saved.scope !== scope || saved.plan.basisDate !== date) return
  const item = recordedWorkspacePlanTarget(saved, stepId, scope)
  if (!item || item.kind !== target.kind || item.id !== target.id || item.version !== target.version) return
  const steps = saved.plan.steps.filter(step => step.id === stepId), before = saved.outcomes?.[stepId]
  if (steps.length !== 1 || !steps[0].prompt || before?.kind !== 'recorded' || !before.results[0]) return
  return { plan: saved.plan, scope, date, stepId, prompt: steps[0].prompt, target: { kind: item.kind, id: item.id },
    reopened: { instanceId: saved.instanceId, firstKey: before.results[0].key } }
}

function matchesStep(step: WorkspacePlanStep, result: WorkflowResult): boolean {
  const command = step.command
  if (command.kind === 'messageDraft') return result.kind === 'message'
  if (command.kind === 'collectionDraft') return result.kind === 'collection'
  if (command.kind === 'navigate' && (result.kind === 'school_data' || result.kind === 'relations')) return command.page === 'students' || command.page === 'timetable'
  if (command.kind === 'navigate' && result.kind === 'school_configuration') return command.page === 'schoolAdmin' || command.page === 'timetable'
  if (command.kind === 'navigate') return command.page === ({ message: 'messages', collection: 'collections', timetable: 'timetable',
    intervention: 'timetable', transition: 'schoolAdmin', document: 'documents', guided: 'documents',
    cooperation: 'cooperation', calendar: 'calendar', calendar_batch: 'calendar', teaching: 'students', school_data: 'students', publication: 'timetable', record_export: 'students', school_configuration: 'schoolAdmin', relations: 'students', knowledge: 'knowledge', execution: 'timetable' } as const)[result.kind]
  if (command.kind === 'specialist') return command.task === 'timetableExchange' && result.kind === 'timetable' ||
    command.task === 'handoverManual' && result.kind === 'document' ||
    command.task === 'timetableSubstitute' && result.kind === 'intervention' || command.task === 'schoolTransition' && result.kind === 'transition' ||
    command.task === 'timetablePublish' && result.kind === 'publication' || command.task === 'timetablePrepare' && ['school_data', 'school_configuration', 'relations'].includes(result.kind) ||
    command.task === 'timetableView' && result.kind === 'execution' || command.task === 'schoolSettings' && result.kind === 'school_configuration' ||
    result.kind === 'record_export' && (command.task === 'teachingRecords' && result.observations && !result.assessments || command.task === 'teachingAssessment' && result.assessments && !result.observations) ||
    result.kind === 'teaching' && (command.task === 'teachingRecords' && ['observation_save', 'record_withdraw'].includes(result.action) && result.recordKind !== 'assessment' ||
      command.task === 'teachingAssessment' && ['rubric_save', 'assessment_save', 'record_withdraw'].includes(result.action) && result.recordKind !== 'observation' ||
      command.task === 'teachingActivity' && ['activity_import', 'activity_review', 'activity_correct'].includes(result.action))
  if (command.kind === 'search') return ['teaching', 'school_data', 'record_export', 'relations'].includes(result.kind) ? command.kinds.includes('course')
    : (result.kind === 'message' || result.kind === 'collection' || result.kind === 'document' || result.kind === 'cooperation' || result.kind === 'calendar' || result.kind === 'knowledge') && command.kinds.includes(result.kind)
  return false
}
function isComposeReceipt(result: WorkflowResult): boolean {
  return result.kind === 'message' ? result.action === 'start' :
    result.kind === 'collection' && (result.action === 'create' || result.action === 'update')
}
function matchesTarget(result: WorkflowResult, target: WorkflowPlanOrigin['target']): boolean {
  if (!target) return true
  if (target.kind === 'compose') return result.composeId === target.id && isComposeReceipt(result)
  return result.kind === 'message' ? target.kind === 'message' && result.deliveries.every(row => row.threadId === target.id)
    : result.kind === 'collection' ? target.kind === 'collection' && result.requestId === target.id
      : result.kind === 'document' ? target.kind === 'document' && result.documentId === target.id
        : result.kind === 'cooperation' ? target.kind === 'cooperation' && result.requestId === target.id
          : result.kind === 'calendar' ? target.kind === 'calendar' && result.eventId === target.id
            : result.kind === 'knowledge' ? target.kind === 'knowledge' && result.sourceId === target.id
              : (result.kind === 'teaching' || result.kind === 'school_data' || result.kind === 'record_export' || result.kind === 'relations') && target.kind === 'course' && result.courseId === target.id
}
function teachingResource(result: Extract<WorkflowResult, {kind:'teaching'}>): string {
  if (result.action === 'record_withdraw') return result.recordKind!
  return {course_create:'course',roster_import:'course',observation_save:'observation',rubric_save:'rubric',assessment_save:'assessment',activity_review:'activity-item',activity_import:'activity-import',activity_correct:'activity-import'}[result.action]
}
function sameResource(first: WorkflowResult, next: WorkflowResult): boolean {
  if (first.kind !== next.kind) return false
  if (first.kind === 'school_configuration' && next.kind === 'school_configuration') return first.configurationId === next.configurationId && first.schoolYear === next.schoolYear
  if (first.kind === 'relations' && next.kind === 'relations') return first.courseId === next.courseId && first.relationId === next.relationId && first.action.startsWith('assignment_') === next.action.startsWith('assignment_')
  if (first.kind === 'knowledge' && next.kind === 'knowledge') return first.sourceId === next.sourceId
  if (first.kind === 'execution' && next.kind === 'execution') return first.lessonId === next.lessonId && first.recordId === next.recordId
  if (first.kind === 'publication' && next.kind === 'publication') return first.publicationId === next.publicationId
  if (first.kind === 'school_data' && next.kind === 'school_data') return first.courseId === next.courseId && first.entityId === next.entityId && first.action.split('_')[0] === next.action.split('_')[0]
  if (first.kind === 'record_export' && next.kind === 'record_export') return first.courseId === next.courseId && first.studentId === next.studentId &&
    first.firstDay === next.firstDay && first.lastDay === next.lastDay && first.observations === next.observations && first.assessments === next.assessments && first.includeWithdrawn === next.includeWithdrawn
  if (first.kind === 'message' && next.kind === 'message')
    return next.deliveries.every(row => first.deliveries.some(prior => prior.threadId === row.threadId))
  if (first.kind === 'transition' && next.kind === 'transition') return first.recordId === next.recordId
  if (first.kind === 'document' && next.kind === 'document') return first.documentId === next.documentId
  if (first.kind === 'guided' && next.kind === 'guided') return first.templateId === next.templateId && first.responseId === next.responseId
  if (first.kind === 'calendar' && next.kind === 'calendar') return first.eventId === next.eventId
  if (first.kind === 'calendar_batch' && next.kind === 'calendar_batch') return first.prepareId === next.prepareId
  if (first.kind === 'teaching' && next.kind === 'teaching') return first.courseId === next.courseId && teachingResource(first) === teachingResource(next) &&
    (next.action === 'activity_correct' ? next.previousImportId === first.entityId : first.entityId === next.entityId)
  return (first.kind === 'collection' || first.kind === 'timetable' || first.kind === 'intervention' || first.kind === 'cooperation') &&
    (next.kind === 'collection' || next.kind === 'timetable' || next.kind === 'intervention' || next.kind === 'cooperation') && first.requestId === next.requestId
}

// 시작한 계획 객체와 단계·검색 대상을 고정한다. 새 계획이 같은 번호/문구를 재사용해도 늦은 결과를 받지 않는다.
export function recordWorkflowPlanResult(saved: SavedWorkspacePlan | undefined, origin: WorkflowPlanOrigin,
  raw: WorkflowResult, scope: string, date: string): SavedWorkspacePlan | undefined {
  if (!saved || saved.plan !== origin.plan || saved.scope !== origin.scope || scope !== origin.scope ||
      date !== origin.date || saved.plan.basisDate !== date) return saved
  const step = saved.plan.steps.find(row => row.id === origin.stepId && row.prompt === origin.prompt)
  const result = copyWorkflowResult(raw)
  if (!step || !result || result.scope !== scope || !matchesStep(step, result)) return saved
  const before = saved.outcomes?.[step.id]
  if (before?.kind === 'confirmed') return saved
  const results = before?.kind === 'recorded' ? before.results : []
  if (origin.reopened) {
    const current = recordedWorkspacePlanTarget(saved, step.id, scope), item = recordedItem(result)
    if (saved.instanceId !== origin.reopened.instanceId || results[0]?.key !== origin.reopened.firstKey ||
        !current || !item || current.kind !== origin.target?.kind || current.id !== origin.target.id ||
        item.kind !== current.kind || item.id !== current.id) return saved
  }
  // 별도 유료 답변에서 온 새 문서 초안은 이전에 열었던 문서 화면 요청의 결과로 추정하지 않는다.
  if (!results.length && result.kind === 'document' && result.composeId && origin.target?.kind !== 'compose') return saved
  // 새 작성은 최초 접수에 작성 출처가 필요하다. 이후 공개·제출은 그때 고정한 원본 번호로만 이어진다.
  if (!(origin.target?.kind === 'compose' && results.length) && !matchesTarget(result, origin.target)) return saved
  // 활동 정정은 새 자료 ID를 만든다. 검증된 이전 자료 ID가 직전 접수와 이어질 때만 같은 계보로 기록한다.
  const anchor = result.kind === 'teaching' && ['activity_import', 'activity_correct'].includes(result.action) ? results.at(-1) : results[0]
  if (results.some(prior => prior.key === result.key) || (anchor && !sameResource(anchor, result))) return saved
  return { ...saved, outcomes: { ...saved.outcomes, [step.id]: { kind: 'recorded', results: [...results, result] } } }
}

// 화면에 이력을 펼칠 때도 같은 업무와 원본에 연결된 접수만 허용한다.
export function progressReceipts(step: WorkspacePlanStep, raw: WorkflowResult[], scope: string) {
  const results: WorkflowResult[] = [], keys = new Set<string>()
  for (const entry of raw) {
    const result = entry && copyWorkflowResult(entry)
    if (!result || result.scope !== scope || keys.has(result.key) || !matchesStep(step, result)) return
    if (!results.length && (step.command.kind === 'messageDraft' || step.command.kind === 'collectionDraft') &&
        (!result.composeId || !isComposeReceipt(result))) return
    const anchor = result.kind === 'teaching' && result.action === 'activity_correct' ? results.at(-1) : results[0]
    if (anchor && !sameResource(anchor, result)) return
    keys.add(result.key)
    results.push(result)
  }
  return results
}

// 선택한 단계 전체가 하나의 원본을 가리킬 때만 재조회한다. 개별 발송 후 한 대화에 답장해도 대화를 임의로 고르지 않는다.
export function recordedWorkspacePlanTarget(saved: SavedWorkspacePlan | undefined, stepId: string, scope: string): SearchItem | undefined {
  if (!scope || !stepId || saved?.scope !== scope || !Array.isArray(saved.plan?.steps)) return
  const step = saved.plan.steps.find(row => row?.id === stepId), outcome = saved.outcomes?.[stepId]
  if (!step?.command || outcome?.kind !== 'recorded' || !Array.isArray(outcome.results)) return
  if (step.command.kind === 'search' && !Array.isArray(step.command.kinds)) return
  let target: SearchItem | undefined
  const keys = new Set<string>()
  for (const raw of outcome.results) {
    if (raw?.kind !== 'calendar' && raw?.kind !== 'message' && raw?.kind !== 'collection') return
    const result = copyWorkflowResult(raw)
    if (!result || result.scope !== scope || keys.has(result.key) || !matchesStep(step, result)) return
    keys.add(result.key)
    if (!target && (step.command.kind === 'messageDraft' || step.command.kind === 'collectionDraft')) {
      if (!result.composeId || !isComposeReceipt(result)) return
    }
    const item = recordedItem(result)
    if (!item || (target && (item.kind !== target.kind || item.id !== target.id))) return
    target = item
  }
  return target
}

function recordedItem(result: WorkflowResult): SearchItem | undefined {
  const summary = { title: workflowResultLabel(result), description: '', meta: '' }
  // 취소한 일정도 서버가 확인한 원본 번호와 판으로 조회한다.
  if (result.kind === 'calendar') return { ...summary, kind: 'calendar', id: result.eventId, version: result.eventVersion }
  try {
    if (result.kind === 'message' && result.deliveries.length === 1) {
      const delivery = result.deliveries[0]
      messageIdentifier(delivery.messageId)
      return { ...summary, kind: 'message', id: messageIdentifier(delivery.threadId) }
    }
    if (result.kind === 'collection') {
      // 제출본 번호와 판은 수합 자체의 번호·판이 아니다. 해당 수합의 최신 접근 가능 상태를 다시 조회한다.
      collectionIdentifier(result.resourceId)
      if (['create', 'update', 'publish'].includes(result.action) && result.resourceId !== result.requestId) return
      return { ...summary, kind: 'collection', id: collectionIdentifier(result.requestId) }
    }
  } catch {
    // 손상된 기록으로 원본 요청을 만들지 않는다.
    return
  }
}

export function recordedCalendarPlanTarget(saved: SavedWorkspacePlan | undefined, stepId: string, scope: string): SearchItem | undefined {
  const item = recordedWorkspacePlanTarget(saved, stepId, scope)
  return item?.kind === 'calendar' ? item : undefined
}
