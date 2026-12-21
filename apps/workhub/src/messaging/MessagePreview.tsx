import { useEffect, useRef } from 'react'
import type { MessageAttempt } from './composer'
import { recipientLabel } from './deliveries'

interface PreviewProps {
  attempt: MessageAttempt
  busy: boolean
  blocked?: boolean
  retry?: boolean
  onConfirm: () => void
  onEdit: () => void
}

export function MessagePreview(props: PreviewProps) {
  const { attempt } = props
  if (!attempt || !attempt.command || !Array.isArray(attempt.recipientNames) || attempt.recipientNames.some(name => typeof name !== 'string')
    || attempt.recipientSnapshots !== undefined && (!Array.isArray(attempt.recipientSnapshots) || attempt.recipientSnapshots.some(person => !person || typeof person.name !== 'string' || typeof person.department !== 'string' || typeof person.memberId !== 'string'))
    || attempt.attachments !== undefined && (!Array.isArray(attempt.attachments) || attempt.attachments.some(file => !file || typeof file.name !== 'string' || typeof file.bytes !== 'number'))) {
    return <section className="messaging-status" role="alert">보낼 내용을 확인하지 못했습니다. 작성 화면에서 다시 확인해 주세요.</section>
  }
  return <MessagePreviewContent {...props} />
}

function MessagePreviewContent({ attempt, busy, onConfirm, onEdit, blocked, retry }: PreviewProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block: 'nearest' }) }, [attempt.key])
  const sent = attempt.command
  if (sent.kind !== 'start' && sent.kind !== 'reply') return null
  const duplicateNames = attempt.recipientSnapshots?.filter(person => attempt.recipientSnapshots!.some(other => other.memberId !== person.memberId && other.name === person.name)) ?? []
  const singleRecipient = attempt.recipientNames.length === 1 && attempt.recipientSnapshots?.length === 1 ? attempt.recipientSnapshots[0] : null
  return <section className="messaging-preview" aria-label="보내기 전 확인"><h3 tabIndex={-1} ref={heading}>보내기 전 확인</h3>
    {sent.kind === 'start' && sent.mode !== 'direct' && <p>{sent.mode === 'individual' ? '각 교사와의 개별 대화로 보냅니다. 받는 사람끼리는 서로의 명단을 보지 않습니다.' : '참여자가 함께 보는 단체 대화입니다. 참여자 이름과 답장이 서로에게 보입니다.'}</p>}
    <dl>
      <dt>받는 사람 · {attempt.recipientNames.length}명</dt>
      <dd>{singleRecipient ? recipientLabel(singleRecipient) : attempt.recipientNames.join(', ')}</dd>
      {sent.kind === 'start' && sent.title && <><dt>대화 제목</dt><dd>{sent.title}</dd></>}
      {sent.body && <><dt>보낼 내용</dt><dd className="messaging-body">{sent.body}</dd></>}
    </dl>
    {duplicateNames.length > 0 && <p className="messaging-recipient-disambiguation">같은 이름의 교사를 확인해 주세요: {duplicateNames.map(person => recipientLabel(person, duplicateNames)).join(', ')}</p>}
    {attempt.recipientSnapshots && <details className="messaging-record-details"><summary>받는 사람 소속 정보</summary><ul className="messaging-recipient-identities" aria-label="받는 사람 소속 확인">{attempt.recipientSnapshots.map(person => <li key={person.memberId}>{recipientLabel(person, attempt.recipientSnapshots)}<small>소속 번호: {person.memberId}</small></li>)}</ul></details>}
    {Boolean(attempt.attachments?.length) && <div><h4>함께 보낼 파일</h4><ul>{attempt.attachments!.map(file => <li key={file.id}>{file.name} · {file.bytes.toLocaleString()}바이트</li>)}</ul></div>}
    {blocked && <p role="status">대화와 수신 가능 여부를 확인한 뒤 보낼 수 있습니다.</p>}
    <div className="messaging-actions">
      <button type="button" className="messaging-primary" disabled={busy || blocked} onClick={onConfirm}>
        {busy ? '전송 결과 확인 중…' : retry ? '같은 내용 다시 보내기' : '확인한 내용 보내기'}
      </button>
      <button type="button" disabled={busy} onClick={onEdit}>내용 수정</button>
    </div>
  </section>
}
