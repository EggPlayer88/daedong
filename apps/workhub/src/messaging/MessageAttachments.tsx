import { useEffect, useId, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import type { MessageAttachment } from './contracts'
import { MessagingError } from './contracts'
import { newMessageKey } from './composer'
import { MessageFileReservationEndedError, type MessageFileReadiness, type MessageFileServer, type MessageFileStatus } from './files'
import { checkMetadata, maxBytes, transferLimits, transferPolicy } from './attachment-policy'
import type { FilePolicy } from '../files/contracts'

interface UploadAttempt { file: File; rest?: File[]; prepareKey: string; completeKey: string; policy: FilePolicy; fileId?: string }
export interface MessageAttachmentsProps {
  server: MessageFileServer; member: Membership; enabled: boolean; disabled: boolean
  files: MessageAttachment[]; onChange: (files: MessageAttachment[]) => void; onLockChange: (locked: boolean) => void
}
function restoredUpload(raw: unknown): UploadAttempt | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<UploadAttempt>
  if (!(value.file instanceof Blob) || typeof value.file.name !== 'string' || typeof value.prepareKey !== 'string' || typeof value.completeKey !== 'string' || !value.policy) return null
  if (value.fileId !== undefined && (typeof value.fileId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.fileId))) return null
  return value as UploadAttempt
}
export function MessageAttachments({ server, member, enabled, disabled, files, onChange, onLockChange }: MessageAttachmentsProps) {
  const recovery = usePendingRequest(member, 'messagingFile')
  const [pending, setPending] = useState<UploadAttempt | null>(() => restoredUpload(recovery.request?.command))
  const [readiness, setReadiness] = useState<MessageFileReadiness | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0)
  const alive = useRef(true), inFlight = useRef(false), id = useId(), currentFiles = useRef(files)
  const currentScope = useRef(recoveryScope(member))
  currentScope.current = recoveryScope(member)
  currentFiles.current = files
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { onLockChange(busy || Boolean(pending)); return () => onLockChange(false) }, [busy, pending, onLockChange])
  useEffect(() => {
    let current = true
    setReadiness(null)
    if (!enabled) return
    void Promise.resolve().then(() => server.readiness(member.id)).then(value => { if (current) { setReadiness(value); setError('') } }).catch(() => { if (current) setError('첨부 파일 연결을 확인하지 못했습니다. 메시지 내용은 그대로 남아 있습니다.') })
    return () => { current = false }
  }, [server, member.id, enabled, attempt])
  function nextUpload(file: File, rest: File[], policy: FilePolicy): UploadAttempt {
    return { file, rest, prepareKey: newMessageKey(), completeKey: newMessageKey(), policy: structuredClone(policy) }
  }

  async function upload(uploadAttempt: UploadAttempt, recovering = false) {
    if (inFlight.current || ((!readiness?.available || !readiness.policy) && !recovering)) return
    const ext = uploadAttempt.file.name.split('.').pop()?.toLowerCase() ?? ''
    // 이전에 허용된 형식이 꺼졌을 때는 예약 기록만 조회하고 새 업로드를 시작하지 않는다.
    const removed = readiness?.available && readiness.policy && !readiness.policy.extensions.includes(ext)
    const readOnly = !readiness?.available || !readiness.policy || Boolean(removed)
    const startedScope = recoveryScope(member), current = () => alive.current && currentScope.current === startedScope
    let stage: 'prepare' | 'status' | 'complete' | 'upload' = recovering && uploadAttempt.fileId ? 'status' : 'prepare'
    let next: UploadAttempt | undefined
    const remaining = uploadAttempt.rest ?? []
    const stopped = remaining.length ? ` 나머지 ${remaining.length}개는 다시 선택해 주세요.` : ''
    inFlight.current = true; setBusy(true); setError(''); setNotice('')
    setPending(uploadAttempt); recovery.put({ key: uploadAttempt.prepareKey, command: uploadAttempt })
    try {
      // 확인한 파일 ID를 먼저 조회한다. 거절된 예약을 prepare로 다시 열어 반복 충돌하는 일을 막는다.
      let status: MessageFileStatus | undefined = recovering && uploadAttempt.fileId
        ? await server.status(member.id, uploadAttempt.fileId, { file: uploadAttempt.file, policy: uploadAttempt.policy }) : undefined
      if (!current()) return
      if (!status || (status.state !== 'ready' && status.state !== 'rejected' && !readOnly)) {
        stage = 'prepare'
        const reservation = await server.prepare(member.id, uploadAttempt.file, uploadAttempt.policy, uploadAttempt.prepareKey, { replayOnly: Boolean(uploadAttempt.fileId) || readOnly })
        if (!current()) return
        if (uploadAttempt.fileId && uploadAttempt.fileId !== reservation.fileId) throw new MessagingError('RESULT_UNKNOWN')
        const identified = { ...uploadAttempt, fileId: reservation.fileId }
        recovery.put({ key: identified.prepareKey, command: identified })
        setPending(identified)
        stage = readOnly ? 'status' : 'complete'
        status = readOnly ? await server.status(member.id, reservation.fileId, { file: uploadAttempt.file, policy: uploadAttempt.policy }) : await server.complete(member.id, reservation.fileId, uploadAttempt.completeKey)
        if (!current()) return
        if (status.state === 'awaiting_upload' && !readOnly) {
          stage = 'upload'
          await server.upload(member.id, reservation, uploadAttempt.file)
          if (!current()) return
          stage = 'complete'
          status = await server.complete(member.id, reservation.fileId, uploadAttempt.completeKey)
        }
      }
      if (!current()) return
      if (status.state === 'ready' && status.file) {
        if (removed) {
          recovery.remove(uploadAttempt.prepareKey)
          setPending(null)
          setError('파일 확인은 완료됐지만 학교에서 이 형식의 새 첨부를 중지했습니다. 다른 파일을 선택해 주세요.' + stopped)
          return
        }
        const current = currentFiles.current
        if (!current.some(item => item.id === status.file!.id)) {
          currentFiles.current = [...current, status.file]
          onChange(currentFiles.current)
        }
        if (remaining.length && !readOnly && readiness?.policy) {
          const error = selectionError(remaining, readiness.policy)
          if (error) setError(error + stopped)
          else next = nextUpload(remaining[0], remaining.slice(1), readiness.policy)
        } else if (remaining.length) setError('첨부 연결을 다시 확인해 주세요.' + stopped)
        recovery.remove(uploadAttempt.prepareKey); setPending(null); setNotice('파일의 기본 확인을 마쳤습니다. 메시지를 보내기 전까지 상대방에게 전달되지 않습니다.')
      } else if (status.state === 'rejected') {
        recovery.remove(uploadAttempt.prepareKey); setPending(null); setError('이 첨부는 확인에서 거절되었거나 업로드 기한이 지났습니다. 원본을 확인한 뒤 다시 선택해 주세요.' + stopped)
      } else setError('파일 확인이 아직 끝나지 않았습니다. 같은 파일과 요청 번호로 다시 확인해 주세요.')
    } catch (failure) {
      if (!current()) return
      const problem = failure instanceof MessagingError ? failure : new MessagingError('RESULT_UNKNOWN')
      setError(problem.message)
      // 전송 실패·잘못된 응답·계정 갱신은 저장 여부를 뜻하지 않는다. 원본과 키를 보관한다.
      // 접수 뒤 권한·상태 조회가 실패한 경우에도 결과를 추정해 원본과 키를 지우지 않는다.
      if (problem instanceof MessageFileReservationEndedError || (!recovering && !uploadAttempt.fileId && stage === 'prepare' && problem.code === 'INVALID_INPUT')) { setError(problem.message + stopped); setPending(null); recovery.remove(uploadAttempt.prepareKey) }
    } finally { inFlight.current = false; if (current() && !next) setBusy(false) }
    // 한 번에 한 파일만 읽고 예약한다. 응답이 끊기면 나머지는 같은 탭에서만 보관한다.
    if (next && current()) await upload(next)
  }
  function selectionError(batch: File[], policy: FilePolicy) {
    const existing = currentFiles.current
    if (existing.length + batch.length > policy.maxFiles) return `한 메시지에 최대 ${policy.maxFiles}개까지 첨부할 수 있습니다.`
    const names = new Set(existing.map(item => item.name.normalize('NFC').toLowerCase()))
    let bytes = existing.reduce((total, item) => total + item.bytes, 0)
    for (const file of batch) {
      const name = file.name.normalize('NFC').toLowerCase()
      if (names.has(name)) return `같은 이름의 파일이 있습니다. ${file.name}`
      names.add(name)
      try { checkMetadata(file, policy) } catch { return `${file.name} 파일의 형식·이름·용량을 확인해 주세요.` }
      bytes += file.size
    }
    if (transferPolicy(policy.extensions) && bytes > transferLimits.bytes)
      return `첨부 합계가 ${sizeLabel(transferLimits.bytes)}를 넘습니다. 메시지를 나눠 보내 주세요.`
    return ''
  }
  function select(batch: File[]) {
    if (!batch.length || !readiness?.policy || inFlight.current) return
    const problem = selectionError(batch, readiness.policy)
    if (problem) { setNotice(''); setError(problem); return }
    void upload(nextUpload(batch[0], batch.slice(1), readiness.policy))
  }
  function sizeLabel(bytes: number) {
    if (bytes < 1024*1024) return bytes.toLocaleString() + '바이트'
    return (bytes / 1024 / 1024).toLocaleString(undefined, { maximumFractionDigits: 2 }) + 'MiB'
  }
  const available = enabled && readiness?.available && readiness.policy
  const expanded = available && available.extensions.length > 1
  const transfer = available && transferPolicy(available.extensions)
  const limits = new Map<number,string[]>()
  if (available) for (const ext of available.extensions) {
    const size = Math.min(available.maxFileBytes, maxBytes(ext))
    limits.set(size, [...(limits.get(size) ?? []), ext.toUpperCase()])
  }
  const label = expanded ? '파일' : 'HWPX'
  return <section className="messaging-attachments" aria-label={`메시지 ${label} 첨부`}><h4 className="messaging-sr-only">{label} 첨부</h4>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {available ? <div className="messaging-attachment-control">
      <label htmlFor={`${id}-file`}>
        <span aria-hidden="true">＋ {label} 첨부</span>
        <input id={`${id}-file`} type="file" multiple={Boolean(transfer)} accept={available.extensions.map(ext => '.' + ext).join(',')} aria-label={expanded ? '첨부할 파일' : '첨부할 HWPX 파일'} aria-describedby={`${id}-policy`}
          disabled={disabled || busy || Boolean(pending) || files.length >= available.maxFiles}
          onChange={event => { select(Array.from(event.target.files ?? [])); event.currentTarget.value = '' }} />
      </label>
      <p id={`${id}-policy`} className="messaging-muted">
        최대 {available.maxFiles}개{transfer && <> · 합계 {sizeLabel(transferLimits.bytes)} 이하</>}
        {limits.size === 1 && <> · 파일당 {sizeLabel([...limits.keys()][0])} 이하</>}
        {transfer && <span>여러 파일을 한 번에 선택할 수 있습니다.</span>}
        {!transfer && expanded && <span>{available.extensions.map(ext => ext.toUpperCase()).join(' · ')}</span>}
        {!transfer && limits.size > 1 && [...limits].map(([limit, names]) =>
          <span key={limit}>{names.join(' · ')} 파일당 {sizeLabel(limit)} 이하</span>)}
      </p>
    </div> : <p className="messaging-muted">현재 파일 첨부 없이 메시지를 보낼 수 있습니다.</p>}
    {transfer && <details className="messaging-file-guide">
      <summary>첨부 가능한 파일과 용량</summary>
      {[...limits].map(([limit, names]) => <p key={limit}><strong>파일당 {sizeLabel(limit)} 이하</strong><br />{names.join(' · ')}</p>)}
      <p>실행 파일과 매크로 문서는 보낼 수 없습니다. 파일의 기본 구조를 확인합니다.</p>
      {available && available.extensions.includes('zip') && <p>암호나 중첩 압축이 없는 ZIP만 가능합니다. 안에 든 파일도 검사합니다.</p>}
    </details>}
    {enabled && !available && <button type="button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>첨부 연결 다시 확인</button>}
    {pending && <div className="messaging-status messaging-recovery"><p>{busy ? `${pending.file.name} 확인 중…` : `${pending.file.name} 파일의 결과를 확인해야 합니다.`}
      {Boolean(pending.rest?.length) && ` 대기 ${pending.rest?.length}개.`} 입력과 파일 원본은 현재 탭에만 보관됩니다. 연결 준비 전에는 이미 접수된 파일 상태만 조회합니다.</p><button type="button" disabled={busy || disabled} onClick={() => void upload(pending, true)}>{busy ? '파일 확인 중…' : '같은 파일 확인 계속하기'}</button></div>}
    {files.length > 0 && <ul>{files.map(file => <li key={file.id}><span>{file.name} · {file.bytes.toLocaleString()}바이트</span> <button type="button" disabled={disabled || busy || Boolean(pending)} onClick={() => onChange(files.filter(item => item.id !== file.id))} aria-label={`${file.name} 첨부에서 제외`}>제외</button></li>)}</ul>}
  </section>
}
