import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CalendarEvent, Membership } from '../contracts'
import { canRead } from '../domain'
import { Action } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import type { CalendarAdapter } from './contracts'

export type MeetingFollowupAction = (prompt: string) => boolean
interface Props {
  event: CalendarEvent
  member: Membership
  members: Membership[]
  date: string
  adapter: CalendarAdapter
  onPrepare: MeetingFollowupAction
  onRefresh: () => void
  onClose: () => void
}

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function MeetingFollowup(props: Props) {
  const { event, member, date, adapter } = props
  const latest = useRef<Props>()
  const pending = useRef(false)
  const [state, setState] = useState<'idle' | 'loading' | 'stale' | 'blocked' | 'failed'>('idle')
  useBrowserLayoutEffect(() => {
    latest.current = props
    return () => { latest.current = undefined }
  })
  if (!event || !member || !Array.isArray(props.members) || typeof props.onPrepare !== 'function' ||
      !event.id || !Number.isSafeInteger(event.version) || event.version < 1 ||
      (event.status !== undefined && event.status !== 'active')) return null
  try { if (!canRead(event, member, date)) return null } catch { return null }

  async function prepare() {
    if (pending.current || latest.current !== props || state === 'stale') return
    pending.current = true
    setState('loading')
    try {
      // 일정 조회와 업무 해석 모두 교사가 버튼을 선택한 뒤에만 시작한다.
      const [source, { meetingFollowup }] = await Promise.all([
        adapter.get(member.id, event.id), import('../assistant/meeting-followup'),
      ])
      const current = latest.current
      if (!current) return
      if (current.event !== event || current.adapter !== adapter || current.date !== date ||
          current.member.id !== member.id || current.member.schoolId !== member.schoolId || current.member.userId !== member.userId) {
        setState('stale')
        return
      }
      const prompt = meetingFollowup(event, source, current.member, current.members, date)
      if (!prompt) { setState('stale'); return }
      // 클릭 시점의 연결을 사용해야 조회 도중 바뀐 화면이나 입력을 상위에서 감지할 수 있다.
      if (!props.onPrepare(prompt)) { setState('blocked'); return }
      current.onClose()
    } catch {
      if (latest.current) setState('failed')
    } finally {
      pending.current = false
    }
  }

  return <div className="meeting-followup">
    <Action kind="soft" disabled={state === 'loading' || state === 'stale'} onClick={prepare}>
      <Glyph name="sparkle" />{state === 'loading' ? '일정 확인 중…' : 'AI로 할 일과 수합 준비'}
    </Action>
    {state === 'stale' && <div role="alert">최신 일정을 다시 확인해 주세요. <Action kind="line" onClick={props.onRefresh}>다시 불러오기</Action></div>}
    {state === 'failed' && <p role="alert">일정을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
    {state === 'blocked' && <p role="alert">비서에서 진행 중인 업무와 입력을 먼저 확인해 주세요.</p>}
  </div>
}
