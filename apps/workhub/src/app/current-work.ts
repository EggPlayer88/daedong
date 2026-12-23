import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { CalendarEvent } from '../contracts'

// 현재 업무 화면에만 존재하는 연결이다. 원문·수신자를 대화 세션이나 브라우저 저장소에 넣지 않는다.
type OpenWork = { kind: 'meeting'; event: CalendarEvent } |
  { kind: 'remind'; count: number; show: () => boolean }
export type CurrentAction =
  | { kind: 'meeting'; day: string; prepare: () => Promise<string | undefined>; current: () => boolean }
  | { kind: 'remind'; count: number; open: () => boolean }

function createSource() {
  let value: OpenWork | undefined
  const listeners = new Set<() => void>()
  const set = (next?: OpenWork) => {
    if (value === next) return
    value = next
    for (const notify of listeners) notify()
  }
  return {
    set, read: () => value,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
  }
}
export const CurrentWork = createContext<ReturnType<typeof createSource> | undefined>(undefined)
const useScreenEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function useCurrentWork(scope: string, page: string, date: string | undefined, session: string,
  revision: number, delivery: string | undefined, available: boolean) {
  const source = useMemo(createSource, [scope, page, date, session, revision, delivery, available])
  const live = useRef<typeof source>()
  useScreenEffect(() => {
    live.current = source
    return () => { live.current = undefined }
  }, [source])
  const selection = useSyncExternalStore(source.subscribe, source.read, source.read)
  return { provider: available ? source : undefined, selection,
    forget: () => { if (live.current === source && source.read() === selection) source.set() },
    current: () => available && live.current === source && source.read() === selection }
}

// 원본 검증과 대상 선택은 수합 화면에 맡긴다. 같은 수합을 다시 열어도 과거 선택을 재생하지 않는다.
export function useReminderLink(count: number, show: () => boolean) {
  const source = useContext(CurrentWork)
  const action = useRef(show)
  useScreenEffect(() => { action.current = show })
  useScreenEffect(() => {
    if (!source || count < 1) return
    const item = { kind: 'remind' as const, count, show: () => action.current() }
    source.set(item)
    return () => { if (source.read() === item) source.set() }
  }, [source, count])
}

// 목록의 첫 일정이나 이전 조회가 아니라 실제로 확인하고 닫은 일정만 사용한다.
export function useViewedEvent(id: string, attempt: number) {
  const source = useContext(CurrentWork)
  useScreenEffect(() => { source?.set() }, [source, id, attempt])
  return (event: CalendarEvent | undefined) => {
    if (event && event.id === id && event.status !== 'cancelled')
      source?.set({ kind: 'meeting', event })
  }
}
