import type { ReactNode } from 'react'
import type { PersonalTask, TaskStatus } from './contracts'
import { TASK_STATUSES } from './validation'
import { isOpenTask, taskNoteExcerpt, taskStatusLabels } from './presentation'
import { Glyph } from '../design/Symbol'

interface Props {
  id: string
  task: PersonalTask
  date: string
  compact: boolean
  highlighted: boolean
  locked: boolean
  editing: boolean
  followup?: ReactNode
  onStatusChange: (status: TaskStatus) => void
  onEdit: (trigger: HTMLButtonElement) => void
}

// 카드는 표시와 조작 의도만 전달한다. 저장 요청·버전 검증은 상위 화면이 맡는다.
export function TaskCard({ id, task, date, compact, highlighted, locked, editing, followup, onStatusChange, onEdit }: Props) {
  const action = isOpenTask(task) ? '완료' : '다시 시작'
  const overdue = task.dueDate && task.dueDate < date && isOpenTask(task)
  return <article className={`task-card task-status-${task.status}${highlighted ? ' task-card-highlighted' : ''}`} data-task-id={task.id} tabIndex={-1} aria-label={task.title}>
    <div className="task-card-content">
      <h3 id={`${id}-task-${task.id}`}>{task.title}</h3>
      <div className="task-meta">
        {compact && task.status !== 'todo' && <span className="task-status-badge">{taskStatusLabels[task.status]}</span>}
        <span className={overdue ? 'task-overdue' : task.dueDate === date && isOpenTask(task) ? 'task-due-now' : ''}>
          {task.dueDate === date && isOpenTask(task) ? '오늘까지' : task.dueDate ?
            <time dateTime={task.dueDate}>{task.dueDate}까지{overdue ? ' · 기한 지남' : ''}</time> : '기한 없음'}
        </span>
        {followup}
      </div>
      {task.notes && <p className="task-notes">{compact ? taskNoteExcerpt(task.notes) : task.notes}</p>}
    </div>
    <div className="task-card-actions">
      <button type="button" className="task-secondary" aria-describedby={`${id}-task-${task.id}`} title={compact ? action : undefined} disabled={locked} onClick={() => onStatusChange(isOpenTask(task) ? 'done' : 'todo')}>
        {compact ? <><Glyph name="check" /><span>{action}</span></> : action}
      </button>
      {!compact && <>
        <select aria-label={`${task.title} 상태`} value={task.status} disabled={locked} onChange={event => onStatusChange(event.target.value as TaskStatus)}>
          {TASK_STATUSES.map(status => <option value={status} key={status}>{taskStatusLabels[status]}</option>)}
        </select>
        <button type="button" className="task-text-button" aria-describedby={`${id}-task-${task.id}`} title={`수정 · 원본 v${task.version}`} disabled={locked || editing} onClick={event => onEdit(event.currentTarget)}>수정</button>
      </>}
    </div>
  </article>
}
