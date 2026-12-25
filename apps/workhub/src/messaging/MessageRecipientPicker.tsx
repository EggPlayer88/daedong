import { useId, useState, type ReactNode } from 'react'
import { recipientLabel, type DeliveryPerson } from './deliveries'

export const messageModeLabels = { direct: '1:1 메시지', group: '함께 보는 단체 대화', individual: '각자에게 개별 전송', reply: '기존 대화에 답장' }

// 접기·펼치기는 표시 상태만 바꾼다. 선택한 명부와 전송용 사본은 기존 작성기가 관리한다.
export function MessageRecipientPicker({ people, peers, mode, disabled, forceOpen = false, readOnly = false, onSelected, children }: {
  people: readonly DeliveryPerson[]; peers: readonly DeliveryPerson[]
  mode: keyof typeof messageModeLabels; disabled: boolean; forceOpen?: boolean; readOnly?: boolean
  onSelected?: () => void; children?: ReactNode | ((finish: () => void) => ReactNode)
}) {
  const selected = Array.isArray(people) ? people : []
  const known = Array.isArray(peers) ? peers : []
  const [editing, setEditing] = useState(selected.length === 0)
  const id = useId()
  const expanded = editing || selected.length === 0 || forceOpen
  // 많은 수신자가 작성란을 밀어내지 않게 한다. 선택 목록과 최종 확인에서는 전원을 대조할 수 있다.
  const labels = selected.map(person => recipientLabel(person, known))
  const compact = labels.length > 3
  const names = compact ? labels.slice(0, 2).join(', ') + ' 외 ' + (labels.length - 2) + '명' : labels.join(', ')
  const canToggle = !disabled && !forceOpen && selected.length > 0
  function finish() {
    // 1:1은 한 명을 명시적으로 선택한 순간 끝난다. 복구·AI 초안에는 적용하지 않는다.
    if (disabled || forceOpen) return
    setEditing(false)
    onSelected?.()
  }
  const summary = <span id={id + '-names'} className="messaging-recipient-summary">
    <span><strong>받는 사람</strong>{selected.length > 0 && <span>{selected.length}명</span>}</span>
    {names && <span className="messaging-recipient-names">{names}</span>}
    {(readOnly || !expanded) && <span className="messaging-recipient-mode">{messageModeLabels[mode]}</span>}
  </span>
  return <div className="messaging-recipient-picker">
    {readOnly ? summary : <details className="messaging-recipient-editor" open={expanded}>
      <summary aria-controls={id} aria-label={canToggle ? expanded ? '받는 사람 선택 접기' : '받는 사람 변경' : '받는 사람'}
        aria-disabled={!canToggle} aria-describedby={names ? id + '-names' : undefined}
        onClick={event => { event.preventDefault(); if (canToggle) setEditing(!expanded) }}>
        {summary}
        {canToggle && <span className="messaging-recipient-toggle" aria-hidden="true">{expanded ? '접기' : '변경'}</span>}
      </summary>
      <div id={id} className="messaging-recipient-options">
        {typeof children === 'function' ? children(finish) : children}
        {selected.length > 0 && mode !== 'direct' &&
          <button type="button" className="messaging-recipient-done" disabled={!canToggle} onClick={finish}>선택 완료</button>}
      </div>
    </details>}
    {readOnly && compact && <details className="messaging-record-details">
      <summary>받는 사람 모두 보기</summary><p>{labels.join(', ')}</p>
    </details>}
    {(mode === 'group' || mode === 'individual') &&
      <p className="messaging-mode-guidance">{mode === 'group' ? '참여자와 답장을 서로 볼 수 있습니다.' : '받는 사람마다 별도의 대화로 보냅니다.'}</p>}
  </div>
}
