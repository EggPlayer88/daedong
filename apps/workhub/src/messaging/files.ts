import type { SupabaseConnection } from '../connection/supabase-connection'
import { ContractError } from '../contracts'
import { activeAt } from '../domain'
import { recoveryScope } from '../services/recovery-scope'
import type { FilePolicy } from '../files/contracts'
import { checkMetadata, checkSignature, extensionOf, messagePolicy, transferLimits } from './attachment-policy'
import { fileOperation } from '../files/validation'
import { MessagingError, type MessageAttachment, type MessagingScope } from './contracts'
import { canonical, envelope, exact, identifier, checkedAttachment } from './validation'
import { messageOperation } from './deadline'

export interface MessageFileReadiness { available: boolean; reason: 'ready' | 'database_missing' | 'storage_missing' | 'verification_missing' | 'disabled'; policy: FilePolicy | null }
export interface MessageFileIntent { fileId: string; bucket: 'workhub-message-files'; path: string; expiresAt: string; state: 'awaiting_upload' | 'pending_basic' | 'ready' }
export interface MessageFileStatus { fileId: string; state: 'awaiting_upload' | 'pending_basic' | 'ready' | 'rejected'; storageObjectId: string | null; file: MessageAttachment | null }
// 이 종료 표시는 prepare의 검증된 업무 응답에서만 만든다. 다른 단계의 충돌은 종료를 뜻하지 않는다.
export class MessageFileReservationEndedError extends MessagingError {
  constructor() { super('CONFLICT'); this.name = 'MessageFileReservationEndedError'; this.message = '이 첨부는 확인에서 거절되었거나 업로드 기한이 지났습니다. 원본을 확인한 뒤 다시 선택해 주세요.' }
}
export interface MessageFileServer {
  readiness(memberId: string): Promise<MessageFileReadiness>
  prepare(memberId: string, file: File, policy: FilePolicy, requestKey: string, options?: { replayOnly?: boolean }): Promise<MessageFileIntent>
  upload(memberId: string, intent: MessageFileIntent, file: File): Promise<void>
  complete(memberId: string, fileId: string, requestKey: string): Promise<MessageFileStatus>
  status(memberId: string, fileId: string, expected?: { file: File; policy: FilePolicy }): Promise<MessageFileStatus>
  download(memberId: string, threadId: string, messageId: string, file: MessageAttachment): Promise<Blob>
}
export interface MessageFilePort {
  upload(bucket: string, path: string, file: File): Promise<void>
  download(bucket: string, path: string): Promise<Blob>
  check(input: { memberId: string; fileId: string; requestKey: string }, expectedUserId: string): Promise<unknown>
}
const invalid = (): never => { throw new MessagingError('INVALID_RESPONSE') }
export function messageFileReadiness(value: unknown): MessageFileReadiness {
  const version = value !== null && typeof value === 'object' && 'formats' in value ? value.formats : undefined
  const transfer = version === 'message_files_v3'
  const expanded = transfer || version === 'message_files_v2'
  const v = exact(value, transfer ? ['available', 'reason', 'policy', 'formats', 'maxTotalBytes'] : expanded ? ['available', 'reason', 'policy', 'formats'] : ['available', 'reason', 'policy'])
  if (!['ready', 'database_missing', 'storage_missing', 'verification_missing', 'disabled'].includes(String(v.reason)) || v.available !== (v.reason === 'ready')) return invalid()
  let policy: FilePolicy | null = null
  if (v.policy !== null) {
    if (transfer && v.maxTotalBytes !== transferLimits.bytes) return invalid()
    policy = messagePolicy(v.policy, expanded, transfer)
  }
  if (v.available !== Boolean(policy) || (expanded && !v.available)) return invalid()
  return { available: v.available as boolean, reason: v.reason as MessageFileReadiness['reason'], policy }
}
function location(value: unknown, scope: MessagingScope, fileId: string, name: string): { bucket: 'workhub-message-files'; path: string } {
  const v = exact(value, ['bucket', 'path'])
  // 문서 수합과 메시지 첨부는 다른 권한 원장이다. 서버가 발급한 전용 경로만 받는다.
  if (v.bucket !== 'workhub-message-files' || v.path !== `${scope.schoolId}/${scope.memberId}/${fileId}/original.${extensionOf(name)}`) return invalid()
  return { bucket: v.bucket, path: v.path as string }
}
function intent(value: unknown, scope: MessagingScope, name: string): MessageFileIntent {
  const v = exact(value, ['fileId', 'bucket', 'path', 'expiresAt', 'state']), fileId = identifier(v.fileId)
  if (!['awaiting_upload', 'pending_basic', 'ready'].includes(String(v.state)) || typeof v.expiresAt !== 'string' || !Number.isFinite(Date.parse(v.expiresAt))) return invalid()
  return { fileId, ...location({ bucket: v.bucket, path: v.path }, scope, fileId, name), expiresAt: v.expiresAt, state: v.state as MessageFileIntent['state'] }
}
export const messageAttachment = checkedAttachment
export function messageFileStatus(value: unknown, fileId: string): MessageFileStatus {
  const v = exact(value, ['fileId', 'state', 'storageObjectId', 'file'])
  if (v.fileId !== fileId || !['awaiting_upload', 'pending_basic', 'ready', 'rejected'].includes(String(v.state))) return invalid()
  const file = v.file === null ? null : messageAttachment(v.file), storageObjectId = v.storageObjectId === null ? null : identifier(v.storageObjectId)
  if ((v.state === 'ready' && (!file || !storageObjectId)) || (v.state !== 'ready' && file !== null) || (file && file.id !== fileId)) return invalid()
  return { fileId, state: v.state as MessageFileStatus['state'], storageObjectId, file }
}
// 이미 한도가 확인된 원본을 한 버퍼로 읽는다. 여러 파일을 차례로 확인할 때 청크 배열과 복사본을 함께 두지 않는다.
async function readMessageBytes(blob: Blob, maximum: number, operation: { guard(): void; onStop(callback: () => void): void }) {
  operation.guard()
  if (!(blob instanceof Blob) || blob.size < 1 || blob.size > maximum) return invalid()
  const buffer = typeof FileReader === 'undefined' ? await blob.arrayBuffer() : await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    operation.onStop(() => reader.abort())
    reader.onerror = reader.onabort = () => reject(new MessagingError('QUERY_FAILED'))
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new MessagingError('INVALID_INPUT'))
    reader.readAsArrayBuffer(blob)
  })
  operation.guard()
  if (buffer.byteLength !== blob.size || buffer.byteLength > maximum) return invalid()
  return new Uint8Array(buffer)
}

export function createMessageFileServer(connection: SupabaseConnection, options: { port?: MessageFilePort; timeoutMs?: number } = {}): MessageFileServer {
  const timeoutMs = options.timeoutMs ?? 55000
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new MessagingError('INVALID_INPUT')
  type Scope = MessagingScope & { accessStamp: string }
  const issued = new Map<string, { scope: Scope; intent: MessageFileIntent; metadata: { name: string; claimedBytes: number; claimedSha256: string } }>(), payloads = new Map<string, string>()
  let portPromise: Promise<MessageFilePort> | undefined
  const port = () => portPromise ??= options.port ? Promise.resolve(options.port) : import('./legacy-message-files').then(module => module.legacyMessageFiles)
  function scopeFor(memberId: string): Scope {
    identifier(memberId)
    const info = connection.info(), member = info.memberships.find(item => item.id === memberId)
    if (!member || !activeAt(member, info.basisDate) || !info.schools.some(item => item.id === member.schoolId)) throw new MessagingError('INACTIVE_MEMBERSHIP')
    return { schoolId: member.schoolId, memberId, userId: member.userId, accessStamp: recoveryScope(member) }
  }
  // 고정된 네 필드를 직접 비교해 파일마다 반복되는 소속 확인에 언어별 정렬이 개입하지 않게 한다.
  function current(scope: Scope) {
    try {
      const now = scopeFor(scope.memberId)
      if (now.memberId === scope.memberId && now.schoolId === scope.schoolId &&
          now.userId === scope.userId && now.accessStamp === scope.accessStamp) return
    } catch { /* 현재 소속을 확인할 수 없는 경우도 중단한다. */ }
    throw new MessagingError('CANCELLED')
  }
  async function identity(scope: Scope, guard: () => void) {
    guard(); current(scope)
    const user = await connection.getIdentity()
    guard(); current(scope)
    if (!user || user.userId !== scope.userId) throw new MessagingError('CANCELLED')
    if (!user.approved) throw new MessagingError('FORBIDDEN')
  }
  function mapped(failure: unknown, writing: boolean): MessagingError {
    if (failure instanceof MessageFileReservationEndedError) return failure
    if (failure instanceof MessagingError) return new MessagingError(writing && ['QUERY_FAILED', 'INVALID_RESPONSE'].includes(failure.code) ? 'RESULT_UNKNOWN' : failure.code)
    if (failure instanceof ContractError && ['FORBIDDEN', 'INACTIVE_MEMBERSHIP', 'CANCELLED', 'NOT_FOUND', 'CONFLICT', 'IDEMPOTENCY_CONFLICT', 'INVALID_INPUT'].includes(failure.code)) return new MessagingError(failure.code as MessagingError['code'])
    return new MessagingError(writing ? 'RESULT_UNKNOWN' : 'QUERY_FAILED')
  }
  async function run<T>(scope: Scope, execute: (guard: () => void) => Promise<T>, writing: boolean): Promise<T> {
    try {
      return await messageOperation(timeoutMs, writing, async guard => {
        await identity(scope, guard)
        guard()
        let result: T | undefined, failure: unknown, rejected = false
        try { result = await execute(guard) } catch (error) { rejected = true; failure = error }
        guard()
        try { await identity(scope, guard) }
        catch (error) { guard(); if (writing) throw new MessagingError('CANCELLED'); throw error }
        guard()
        if (rejected) throw failure
        return result as T
      })
    } catch (error) { current(scope); throw mapped(error, writing) }
  }
  async function rpc<T>(scope: Scope, name: string, args: Record<string, unknown>, parse: (value: unknown) => T, writing = false) {
    return run(scope, async guard => {
      guard()
      const raw = await connection.rpcVerified(name, { p_member_id: scope.memberId, ...args })
      guard()
      return parse(envelope(raw, scope))
    }, writing)
  }
  function remember(scope: Scope, action: string, key: string, payload: unknown) {
    identifier(key)
    const entry = `${canonical(scope)}:${action}:${key}`, prior = payloads.get(entry), serialized = canonical(payload)
    if (prior !== undefined && prior !== serialized) throw new MessagingError('IDEMPOTENCY_CONFLICT')
    payloads.set(entry, serialized)
  }
  async function metadata(file: File, policy: FilePolicy) {
    try {
      const ext = checkMetadata(file, policy)
      return await fileOperation(undefined, timeoutMs, async operation => {
        const bytes = await readMessageBytes(file, policy.maxFileBytes, operation); checkSignature(bytes, ext)
        const hash = await crypto.subtle.digest('SHA-256', bytes); operation.guard()
        return { name: file.name, claimedBytes: bytes.byteLength, claimedSha256: [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') }
      })
    } catch { throw new MessagingError('INVALID_INPUT') }
  }
  function status(value: unknown, scope: Scope, fileId: string) {
    const result = messageFileStatus(value, fileId), prior = issued.get(fileId)
    if (prior && canonical(prior.scope) !== canonical(scope)) return invalid()
    if (result.file && prior && (result.file.name !== prior.metadata.name || result.file.bytes !== prior.metadata.claimedBytes || result.file.sha256 !== prior.metadata.claimedSha256)) return invalid()
    return result
  }
  return {
    readiness(memberId) { const scope = scopeFor(memberId); return rpc(scope, 'workhub_message_file_readiness', {}, messageFileReadiness) },
    async prepare(memberId, file, policy, requestKey, prepareOptions = {}) {
      const scope = scopeFor(memberId), claimed = await run(scope, () => metadata(file, policy), false)
      const args = { p_file: claimed, p_request_key: requestKey, p_replay_only: prepareOptions.replayOnly === true }
      remember(scope, 'prepare', requestKey, { p_file: claimed, p_request_key: requestKey })
      const result = await run(scope, async guard => {
        guard()
        const raw = await connection.rpcVerified('workhub_message_file_prepare', { p_member_id: scope.memberId, ...args })
        guard()
        let data: unknown
        try { data = envelope(raw, scope) } catch (error) {
          // P3 prepare의 CONFLICT는 이미 거절되었거나 만료된 원 예약이다. 운송 오류와 범용 CONFLICT를 섞지 않는다.
          if (error instanceof MessagingError && error.code === 'CONFLICT') throw new MessageFileReservationEndedError()
          throw error
        }
        return intent(data, scope, claimed.name)
      }, true), previous = issued.get(result.fileId)
      if (previous && (canonical(previous.scope) !== canonical(scope) || canonical(previous.metadata) !== canonical(claimed) || previous.intent.bucket !== result.bucket || previous.intent.path !== result.path)) throw new MessagingError('RESULT_UNKNOWN')
      issued.set(result.fileId, { scope, intent: structuredClone(result), metadata: claimed }); return result
    },
    async upload(memberId, reservation, file) {
      const scope = scopeFor(memberId), saved = issued.get(reservation.fileId)
      if (!saved || canonical(saved.scope) !== canonical(scope) || canonical(saved.intent) !== canonical(reservation) || reservation.state !== 'awaiting_upload' || Date.parse(reservation.expiresAt) <= Date.now()) throw new MessagingError('INVALID_INPUT')
      const claimed = await run(scope, () => metadata(file, { extensions: [extensionOf(saved.metadata.name)], maxFileBytes: saved.metadata.claimedBytes, maxFiles: 1 }), false)
      if (canonical(claimed) !== canonical(saved.metadata)) throw new MessagingError('INVALID_INPUT')
      await run(scope, async guard => {
        const files = await port(); guard(); current(scope)
        await files.upload(reservation.bucket, reservation.path, file); guard()
      }, true)
    },
    async complete(memberId, fileId, requestKey) {
      const scope = scopeFor(memberId); identifier(fileId); remember(scope, 'complete', requestKey, { fileId })
      const initial = await rpc(scope, 'workhub_message_file_complete', { p_file_id: fileId, p_request_key: requestKey }, value => status(value, scope, fileId), true)
      if (initial.state !== 'pending_basic') return initial
      return run(scope, async guard => {
        const files = await port(); guard(); current(scope)
        const raw = await files.check({ memberId, fileId, requestKey }, scope.userId); guard()
        return status(envelope(raw, scope), scope, fileId)
      }, true)
    },
    async status(memberId, fileId, expected) {
      const scope = scopeFor(memberId); identifier(fileId)
      // 화면을 다시 열면 예약 캐시가 비어 있을 수 있다. 복구한 파일 원본과 응답의 메타데이터를 다시 대조한다.
      const claimed = expected ? await run(scope, () => metadata(expected.file, expected.policy), false) : undefined
      return rpc(scope, 'workhub_message_file_status', { p_file_id: fileId }, value => {
        const result = status(value, scope, fileId)
        if (claimed && result.file && (result.file.name !== claimed.name || result.file.bytes !== claimed.claimedBytes || result.file.sha256 !== claimed.claimedSha256)) return invalid()
        return result
      })
    },
    async download(memberId, threadId, messageId, file) {
      const scope = scopeFor(memberId), expected = messageAttachment(file), args = { p_thread_id: identifier(threadId), p_message_id: identifier(messageId), p_file_id: expected.id }
      function access(value: unknown) {
        const v = exact(value, ['threadId', 'messageId', 'file', 'bucket', 'path', 'ownerMemberId', 'storageObjectId'])
        if (v.threadId !== threadId || v.messageId !== messageId || canonical(messageAttachment(v.file)) !== canonical(expected)) return invalid()
        const ownerMemberId = identifier(v.ownerMemberId), storageObjectId = identifier(v.storageObjectId)
        return { ...location({ bucket: v.bucket, path: v.path }, { ...scope, memberId: ownerMemberId }, expected.id, expected.name), storageObjectId }
      }
      const locationBefore = await rpc(scope, 'workhub_message_file_access', args, access)
      const blob = await run(scope, async guard => {
        const files = await port(); guard(); current(scope)
        const result = await files.download(locationBefore.bucket, locationBefore.path); guard()
        return result
      }, false)
      await run(scope, () => fileOperation(undefined, timeoutMs, async operation => {
        if (!(blob instanceof Blob) || blob.size !== expected.bytes) return invalid()
        const bytes = await readMessageBytes(blob, expected.bytes, operation), hash = await crypto.subtle.digest('SHA-256', bytes); operation.guard()
        if ([...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('') !== expected.sha256) return invalid()
      }), false)
      const locationAfter = await rpc(scope, 'workhub_message_file_access', args, access)
      if (canonical(locationBefore) !== canonical(locationAfter)) return invalid()
      return blob
    },
  }
}
