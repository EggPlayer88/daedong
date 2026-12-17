import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Membership } from '../contracts'
import type { LegacyServices } from '../connection/contracts'
import { createSupabaseConnection, type SupabaseConnection } from '../connection/supabase-connection'
import { recoveryScope } from '../services/recovery-scope'
import { watchMessageStream, type UnreadThread } from './message-stream'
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
  const [notice, setNotice] = useState<UnreadThread>()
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
      update(rows, incoming) {
        setItems(rows)
        setNotice(old => incoming ?? (old && rows.some(r => r.threadId === old.threadId) ? old : undefined))
        if (incoming) ring()
      },
    })
    return () => { stream.current?.stop(); silence() }
  }, [connection, member.id, member.userId, member.schoolId, services])
  useEffect(() => {
    if (!notice || locked) return
    const timer = setTimeout(() => setNotice(undefined), 12000)
    return () => clearTimeout(timer)
  }, [notice, locked])
  const value = status === 'off' ? null : { status, items, sound, toggle, refresh }
  return <MessageContext.Provider value={value}>
    {children}
    {value && <style>{styles}</style>}
    {value && notice && <aside className="wh-live-notice" aria-label="새 메시지 알림">
      <strong role="status">새 메시지가 도착했습니다.</strong>
      {locked && <p>진행 중인 입력을 마치거나 보관한 뒤 대화를 열 수 있습니다.</p>}
      <div><button type="button" disabled={locked} onClick={() => { if (!locked && open(notice.threadId)) setNotice(undefined) }}>대화 열기</button>
        <button type="button" onClick={() => setNotice(undefined)}>알림 닫기</button></div>
    </aside>}
  </MessageContext.Provider>
}
