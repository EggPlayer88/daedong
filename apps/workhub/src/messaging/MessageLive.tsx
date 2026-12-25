import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Membership } from '../contracts'
import type { LegacyServices } from '../connection/contracts'
import { createSupabaseConnection, type SupabaseConnection } from '../connection/supabase-connection'
import { recoveryScope } from '../services/recovery-scope'
import { watchMessageStream, type UnreadThread } from './message-stream'
import { claimChime } from './share-message-channel'
import { MessageContext } from './message-live-context'
import styles from './message-live.css?inline'

interface Props {
  children: ReactNode
  member?: Membership
  connection: SupabaseConnection
  locked: boolean
  open: (id: string) => boolean
  services?: LegacyServices
}

export function MessageLiveProvider(props: Props) {
  if (!props.member || import.meta.env?.VITE_WORKHUB_MESSAGE_REALTIME !== 'true') return <>{props.children}</>
  return <LiveSession {...props} key={recoveryScope(props.member)} member={props.member} />
}

function LiveSession({ children, member, connection, locked, open, services }: Props & { member: Membership }) {
  const [status, setStatus] = useState<'off' | 'waiting' | 'connected'>('off')
  const [items, setItems] = useState<UnreadThread[]>([])
  const [notice, setNotice] = useState<UnreadThread[]>([])
  const [showUnread, setShowUnread] = useState(false)
  const [topic, setTopic] = useState<string>()
  const chime = useRef<ReturnType<typeof claimChime>>()
  const [sound, setSound] = useState(false)
  const audio = useRef<AudioContext>()
  const stream = useRef<ReturnType<typeof watchMessageStream>>()
  const refresh = useCallback(() => stream.current?.refresh(), [])
  function ring() {
    const ctx = audio.current
    if (!ctx || ctx.state !== 'running') return
    try {
      const tone = ctx.createOscillator(), gain = ctx.createGain()
      tone.frequency.value = 740
      gain.gain.value = 0.06
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25)
      tone.connect(gain).connect(ctx.destination)
      tone.start()
      tone.stop(ctx.currentTime + 0.26)
    } catch { /* 소리가 차단돼도 화면 알림은 남긴다. */ }
  }
  function silence() {
    void audio.current?.close().catch(() => {})
    audio.current = undefined
  }
  useEffect(() => {
    if (!topic || !sound) return
    const owner = claimChime(topic)
    chime.current = owner
    return () => owner.stop()
  }, [topic, sound])
  async function toggle() {
    if (audio.current) { silence(); setSound(false); return }
    try {
      const ctx = new AudioContext()
      audio.current = ctx
      await ctx.resume()
      if (audio.current !== ctx) return
      setSound(true)
      ring()
    } catch { silence(); setSound(false) }
  }
  useEffect(() => {
    // 인증과 클라이언트는 공용 그대로 둔다. 백그라운드 조회 오류가 다른 업무의 입력을 닫지 않게 상태만 분리한다.
    const reader = createSupabaseConnection(services)
    stream.current = watchMessageStream({
      rpcVerified: reader.rpcVerified,
      subscribeInvalidation(callback) {
        const detach = connection.subscribeInvalidation(callback)
        const detachReader = reader.subscribeInvalidation(error => {
          if (error.code !== 'QUERY_FAILED') callback(error)
        })
        return () => { detach(); detachReader() }
      },
    }, member, {
      status: setStatus,
      // 인계 전에 시작된 조회는 응답이 늦어도 새 담당자가 다시 울리지 않는다.
      captureChime() {
        const owner = chime.current
        if (owner?.active()) return () => { if (owner.active()) ring() }
      },
      update(rows, incoming, nextTopic) {
        setTopic(nextTopic)
        setItems(rows)
        setNotice(old => {
          const visible = new Set([...old, ...incoming].map(row => row.threadId))
          return rows.filter(row => visible.has(row.threadId))
        })
      },
    })
    return () => { stream.current?.stop(); silence() }
  }, [connection, member.id, member.userId, member.schoolId, services])
  useEffect(() => {
    if (!notice.length || locked) return
    const timer = setTimeout(() => setNotice([]), 12000)
    return () => clearTimeout(timer)
  }, [notice, locked])
  const multiple = notice.length > 1
  function openNotice() {
    // 원본 번호가 없으면 기존 메뉴 이동을 쓰고, 메신저 본 화면에서만 목록 필터를 한 번 적용한다.
    if (locked || !notice.length || !open(multiple ? '' : notice[0].threadId)) return
    setShowUnread(multiple)
    setNotice([])
  }
  const value = status === 'off' ? null : { status, items, sound, toggle, refresh, showUnread, consumeUnread: () => setShowUnread(false) }
  return <MessageContext.Provider value={value}>
    {children}
    {value && <style>{styles}</style>}
    {value && notice.length > 0 && <aside className="wh-live-notice" aria-label="새 메시지 알림">
      <strong role="status">{multiple ? `${notice.length}개 대화에 새 메시지` : '새 메시지가 도착했습니다.'}</strong>
      <p>읽지 않은 메시지 {notice.reduce((total, row) => total + row.count, 0)}건</p>
      {locked && <p>진행 중인 입력을 마치거나 보관한 뒤 대화를 열 수 있습니다.</p>}
      <div><button type="button" disabled={locked} onClick={openNotice}>{multiple ? '읽지 않은 대화 보기' : '대화 열기'}</button>
        <button type="button" onClick={() => setNotice([])}>알림 닫기</button></div>
    </aside>}
  </MessageContext.Provider>
}
