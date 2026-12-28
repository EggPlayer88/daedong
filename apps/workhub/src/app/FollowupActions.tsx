import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PageId } from '../modules'
import { Glyph } from '../design/Symbol'
import { originKey, type WorkOrigin, type WorkTarget } from './followup-draft'
import styles from './followup-actions.css?inline'

export interface FollowupBridge {
  page: PageId
  enabled: boolean
  targets: WorkTarget[]
  saved: (item: WorkOrigin, target: WorkTarget) => boolean
  open: (item: WorkOrigin, target: WorkTarget, current: () => boolean) => Promise<string | undefined>
}
export const FollowupContext = createContext<FollowupBridge | undefined>(undefined)
const useScreenEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function FollowupActions({ item, disabled }: { item?: WorkOrigin; disabled?: boolean }) {
  const route = useContext(FollowupContext)
  if (!item || !route?.targets.length || (route.page !== item.kind &&
      !(item.kind === 'calendar' && route.page === 'home'))) return null
  return <OriginActions key={originKey(item)} item={item} route={route} disabled={Boolean(disabled)} />
}

function OriginActions({ item, route, disabled }: { item: WorkOrigin; route: FollowupBridge; disabled: boolean }) {
  const [opening, setOpening] = useState<WorkTarget>()
  const [issue, setIssue] = useState('')
  const checking = useRef(false)
  const mounted = useRef(false)
  const blocked = disabled || !route.enabled
  useScreenEffect(() => {
    mounted.current = !blocked
    return () => { mounted.current = false }
  }, [blocked])
  async function open(target: WorkTarget) {
    if (checking.current || blocked) return
    checking.current = true
    setOpening(target)
    setIssue('')
    try {
      const message = await route.open(item, target, () => mounted.current)
      if (mounted.current && message) setIssue(message)
    } finally {
      checking.current = false
      setOpening(undefined)
    }
  }
  return <div className="wh-followup-links" role="group" aria-label={item.kind === 'calendar' ? '일정에서 이어서' : '수합에서 이어서'}>
    <style>{styles}</style>
    {route.targets.map(target => {
      const saved = route.saved(item, target)
      const label = target === 'calendar' ? (saved ? '등록한 일정 보기' : '기한을 내 일정에')
        : (saved ? '등록한 할 일 보기' : '내 할 일로')
      return <button type="button" key={target} disabled={blocked || Boolean(opening)}
        onClick={() => void open(target)}>
        <Glyph name={target === 'calendar' ? 'day' : 'plan'} />{label}<Glyph name="right" />
      </button>
    })}
    {opening && <span role="status">원본 확인 중…</span>}
    {issue && <span role="alert">{issue}</span>}
  </div>
}
