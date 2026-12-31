import type { EvaluationTarget } from './evaluation-workspace'
import { useEffect, useRef, type ReactNode } from 'react'
import type { SearchKind } from '../search/contracts'
import styles from './delivery-workspace.css?inline'
import { specialistWorkflow, type SpecialistTask, type TimetableHint } from './specialist-workflows'
import type { DayView } from './daily-continuation'
import { dailyTitle, returnLabel, type DailyLink } from './daily-links'
import { Glyph } from '../design/Symbol'
import { Action } from '../design/Primitives'
import type { WorkflowResultListener } from '../app/workflow-results'

export type DeliveryKind = 'messages' | 'collections' | 'documents' | 'timetable' | 'students' | 'schoolAdmin' | 'cooperation' | 'knowledge' | 'calendar' | 'tasks' | 'daily' | 'evaluation'
export interface DeliveryWorkspace {
  scope: string
  kind: DeliveryKind
  key: string
  request?: { key: string; id: string; version?: number; fromInbox?: boolean }
  task?: SpecialistTask
  timetableHint?: TimetableHint
  daily?: DayView
  initialMealDate?: string
  returnDaily?: DayView
  blockedSource?: { kind: DeliveryKind }
  basisDate?: string
  inbox?: boolean
  list?: boolean
  homeKind?: 'collection' | 'supplement' | 'message'
  evaluation?: EvaluationTarget
  onResult?: WorkflowResultListener
}
export const deliveryLabels: Record<DeliveryKind, string> = { messages: '메시지 작성·확인', collections: '수합 작성·제출', documents: '문서 작성·파일 생성', timetable: '시간표 요청·확인', students: '수업·학생 기록', schoolAdmin: '학교 자료·인계', cooperation: '협업 요청·완료 확인', knowledge: '학교 자료·원문', calendar: '일정 작성·변경', tasks: '내 할 일', daily: '오늘 업무·급식', evaluation: '평가계획서 연결' }
export const deliveryDraftSlots: Record<DeliveryKind, readonly string[]> = {
  messages: ['messaging-composer'], collections: ['collection-editor'],
  documents: ['document-editor', 'guided-documents'],
  timetable: ['timetable-', 'annual-operations'],
  students: ['teaching-', 'school-data-maintenance', 'student-'],
  calendar: ['calendar-'],
  tasks: ['task-editor'], daily: [], evaluation: [],
  cooperation: ['cooperation.editor'], knowledge: ['knowledge-editor', 'knowledge-import'],
  schoolAdmin: ['school-admin-editor', 'school-roster', 'teacher-roster-', 'school-transitions', 'school-configuration', 'school-preparation', 'school-ai-'],
}
export function hasDeliveryDraft(kind: DeliveryKind, slots: readonly string[]): boolean {
  return slots.some(slot => deliveryDraftSlots[kind].some(prefix => prefix.endsWith('-') ? slot.startsWith(prefix) : slot === prefix))
}
export function isDeliveryKind(value: string): value is DeliveryKind { return Object.hasOwn(deliveryLabels, value) }
export function deliveryKind(kind: SearchKind): DeliveryKind | undefined {
  return kind === 'message' ? 'messages' : kind === 'collection' ? 'collections' : kind === 'document' ? 'documents' : kind === 'course' ? 'students' : kind === 'cooperation' ? 'cooperation' : kind === 'calendar' ? 'calendar' : kind === 'task' ? 'tasks' : undefined
}

// 대화와 업무 편집기는 각각 한 번만 마운트한다. 접어도 원문·요청 번호의 소유자는 바뀌지 않는다.
export function AssistantDeliveryFrame({ workspace, talking, locked, finishDisabled = false, reportLinks = [], returnToReport, onReport, sourceDraft, handoverView, error, onTalk, onResume, onClose, children, chat }: {
  workspace?: DeliveryWorkspace; talking: boolean; locked: boolean; finishDisabled?: boolean
  reportLinks?: DailyLink[]
  returnToReport?: DayView
  onReport?: (command: DayView) => void
  handoverView?: boolean
  sourceDraft?: { label: string; resume: () => boolean }
  error?: string
  onTalk: () => void; onResume: () => void; onClose: () => void
  children?: ReactNode; chat: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const chatRoot = useRef<HTMLDivElement>(null)
  const notice = useRef<HTMLDivElement>(null)
  const blocked = !talking && workspace?.kind === 'daily' ? workspace.blockedSource : undefined
  useEffect(() => {
    if (blocked) notice.current?.focus()
  }, [blocked])
  const requestedFocus = useRef(false)
  useEffect(() => {
    if (talking && requestedFocus.current) {
      requestedFocus.current = false
      chatRoot.current?.querySelector<HTMLTextAreaElement>('textarea[data-work-prompt]:not(:disabled)')?.focus()
    }
  }, [talking])
  const workflow = specialistWorkflow(workspace?.task)
  const hint = workspace?.kind === 'timetable' ? workspace.timetableHint : undefined
  const briefing = workspace?.daily?.view === 'overview'
  // 지난 업무 활용은 조회 뒤 문구를 편집할 수 있으므로 작업 창으로 구분한다.
  const report = workspace?.kind === 'daily' && workspace.daily?.view !== 'repeat'
  const resumeLabel = briefing ? '브리핑 보기' : report ? '조회 결과 보기' : '작성하던 업무 보기'
  const closeLabel = briefing ? '브리핑 닫기' : report ? '조회 닫기' : '업무 창 닫기'
  useEffect(() => { if (workspace && !talking) heading.current?.focus() }, [workspace?.key, talking])
  return <div className="assistant-delivery"><style>{styles}</style>
    {workspace && <header className="assistant-delivery-header" data-links={!talking ? reportLinks.length : 0}>
      <div className="delivery-title">
        {returnToReport && onReport && <button type="button" className="delivery-back" disabled={locked || finishDisabled}
          onClick={() => onReport(returnToReport)}>
          <Glyph name="back" />{returnLabel(returnToReport)}
        </button>}
        <h2 tabIndex={-1} ref={heading}>{workspace.inbox ? '업무 알림' : workspace.daily ? dailyTitle(workspace.daily)
          : handoverView && workspace.kind === 'schoolAdmin' ? '업무 인계' : workflow?.title ?? deliveryLabels[workspace.kind]}</h2>
      </div>
      <div className="assistant-delivery-controls">
        {talking ? <button type="button" disabled={locked} onClick={onResume}>{resumeLabel}</button>
          : <button type="button" disabled={locked} onClick={() => { requestedFocus.current = true; onTalk() }}><Glyph name="chat" />대화 보기</button>}
        <button type="button" disabled={locked || finishDisabled} onClick={onClose}>{closeLabel}</button>
      </div>
      {!talking && reportLinks.length > 0 && onReport && <div className="delivery-links" role="group" aria-label="조회 이어가기">
        {reportLinks.map(({ command, label }) => <button key={label} type="button" disabled={locked || finishDisabled}
          onClick={() => onReport(command)}>{label}{reportLinks.length < 3 && <Glyph name="right" />}</button>)}
      </div>}
    </header>}
    {hint && !talking && <p className="assistant-timetable-hint">
      <strong>{[hint.date, hint.period && hint.period + '교시', hint.reason].filter(Boolean).join(' · ')}</strong>
      <span>해당 수업을 선택해 주세요.</span>
    </p>}
    {workspace && workflow && !talking && <details className="assistant-specialist-plan"><summary>업무 진행 순서</summary>
      <ol className="assistant-specialist-steps" aria-label="업무 진행 순서">{workflow.steps.map(step => <li key={step}>{step}</li>)}</ol>
    </details>}
    {error && <p className="assistant-delivery-error" role="alert">{error}</p>}
    {blocked && <div className="assistant-delivery-error" role="alert" tabIndex={-1} ref={notice}>
      {sourceDraft ? <>작성 중인 내용이 있어 원본을 열지 않았습니다.{' '}
        <Action kind="soft" disabled={locked} onClick={sourceDraft.resume}>{sourceDraft.label} 이어쓰기</Action>
      </> : '원본을 열지 못했습니다. 진행 중인 업무와 연결을 확인해 주세요.'}
    </div>}
    {workspace && <div className="assistant-delivery-work" hidden={talking}>{children}</div>}
    <div ref={chatRoot} hidden={Boolean(workspace && !talking)}>{chat}</div>
  </div>
}
