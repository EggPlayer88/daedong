import type { TaskInput } from '../tasks/contracts'
import { hasWorkspacePlanResult, replayWorkspacePlan, type SavedWorkspacePlan } from './plan-control'
import { unavailableWorkspaceCommand } from './workspace-availability'
import { sequenceTaskInput } from './plan-task-input'
import { planStepResult } from './work-progress'
import type { AssistantWorkspaceActions } from './workspace-model'
import type { WorkspacePlanStep } from './workspace-plan'

export type SequenceStep = { step: WorkspacePlanStep; task?: TaskInput; automatic: boolean }

// 복구된 명령 객체를 실행하지 않고 요청문을 다시 해석한다. 화면만 연 단계는 건너뛰되 완료로 표시하지 않는다.
export function prepareSequenceStep(saved: SavedWorkspacePlan | undefined, scope: string, date: string,
  actions?: AssistantWorkspaceActions, goalId?: string): SequenceStep | undefined {
  if (!actions || !saved?.instanceId || saved.scope !== scope || saved.plan?.basisDate !== date ||
      !Array.isArray(saved.plan.steps)) return
  if ((actions.availablePages != null && !Array.isArray(actions.availablePages)) ||
      (actions.availableSearchKinds != null && !Array.isArray(actions.availableSearchKinds))) return
  // 손상된 접수를 근거로 앞 단계를 건너뛰거나 다음 요청의 제목과 날짜를 정하지 않는다.
  for (const [id, outcome] of Object.entries(saved.outcomes ?? {})) {
    const related = saved.plan.steps.find(row => row?.id === id)
    if (!related || outcome?.kind !== 'opened' && !planStepResult(saved, related)) return
  }
  const plan = replayWorkspacePlan(saved)
  if (plan?.kind !== 'plan' || plan.steps.length !== saved.plan.steps.length ||
      plan.steps.some(({ id, prompt, command }, index) => {
        const stored = saved.plan.steps[index]
        return stored?.id !== id || stored.prompt !== prompt || stored.command?.kind !== command.kind
      })) return
  if (goalId && (!plan.goal || plan.goal !== saved.plan.goal || saved.outcomes?.[goalId])) return
  const step = plan.steps.find(item => !saved.outcomes?.[item.id] && (!goalId || item.id === goalId))
  if (!step || unavailableWorkspaceCommand(step.command, actions)) return
  if (step.fromPrevious && saved.outcomes?.[plan.steps[plan.steps.indexOf(step) - 1].id]?.kind !== 'confirmed') return
  const { command } = step
  if (plan.goal) {
    if (!actions.availablePages?.includes('assistant')) return
    if (command.kind === 'search') {
      if (command.kinds.length !== 1 || command.kinds[0] !== 'knowledge' ||
          !actions.availablePages.includes('knowledge') || !actions.availableSearchKinds?.includes('knowledge') ||
          typeof actions.search !== 'function') return
    } else if (command.kind !== 'task' && command.kind !== 'collectionDraft' && command.kind !== 'messageDraft') return
  }
  const page = command.kind === 'task' || command.kind === 'taskChange' ? 'tasks'
    : command.kind === 'calendar' ? 'calendar' : command.kind === 'messageDraft' ? 'messages'
    : command.kind === 'collectionDraft' ? 'collections' : undefined
  if (page && !actions.availablePages?.includes(page)) return
  if (command.kind === 'task') {
    const task = sequenceTaskInput(step.prompt, date)
    if (!actions.operations?.prepareTaskCreate || !task) return
    return { step, task, automatic: true }
  }
  if (command.kind === 'messageDraft' || command.kind === 'collectionDraft') {
    if (!actions.prepareDraft || (command.firstTurn && !actions.findDraftPeople)) return
    // 후보 조회까지만 허용한다. 수신자 선택과 실제 작성 화면 이동은 사용자가 결정한다.
    return { step, automatic: Boolean(command.firstTurn) }
  }
  // 다른 화면 열기, 자료 검색, 기존 업무 변경은 사용자가 직접 누른 경우에만 시작한다.
  return { step, automatic: command.kind === 'calendar' && !command.audienceQueries?.length &&
    typeof actions.operations?.prepareCalendar === 'function' }
}

// 자동 준비가 허용된 무료 초안만 한 번에 열 수 있다. 화면 이동이나 검색은 기존 선택 절차를 거친다.
export function singleReviewLabel(next?: SequenceStep) {
  if (!next?.automatic) return
  switch (next.step.command.kind) {
    case 'task': return '할 일만 검토'
    case 'calendar': return '일정만 검토'
    case 'messageDraft': return '메시지 초안만 준비'
    case 'collectionDraft': return '수합 초안만 준비'
  }
}

export interface SequenceCursor { instanceId: string; stepId: string; scope: string; date: string }

export function sequenceState(cursor: SequenceCursor, saved: SavedWorkspacePlan | undefined, scope: string, date: string) {
  if (!saved || saved.instanceId !== cursor.instanceId || saved.selectedId !== cursor.stepId ||
      saved.scope !== scope || cursor.scope !== scope || saved.plan.basisDate !== date || cursor.date !== date) return 'stop'
  return hasWorkspacePlanResult(saved.outcomes?.[cursor.stepId]) ? 'continue' : 'wait'
}
