import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { Action, StatusTag, type Tone } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import { progressLabels, workProgress, type ProgressModel, type ProgressItem, type WorkDraft } from './work-progress'
import styles from './work-progress.css?inline'

const tones: Record<ProgressItem['state'], Tone> = {
  pending: 'danger', check: 'warning', working: 'info', editing: 'info', draft: 'assistant',
  ready: 'neutral', opened: 'neutral', waiting: 'warning', done: 'success',
}
const focusTargets = {
  operation: '.workspace-operation', proposal: '.assistant-task-editor',
  recovery: '.assistant-pending, .assistant-status[aria-label="요청 처리 중"]',
  input: '.assistant-compose textarea', search: '.assistant-workspace-result[aria-label="변경할 내 할 일"]',
  plan: '.assistant-plan', dialogue: '.assistant-workspace-result[aria-label^="작성 중인"]',
}

// 진행 카드로만 이동한다. 확인·재시도 버튼에는 포커스나 클릭을 넘기지 않는다.
function focusItem(root: Element, target: keyof typeof focusTargets) {
  const card = root.querySelector<HTMLElement>(focusTargets[target])
  if (!card) return false
  if (target !== 'input') card.tabIndex = -1
  card.focus({ preventScroll: true })
  card.scrollIntoView({ block: 'nearest' })
  return true
}

export function WorkProgress({ model, drafts, reveal = 0 }: {
  model: ProgressModel; drafts?: readonly WorkDraft[]; reveal?: number
}) {
  const [expanded, setExpanded] = useState(reveal > 0)
  const toggle = useRef<HTMLButtonElement>(null)
  const [issue, setIssue] = useState('')
  const id = useId()
  useEffect(() => {
    if (reveal <= 0) return
    setIssue('')
    setExpanded(true)
    const frame = requestAnimationFrame(() => {
      toggle.current?.focus({ preventScroll: true })
      toggle.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [reveal])
  const rows = workProgress(model, drafts)
  const attention = rows.filter(row => row.state === 'pending' || row.state === 'check').length
  if (!model.enabled || reveal <= 0 && (!rows.length || rows.length === 1 && !attention && !rows[0].resume && !model.workspacePlan.saved)) return null
  const canMove = model.workspaceEditable && !model.session.prompt.trim() && !model.calendarFollowup &&
    !model.draftFollowup && !model.workspaceSearching
  function go(event: MouseEvent<HTMLButtonElement>, row: ProgressItem) {
    const root = event.currentTarget.closest('.assistant-workspace')
    if (!root || model.latest.current !== model.session) return
    setIssue('')
    if (row.resume) {
      if (!canMove || model.operation.current || !row.resume.resume()) {
        setIssue('현재 입력이나 처리 결과를 먼저 확인해 주세요.')
        return
      }
    } else if (row.open) {
      if (!canMove || !model.workspacePlan.manageable) return
      model.openPlanResult(row.open)
    } else if (row.choose) {
      if (!model.workspacePlan.selectable) return
      model.workspacePlan.choose(row.choose)
      focusItem(root, 'input')
    } else if (row.jump && !focusItem(root, row.jump)) {
      setIssue('진행 중인 업무를 다시 확인해 주세요.')
      return
    }
    setExpanded(false)
  }
  return <section className="work-progress" aria-label="이 대화의 업무 현황">
    <style>{styles}</style>
    <button type="button" ref={toggle} className="work-progress-toggle" aria-expanded={expanded} aria-controls={id}
      onClick={() => { setExpanded(!expanded); setIssue('') }}>
      <span>업무 현황 <b>{rows.length}</b></span>
      {attention > 0 && <span className="work-progress-attention">확인 {attention}</span>}
      <Glyph name="down" />
    </button>
    <div id={id} hidden={!expanded}>
      {expanded && !rows.length && <p role="status">이 대화에서 이어 할 업무가 없습니다.</p>}
      {expanded && rows.length > 0 && <ol>{rows.map((row, index) => {
        const action = row.resume ? '작성 화면' : row.open ? '원본 보기' : row.choose ? '요청 선택' :
          row.jump === 'plan' ? '단계 보기' : row.jump ? '이동' : ''
        const disabled = row.resume ? !canMove : row.open ? !canMove || !model.workspacePlan.manageable :
          row.choose ? !model.workspacePlan.selectable : false
        return <li key={index} data-state={row.state}>
          <div><strong>{row.title}</strong><StatusTag tone={tones[row.state]}>{progressLabels[row.state]}</StatusTag>
            {row.detail && <small>{row.detail}</small>}</div>
          {action && <Action kind="plain" aria-label={row.title + ' · ' + action} disabled={disabled}
            onClick={event => go(event, row)}>{action}<Glyph name="right" /></Action>}
        </li>
      })}</ol>}
      {issue && <p role="alert">{issue}</p>}
    </div>
  </section>
}
