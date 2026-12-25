import { sharedListener } from './share-message-channel'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { MessagingError } from './contracts'
import { envelope, exact, identifier, integer } from './validation'

export type UnreadThread = { threadId: string; sequence: number; count: number }
export type StreamSnapshot = { topic: string; items: UnreadThread[] }
export type SignalListener = (topic: string, wake: () => void, state: (connected: boolean) => void) => () => void

// 채널은 알림을 받는 용도다. 대화 선택·읽지 않은 수·순번은 항상 본인 RPC로 확인한다.
export function parseSnapshot(raw: unknown, member: Membership): StreamSnapshot | null {
  if (raw === null) return null
  const data = exact(envelope(raw, { schoolId: member.schoolId, userId: member.userId, memberId: member.id }), ['topic', 'items'])
  if (typeof data.topic !== 'string' || !/^wh-msg:[a-f0-9]{32}$/.test(data.topic) || !Array.isArray(data.items))
    throw new MessagingError('INVALID_RESPONSE')
  const seen = new Set<string>()
  const items = data.items.map(item => {
    const row = exact(item, ['threadId', 'sequence', 'count'])
    const threadId = identifier(row.threadId), sequence = integer(row.sequence, 1, 2147483647)
    if (seen.has(threadId)) throw new MessagingError('INVALID_RESPONSE')
    seen.add(threadId)
    return { threadId, sequence, count: integer(row.count, 1, sequence) }
  })
  return { topic: data.topic, items }
}

export type StreamEvents = {
  update: (rows: UnreadThread[], incoming: UnreadThread[], topic?: string) => void
  captureChime?: () => (() => void) | undefined
  status: (state: 'off' | 'waiting' | 'connected') => void
}

// 한 번에 한 조회만 허용한다. 구독 직전의 틈, 재접속, 조회 중 신호는 후속 조회로 따라잡는다.
export function watchMessageStream(connection: Pick<SupabaseConnection, 'rpcVerified' | 'subscribeInvalidation'>, member: Membership, events: StreamEvents,
  subscribe?: SignalListener) {
  let disposed = false, busy = false, queued = false
  let channelEpoch = 0, connected = false, failures = 0
  let previous: StreamSnapshot | undefined
  let leave: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let reads: BroadcastChannel | undefined
  let detach = () => {}
  const disconnect = () => {
    channelEpoch++
    connected = false
    leave?.()
    leave = undefined
  }
  function stop() {
    if (disposed) return
    disposed = true
    clearTimeout(timer)
    clearTimeout(retry)
    clearTimeout(deadline)
    disconnect()
    reads?.close()
    detach()
    window.removeEventListener('online', resume)
    window.removeEventListener('focus', resume)
    document.removeEventListener('visibilitychange', visible)
  }
  function disable() {
    stop()
    events.update([], [])
    events.status('off')
  }
  function recover() {
    if (disposed || retry !== undefined) return
    events.status('waiting')
    retry = setTimeout(() => {
      retry = undefined
      if (!connected) disconnect()
      refresh()
    }, Math.min(60000, 3000 * 2 ** Math.min(failures++, 5)) + Math.random() * 800)
  }
  function visible() { if (!document.hidden) resume() }
  function resume() {
    if (retry !== undefined && !connected) disconnect()
    refresh()
  }
  function refresh() {
    if (disposed || timer !== undefined) return
    if (busy) { queued = true; return }
    // 전교 공지가 도착해도 모든 교사의 후속 조회가 한순간에 몰리지 않게 한다.
    timer = setTimeout(() => { timer = undefined; void read() }, 140 + Math.random() * 320)
  }
  async function read() {
    if (disposed) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { recover(); return }
    busy = true
    const chime = events.captureChime?.()
    try {
      const raw = await Promise.race([
        connection.rpcVerified('workhub_message_stream', { p_member_id: member.id }),
        new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error('수신 확인 지연')), 12000) }),
      ])
      if (disposed) return
      const next = parseSnapshot(raw, member)
      if (!next) { disable(); return }
      const baseline = previous?.topic === next.topic ? previous : undefined
      const before = new Map(baseline?.items.map(row => [row.threadId, row]))
      const arrived = baseline ? next.items.filter(row => row.sequence > (before.get(row.threadId)?.sequence ?? 0)) : []
      if (!baseline || next.items.length !== before.size || next.items.some(row => {
        const prior = before.get(row.threadId)
        return !prior || prior.sequence !== row.sequence || prior.count !== row.count
      })) events.update(next.items, arrived, next.topic)
      if (arrived.length) chime?.()
      previous = next
      if (!baseline) {
        disconnect()
        reads?.close()
        // 다른 탭에 읽음 결과나 식별자를 넘기지 않고 본인 요약을 다시 확인하라는 신호만 보낸다.
        if (typeof window.BroadcastChannel !== 'undefined') {
          reads = new BroadcastChannel('workhub:read:' + next.topic)
          reads.onmessage = refresh
        }
      }
      if (!leave) {
        const listen = subscribe ?? sharedListener((await import('../connection/legacy-client')).listenForMessages)
        if (disposed) return
        const epoch = ++channelEpoch
        leave = listen(next.topic, () => { if (epoch === channelEpoch) refresh() }, ok => {
          if (disposed || epoch !== channelEpoch) return
          connected = ok
          if (!ok) { recover(); return }
          clearTimeout(retry)
          retry = undefined
          refresh()
        })
      } else if (connected) {
        failures = 0
        clearTimeout(retry)
        retry = undefined
        events.status('connected')
      }
    } catch (failure) {
      if (disposed) return
      const code = (failure as { code?: string })?.code
      if (code === 'INVALID_RESPONSE' || code === 'NOT_READY' || code === 'FORBIDDEN' || code === 'INACTIVE_MEMBERSHIP' || code === 'CANCELLED' ||
          (failure as {rpcCode?: string})?.rpcCode === 'PGRST202') disable()
      else recover()
    } finally {
      clearTimeout(deadline)
      busy = false
      if (queued) { queued = false; refresh() }
    }
  }
  detach = connection.subscribeInvalidation(disable)
  window.addEventListener('online', resume)
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', visible)
  void read()
  return { stop, refresh() {
    if (disposed) return
    refresh()
    reads?.postMessage('refresh')
  } }
}
