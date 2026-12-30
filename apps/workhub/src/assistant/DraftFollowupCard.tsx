import { useEffect, useRef, type RefObject } from 'react'
import { draftEditChoices, parseDraftReply, type DraftEditField, type DraftFollowup, type DraftPeople, type DraftPerson } from './draft-followup'
import styles from './draft-followup.css?inline'

interface Props {
  inConversation?: boolean
  scheduleNotice?: boolean
  draft: DraftFollowup
  result?: DraftPeople & { additional?: boolean }
  disabled: boolean
  searching: boolean
  pendingInput: boolean
  promptInput: RefObject<HTMLTextAreaElement>
  onEdit: (field: DraftEditField) => { prompt: string; start: number } | undefined
  onSelect: (person: DraftPerson) => void
  onRemove: (id: string) => void
  onDismiss: () => void
  onRetry: () => void
  canRetry: boolean
  onDueDate: (answer: string) => void
  onOpen: () => void
  onCancel: () => void
}

function personLabel(person: DraftPerson) {
  return [person.displayName, person.detail].filter(Boolean).join(' · ')
}

function PersonIdentity({ person }: { person: DraftPerson }) {
  if (!person.showIdentity) return null
  return <details className="assistant-draft-identity">
    <summary aria-label={personLabel(person) + ' 소속 번호 보기'}>소속 번호 보기</summary>
    <small>{person.memberId}</small>
  </details>
}

export function DraftFollowupCard({
  inConversation = false, scheduleNotice, onEdit, promptInput,
  draft, result, disabled, searching, pendingInput, onSelect, onRemove, onDismiss, onRetry, canRetry, onDueDate, onOpen, onCancel,
}: Props) {
  const { command, dueDate } = draft
  const selected = Array.isArray(draft.selected) ? draft.selected : []
  const candidates = Array.isArray(result?.items) ? result.items : []
  const picking = result && !result.additional
  const editing = useRef<{ prompt: string; start: number }>()
  useEffect(() => {
    const edit = editing.current, input = promptInput.current
    editing.current = undefined
    if (edit && input?.matches(':focus') && input.value === edit.prompt.replace(/\r\n?/g, '\n'))
      input.setSelectionRange(edit.start, input.value.length)
  })
  function editField(field: DraftEditField) {
    const input = promptInput.current
    if (!input || input.disabled || (input.value && !picking)) return
    editing.current = onEdit(field)
    if (editing.current) input.focus()
  }
  const message = command.kind === 'messageDraft'
  const role = message ? '받는 사람' : '제출 대상'
  const heading = message ? '작성 중인 메시지' : '작성 중인 수합'
  const missingContent = command.kind === 'messageDraft' ? !command.body : !command.title
  const manualNotice = scheduleNotice && message && missingContent
  const pendingName = draft.pendingNames?.[0]
  function pick(person: DraftPerson) {
    onSelect(person)
    if (missingContent && !draft.pendingNames?.[1]) promptInput.current?.focus()
  }
  const nextQuestion = picking || searching ? '' : pendingName ? `확인할 교사 이름은 “${pendingName}”입니다.` :
    missingContent ? (manualNotice ? '' : message ? '메시지 본문을 적어 주세요.' : '수합 제목을 적어 주세요.') :
    !message && !dueDate ? '제출 기한은 언제인가요?' :
    selected.length ? '' :
    message ? '누구에게 보낼까요? 교사 이름을 적어 주세요.' : '누가 제출하나요? 교사 이름을 적어 주세요.'

  const candidateList = result && <>
    {candidates.length ? <ul className="assistant-resource-list">
      {candidates.map(person => {
        const isSelected = !draft.replaceSelection && selected.some(item => item.memberId === person.memberId)
        return <li key={person.memberId}><button type="button" disabled={disabled || isSelected} onClick={() => pick(person)}>
          <strong>{personLabel(person)}</strong><span className="assistant-resource-open">{isSelected ? '선택됨' : '선택'}</span>
        </button><PersonIdentity person={person} /></li>
      })}
    </ul> : <p role="status">일치하는 교사가 없습니다. 다른 이름으로 찾아보세요.</p>}
    {result.hasMore && <p className="assistant-hint">일부 결과를 표시했습니다. 이름을 더 자세히 적어 주세요.</p>}
  </>
  return <section className="assistant-workspace-result assistant-draft-followup" aria-label={heading}>
    <style>{styles}</style>
    <div className="assistant-workspace-result-heading"><h3>{heading}</h3><span>미저장</span></div>
    {manualNotice ? <p role="status">일정 정보를 자동으로 옮길 수 없어 안내 본문을 직접 입력해 주세요.</p> : command.kind === 'messageDraft'
      ? <p className="assistant-text">{command.body}</p>
      : <><strong>{command.title}</strong>{command.instructions && <p className="assistant-text">{command.instructions}</p>}
          <p>제출 기한 · {dueDate ? <time dateTime={dueDate}>{dueDate}</time> : '미입력'}</p></>}
    {!dueDate && command.firstTurn?.dateIssue && <p>{command.firstTurn.dateIssue}</p>}
    <div className="assistant-draft-edits" role="group" aria-label="초안 항목 수정">
      {draftEditChoices(draft).map(({ field, label }) =>
        <button type="button" key={field} disabled={disabled || (pendingInput && !picking)}
          onClick={() => editField(field)}>{label}</button>)}
    </div>
    <p>{role} · {selected.length}명</p>
    {draft.replaceSelection && <p role="status">새 교사를 선택하면 기존 {role}을 교체합니다.</p>}
    {selected.length > 0 && <ul className="assistant-draft-people" aria-label={role + ' 선택 목록'}>
      {selected.map(person => <li key={person.memberId}><span>{personLabel(person)}</span>
        <button type="button" className="assistant-quiet" disabled={disabled} onClick={() => onRemove(person.memberId)}
          aria-label={personLabel(person) + ' 선택 해제'}>선택 해제</button>
        <PersonIdentity person={person} /></li>)}
    </ul>}
    {searching && <p role="status">교사를 찾고 있습니다.</p>}
    {result?.additional && <details className="assistant-draft-additional">
      <summary>“{result.query}” 검색 결과에서 더 선택</summary>
      {candidateList}
    </details>}
    {picking && <section aria-label="교사 검색 결과">
      <p>“{result.query}” 검색 결과{draft.pendingNames && draft.pendingNames.length > 1 &&
        <span className="assistant-hint"> · 다음 {draft.pendingNames.length - 1}명</span>}</p>
      {candidateList}
      <button type="button" className="assistant-quiet" disabled={disabled} onClick={onDismiss}>{pendingName ? '이 이름 건너뛰기' : '검색 닫기'}</button>
    </section>}
    {!result && !searching && pendingName && <div className="assistant-actions">
      <button type="button" className="assistant-quiet" disabled={disabled || !canRetry} onClick={onRetry}>이 이름 다시 찾기</button>
      <button type="button" className="assistant-quiet" disabled={disabled || !canRetry} onClick={onDismiss}>이 이름 건너뛰기</button>
    </div>}
    {nextQuestion && <p role="status">{nextQuestion}</p>}
    {(picking || (nextQuestion && !pendingName)) && !message && !missingContent && !dueDate &&
      <div className="assistant-time-choices" role="group" aria-label="제출 기한 선택">
        {['오늘', '내일', '모레'].map(answer => {
          const fields = parseDraftReply(draft, answer)
          return fields.kind === 'fields' && fields.dueDate &&
            <button type="button" key={answer} disabled={disabled || (pendingInput && !picking)} onClick={() => onDueDate(answer)}>
              {answer}<small>{fields.dueDate.slice(5).replace('-', '/')}</small>
            </button>
        })}
      </div>}
    <div className="assistant-actions">
      <button type="button" className="assistant-primary" disabled={disabled || pendingInput || picking || searching || Boolean(pendingName) || missingContent}
        onClick={onOpen}>{inConversation ? '첨부·최종 검토로 계속' : '작성 화면에서 확인'}</button>
      <button type="button" className="assistant-quiet" disabled={disabled} onClick={onCancel}>이어 입력 취소</button>
    </div>
  </section>
}
