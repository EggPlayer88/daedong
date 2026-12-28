import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { TaskInput } from '../tasks/contracts'
import type { AssistantWorkspaceActions, Session } from './workspace-model'
import type { WorkspaceCommand } from './workspace-commands'
import type { useWorkspacePlan } from './useWorkspacePlan'
import { prepareSequenceStep, sequenceState, singleReviewLabel, type SequenceCursor } from './plan-sequence'

interface Options {
  session: Session
  latest: MutableRefObject<Session>
  workspacePlan: ReturnType<typeof useWorkspacePlan>
  scope: string
  date: string
  actions?: AssistantWorkspaceActions
  blocked: boolean
  evidence?: 'pending' | 'ready'
  fromEvidence?: (kind: 'messageDraft' | 'collectionDraft') => boolean
  prepareWorkspaceCommand(command: Exclude<WorkspaceCommand, { kind: 'task' }>): void
  prepareTask(prompt: string, input: TaskInput): void
  feedback(error: string): void
}

export function usePlanSequence({ session, latest, workspacePlan, scope, date, actions, blocked,
  prepareWorkspaceCommand, prepareTask, feedback, fromEvidence, evidence }: Options) {
  const { saved, selectable, manageable, runRequested, chooseSequenceStep } = workspacePlan
  // 자동 준비 동의는 이 대화의 현재 목록에만 유효하다. 새로고침·재접속으로 재개하지 않는다.
  const token = useRef<SequenceCursor>()
  const [cursor, setCursor] = useState<SequenceCursor>()
  const next = useMemo(() => {
    // 원문을 분석한 뒤에는 다시 검색해 선택을 지우지 않는다. 검색은 처리 완료로 기록하지 않는다.
    if (saved?.plan.goal && evidence) {
      if (evidence !== 'ready') return
      const step = saved.plan.steps.find(row => row.command.kind !== 'search' && !saved.outcomes?.[row.id])
      return step && prepareSequenceStep(saved, scope, date, actions, step.id)
    }
    return prepareSequenceStep(saved, scope, date, actions)
  }, [saved, scope, date, actions, evidence])
  function stop() {
    token.current = undefined
    setCursor(undefined)
  }
  // 행사 준비의 개별 선택과 일반 업무의 다음 한 단계 검토에는 자동 진행 동의를 남기지 않는다.
  function goalStep(id: string) {
    return saved?.plan.goal ? prepareSequenceStep(saved, scope, date, actions, id) : undefined
  }
  function start(mode: 'sequence' | 'automatic' | 'single', goalId?: string) {
    if (!manageable || blocked || latest.current !== session ||
        (!selectable && (!runRequested || mode !== 'sequence'))) return
    const target = goalId ? goalStep(goalId) : next
    if (!saved?.instanceId || !target || (mode === 'automatic' && !target.automatic)) {
      if (mode !== 'automatic') feedback('준비할 수 있는 다음 초안이 없습니다. 목록에서 개별 단계를 확인해 주세요.')
      return
    }
    const { step, task } = target
    if (saved.plan.goal && (step.command.kind === 'messageDraft' || step.command.kind === 'collectionDraft') &&
        fromEvidence?.(step.command.kind)) { stop(); return }
    if (!chooseSequenceStep(step.id) || latest.current.prompt !== step.prompt) return
    feedback('')
    if (mode === 'single') stop()
    else {
      const follow = { instanceId: saved.instanceId, stepId: step.id, scope, date }
      token.current = follow
      setCursor(follow)
    }
    if (step.command.kind !== 'task') prepareWorkspaceCommand(step.command)
    else if (task) prepareTask(step.prompt, task)
  }

  useEffect(() => {
    if (!cursor || token.current !== cursor) return
    const state = sequenceState(cursor, saved, scope, date)
    if (state === 'stop' || session.contextId || session.studentContext || session.references.length) { stop(); return }
    if (blocked || !manageable || latest.current !== session) return
    // 취소·오류·미확정·단순 화면 열기는 다음 단계로 넘기지 않는다.
    if (state === 'wait') {
      const kind = saved?.plan.steps.find(row => row.id === cursor.stepId)?.command.kind
      if (!saved?.outcomes?.[cursor.stepId] || session.prompt.trim() ||
          (kind !== 'messageDraft' && kind !== 'collectionDraft')) stop()
      return
    }
    stop()
    if (selectable && !session.calendarReviewDialogue) start('automatic')
  })
  const label = !cursor && saved && !saved.plan.goal && selectable && !blocked &&
    Array.isArray(actions?.availablePages) && actions.availablePages.includes('assistant') && singleReviewLabel(next)
  const review = label && next && saved ? {
    id: next.step.id, label, number: saved.plan.steps.findIndex(step => step.id === next.step.id) + 1,
    start: () => start('single'),
  } : undefined
  return {
    prepare: () => start('sequence'), stop, review,
    canStartGoal: (id: string) => Boolean(goalStep(id)),
    startGoal: (id: string) => { if (id && selectable) start('single', id) },
    active: Boolean(cursor && sequenceState(cursor, saved, scope, date) !== 'stop'),
    available: Boolean(next && selectable && !blocked),
    verifyLink: Boolean(!next && selectable && !blocked && saved?.plan.steps.find(step => !saved.outcomes?.[step.id])?.fromPrevious),
  }
}
