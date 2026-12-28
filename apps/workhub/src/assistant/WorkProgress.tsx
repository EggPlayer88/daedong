import { useEffect, useId, useRef, useState, type MouseEvent } from 'react'
import { Action, FilterGroup, StatusTag, type Tone } from '../design/Primitives'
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
  results: '.assistant-workspace-result[aria-label="대화에서 찾은 자료"]',
  evidence: '.event-checklist, .assistant-plan', plan: '.assistant-plan', dialogue: '.assistant-workspace-result[aria-label^="작성 중인"]',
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
  const [filter, setFilter] = useState<'all' | 'remaining' | 'done'>(model.progressView ?? 'all')
  const toggle = useRef<HTMLButtonElement>(null)
  const [issue, setIssue] = useState('')
  const id = useId()
  useEffect(() => {
    if (reveal <= 0) return
    setIssue('')
    setFilter(model.progressView ?? 'all')
    setExpanded(true)
    const frame = requestAnimationFrame(() => {
      toggle.current?.focus({ preventScroll: true })
      toggle.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [reveal, model.progressView])
  const rows = workProgress(model, drafts)
  const attention = rows.filter(row => row.state === 'pending' || row.state === 'check').length
  if (!model.enabled || reveal <= 0 && (!rows.length || rows.length === 1 && !attention && !rows[0].resume && !model.workspacePlan.saved)) return null
  const done = rows.filter(row => row.state === 'done').length
  // 미확정 요청은 필터 뒤에 가리지 않는다. 초안·화면 열기·검토 대기는 완료로 세지 않는다.
  const ongoing = rows.some(row => row.state === 'pending' || row.state === 'working')
  const view = ongoing ? 'all' : filter
  const visible = rows.filter(row => view === 'all' || (row.state === 'done') === (view === 'done'))
  const canMove = model.workspaceEditable && !model.session.prompt.trim() && !model.calendarFollowup &&
    !model.draftFollowup && !model.workspaceSearching && !ongoing
  const review = model.sequence?.review
  function disabled(row: ProgressItem) {
    if (row.open) return !canMove || !model.workspacePlan.manageable
    if (row.resume) return !canMove
    if (row.prepare || row.choose) return !canMove || !model.workspacePlan.selectable
    return false
  }
  function go(event: MouseEvent<HTMLButtonElement>, row: ProgressItem) {
    const root = event.currentTarget.closest('.assistant-workspace')
    if (!root || model.latest.current !== model.session || disabled(row) || (!row.jump && model.operation.current)) return
    setIssue('')
    if (row.resume) {
      if (!row.resume.resume()) {
        setIssue('현재 입력이나 처리 결과를 먼저 확인해 주세요.')
        return
      }
    } else if (row.open) {
      model.openPlanResult(row.open)
    } else if (row.prepare) {
      if (!model.sequence.canStartGoal(row.prepare)) return
      model.sequence.startGoal(row.prepare)
    } else if (review && row.choose === review.id) {
      review.start()
    } else if (row.choose) {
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
      onClick={() => { setExpanded(!expanded); setIssue(''); setFilter('all') }}>
      <span>업무 현황 <b>{rows.length}</b></span>
      {done > 0 && <span className="work-progress-done">완료 {done}</span>}
      {attention > 0 && <span className="work-progress-attention">확인 {attention}</span>}
      <Glyph name="down" />
    </button>
    <div id={id} hidden={!expanded}>
      {expanded && !rows.length && <p role="status">이 대화에서 이어 할 업무가 없습니다.</p>}
      {expanded && !ongoing && (rows.length > 1 || rows.length > 0 && view !== 'all') &&
        <FilterGroup label="업무 상태로 보기" selected={view} onSelect={next => { setFilter(next); setIssue('') }}
          options={[{ value: 'all', label: '전체', count: rows.length },
            { value: 'remaining', label: '남은 일', count: rows.length - done },
            { value: 'done', label: '완료', count: done }]} />}
      {expanded && rows.length > 0 && !visible.length &&
        <p role="status">{view === 'done' ? '아직 처리가 완료된 업무가 없습니다.' : '남은 업무가 없습니다.'}</p>}
      {expanded && visible.length > 0 && <ol>{visible.map(row => {
        const action = row.resume ? '작성 화면' : row.open ? '원본 보기' :
          row.choose ? review?.id === row.choose ? '바로 검토' : '요청 선택' :
          row.prepare ? '준비하기' : row.jump === 'results' || row.jump === 'evidence' ? '결과 보기' :
            row.jump === 'plan' ? '단계 보기' : row.jump ? '이동' : ''
        return <li key={rows.indexOf(row) + '-' + row.title} data-state={row.state}>
          <div><strong>{row.title}</strong><StatusTag tone={tones[row.state]}>{progressLabels[row.state]}</StatusTag>
            {row.detail && <small>{row.detail}</small>}
            {row.prior && <details><summary>이전 처리 {row.prior.length}건</summary>
              {row.prior.map((entry, i) => <small key={i}>{entry}</small>)}
            </details>}</div>
          {action && <Action kind="plain" aria-label={row.title + ' · ' + action} disabled={disabled(row)}
            onClick={event => go(event, row)}>{action}<Glyph name="right" /></Action>}
        </li>
      })}</ol>}
      {issue && <p role="alert">{issue}</p>}
    </div>
  </section>
}
