import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { WorkspaceOperationReceipt, WorkspaceOperationReview, WorkspaceOperationStatus } from './workspace-operations'
import operationStyles from './workspace-operations.css?inline'
import { taskChangeConfirmLabel } from '../tasks/assistant-change'

export interface WorkspaceOperationCardProps {
  review: WorkspaceOperationReview
  status: WorkspaceOperationStatus
  receipt?: WorkspaceOperationReceipt
  error?: string
  correcting?: boolean
  hasCorrection?: boolean
  sequenceStep?: { number: number; total: number; action: ReactNode }
  onConfirm: () => void
  onCancel: () => void
  onRetry: () => void
  onOpenResult?: () => boolean
  onOpenEditor?: () => void
  onResumeCalendar?: () => void
  onReviseCalendar?: () => void
}

function readableReview(review: WorkspaceOperationReview) {
  if (!review || typeof review !== 'object' || typeof review.key !== 'string' || typeof review.title !== 'string' || typeof review.authorName !== 'string'
    || !review.key.trim()) return false
  if (review.kind === 'taskCreate') {
    const input = review.command?.input
    return review.command?.kind === 'create' && input?.title === review.title && typeof input.notes === 'string' && typeof input.dueDate === 'string'
  }
  if (review.kind === 'taskChange') return !!review.task?.original && Number.isSafeInteger(review.task.original.version) && !!review.task.command
    && ['before', 'after', 'field'].every(field => typeof review.task[field as 'before'] === 'string')
  return review.kind === 'calendarCreate' && !!review.command?.draft
    && ['startDate', 'startTime', 'endTime', 'location', 'description'].every(field => typeof review.command.draft[field as 'startDate'] === 'string')
}

export function WorkspaceOperationCard(props: WorkspaceOperationCardProps) {
  if (!readableReview(props.review)) {
    return <section className="workspace-operation" role="alert">검토할 작업을 불러오지 못했습니다. 대화에서 다시 선택해 주세요.</section>
  }
  return <WorkspaceOperationCardContent {...props} />
}

function WorkspaceOperationCardContent({ review, status, correcting, hasCorrection, sequenceStep, receipt, error, onConfirm, onCancel, onRetry, onOpenResult, onOpenEditor, onResumeCalendar, onReviseCalendar }: WorkspaceOperationCardProps) {
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const [blockedKey, setBlockedKey] = useState<string>()
  function openResult() {
    // 저장과 원본 이동은 별개다. 다시 누를 때도 이미 받은 접수 결과로만 연다.
    try { setBlockedKey(onOpenResult?.() ? undefined : review.key) }
    catch { setBlockedKey(review.key) }
  }
  useEffect(() => { heading.current?.focus() }, [review.key, status])
  const task = review.kind === 'taskChange' ? review.task : undefined
  const newTask = review.kind === 'taskCreate' ? review.command.input : undefined
  const draft = review.kind === 'calendarCreate' ? review.command.draft : undefined
  const saved = status === 'saved' && receipt?.key === review.key && receipt.kind === review.kind
  const headingText = saved ? '저장을 확인했습니다' : status === 'pending' ? '저장 결과 확인이 필요합니다' : task ? '할 일 변경을 검토해 주세요' : newTask ? '새 할 일을 검토해 주세요' : '새 일정을 검토해 주세요'
  return <section className="workspace-operation" aria-labelledby={`${id}-title`} data-operation-kind={review.kind} data-operation-status={status}>
    <style>{operationStyles}</style>
    <header className="workspace-operation-header">
      <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>
        {sequenceStep && status === 'review' ? <>
          <span className="workspace-operation-step">{sequenceStep.number}/{sequenceStep.total}</span>
          {newTask ? '할 일 등록' : draft ? '일정 등록' : '할 일 변경'}
        </> : headingText}
      </h3>
      {sequenceStep?.action}
    </header>
    <p className="workspace-operation-target"><strong>{review.title}</strong></p>
    <dl className="workspace-operation-context">
      <div><dt>{draft ? '작성자' : '소유자'}</dt><dd>{review.authorName} · 나</dd></div>
      <div><dt>공개 범위</dt><dd>나만 보기</dd></div>
      {newTask ? <>
        <div><dt>기한</dt><dd>{newTask.dueDate || '기한 없음'}</dd></div>
        {newTask.notes && <div><dt>메모</dt><dd>{newTask.notes}</dd></div>}
      </> : task ? <div><dt>대상</dt><dd>{`선택한 개인 할 일 1건 · 원본 v${task.original.version}`}</dd></div>
        : !sequenceStep && <div><dt>대상</dt><dd>내 일정 1건 새로 등록</dd></div>}
    </dl>
    {task && <div className="workspace-operation-comparison"><div><h4>변경 전 · {task.field}</h4><p>{task.before || '없음'}</p></div><div><h4>변경 후 · {task.field}</h4><p>{task.after || '없음'}</p></div></div>}
    {draft && <dl className="workspace-operation-details"><div><dt>날짜</dt><dd>{draft.startDate}</dd></div><div><dt>시간</dt><dd>{draft.allDay ? '종일' : `${draft.startTime}–${draft.endTime}`}</dd></div>{draft.location && <div><dt>장소</dt><dd>{draft.location}</dd></div>}{draft.description && <div><dt>안내</dt><dd>{draft.description}</dd></div>}</dl>}
    {error && <p className="workspace-operation-error" role="alert">{error}</p>}
    {status === 'review' && hasCorrection && <p className="workspace-operation-note" role="status">수정 요청을 반영하거나 입력을 비워 주세요.</p>}
    {status === 'saving' && <p className="workspace-operation-note" role="status">검토한 내용을 저장하고 있습니다…</p>}
    {status === 'pending' && <p className="workspace-operation-note" role="status">저장이 처리된 뒤 응답만 끊겼을 수 있습니다. 같은 내용과 요청 번호로 결과를 확인합니다. 확인 전에는 새 작업을 저장하지 않습니다.</p>}
    {saved && <p className="workspace-operation-note" role="status">{receipt.title} · 저장된 원본 v{receipt.version}</p>}
    {saved && blockedKey === review.key && <p className="workspace-operation-error" role="alert">원본을 열지 못했습니다. 저장은 완료됐습니다.</p>}
    <div className="workspace-operation-actions">
      {status === 'review' && <button type="button" className="workspace-operation-primary" disabled={correcting} onClick={onConfirm}>{task ? taskChangeConfirmLabel(task) : newTask ? '확인한 할 일 등록' : '확인한 일정 등록'}</button>}
      {status === 'pending' && <button type="button" className="workspace-operation-primary" onClick={onRetry}>같은 요청으로 저장 결과 확인</button>}
      {saved && onOpenResult && <button type="button" className="workspace-operation-primary" onClick={openResult}>저장된 원본 보기</button>}
      {status === 'review' && draft && onResumeCalendar && <button type="button" className="workspace-operation-secondary" disabled={correcting} onClick={onResumeCalendar}>대상 이어 입력</button>}
      {status === 'review' && draft && onReviseCalendar && <button type="button" className="workspace-operation-secondary" disabled={correcting} onClick={onReviseCalendar}>내용 이어 수정</button>}
      {status === 'review' && !newTask && onOpenEditor && <button type="button" className="workspace-operation-secondary" disabled={correcting} onClick={onOpenEditor}>편집 화면에서 계속</button>}
      {(status === 'review' || status === 'error' || saved) && <button type="button" className="workspace-operation-secondary" disabled={status === 'review' && correcting} onClick={onCancel}>{saved ? '확인' : status === 'error' ? '닫기' : '취소'}</button>}
    </div>
  </section>
}
