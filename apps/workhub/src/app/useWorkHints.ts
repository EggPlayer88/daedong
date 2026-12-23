import { useCallback, useMemo, useRef, useState } from 'react'
import type { PageId } from '../modules'
import type { HomeOverview } from '../home/overview'
import type { WorkflowResult } from './workflow-results'
import { homeTargets, resultTarget, type WorkTarget, type WorkHint } from '../assistant/next-actions'

interface Context {
  scope: string
  date?: string
  session: string
  page: PageId
  pages: readonly PageId[]
  revision: number
  available: boolean
  delivery?: string
}

// 화면이 이미 확인한 정보만 한시적으로 연결한다. 계정·날짜·화면이 바뀌면 이전 동작을 재사용하지 않는다.
export function useWorkHints({ scope, date, session, page, pages, revision, available, delivery }: Context) {
  const view = useMemo(() => ({}), [scope, date, session, page, pages, available])
  const feed = useMemo(() => ({}), [view, revision])
  const [home, setHome] = useState<{ feed: object; targets: WorkTarget[] }>()
  const [recent, setRecent] = useState<{ view: object; delivery: string; target: WorkTarget }>()
  const current = useRef({ view, feed, home, recent, delivery })
  current.current = { view, feed, home, recent, delivery }

  const onOverview = useCallback((value?: HomeOverview) => {
    if (feed !== current.current.feed) return
    const targets = available && page === 'home' && date ? homeTargets(value, date, pages) : []
    setHome(targets.length ? { feed, targets } : undefined)
  }, [feed, date, available, page, pages])
  function recorded(key: string, source: string, result: WorkflowResult) {
    if (!available || current.current.delivery !== key || !scope || result.scope !== scope) return
    // 작성기가 열리며 원래 메뉴에서 비서로 전환될 수 있으므로, 발급한 작성기 키로 회신을 대조한다.
    const target = resultTarget(result, scope, source)
    setRecent(target ? { view: current.current.view, delivery: key, target } : undefined)
  }
  function links(open: (target: WorkTarget) => boolean): WorkHint[] {
    if (!available || !pages.includes('assistant')) return []
    const targets = page === 'home' && home?.feed === feed ? home.targets :
      page === 'assistant' && recent?.view === view && (!delivery || delivery === recent.delivery) ? [recent.target] : []
    return targets.filter(t => pages.includes(t.page)).map(target => ({
      label: target.label, note: target.note, page: target.page,
      open: () => {
        const live = current.current
        if (live.view !== view || live.delivery !== delivery ||
            (page === 'home' ? live.feed !== feed || live.home !== home : live.recent !== recent)) return false
        return open(target)
      },
    }))
  }
  return { onOverview, recorded, links }
}
