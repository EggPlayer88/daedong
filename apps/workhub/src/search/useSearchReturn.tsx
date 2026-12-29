import { useEffect, useState } from 'react'
import { destination } from '../app/resource-navigation'
import type { PageId } from '../modules'
import { searchKindLabels, type SearchItem, type SearchKind } from './contracts'

// 같은 학교·소속·업무 화면 안에서만 복귀한다. 본문, 결과 목록, 조회 커서는 남기지 않는다.
export interface SearchPosition {
  query: string
  submitted: string
  filter?: SearchKind
  kind: Exclude<SearchKind, 'menu'>
  id: string
  unitId?: string
  version?: number
  pages: number
  offset: number
}
export interface SearchReturn {
  resume?: SearchPosition
  remember: (position: SearchPosition) => void
  clear: () => void
}
export function sameSearchRow(item: SearchItem, position: SearchPosition) {
  return item.kind === position.kind && item.id === position.id &&
    item.unitId === position.unitId && item.version === position.version
}

export function useSearchReturn(scope: string, page: PageId, locked: boolean) {
  const [last, setLast] = useState<{ scope: string; position: SearchPosition; resume?: boolean }>()
  const current = last && last.scope === scope && destination[last.position.kind] === page ? last : undefined
  useEffect(() => {
    if (last && !current) setLast(undefined)
  }, [last, current])
  const clear = () => setLast(undefined)
  const searchReturn: SearchReturn = {
    resume: current?.resume ? current.position : undefined,
    remember: position => setLast({ scope, position }), clear,
  }
  const trail = current && !current.resume && <nav aria-label="검색한 업무" className="ws-search-return">
    <button type="button" disabled={locked} onClick={() => setLast({ ...current, resume: true })}>
      <span aria-hidden="true">‹</span> 검색 결과로 돌아가기
      {current.position.pages > 1 && <small>{searchKindLabels[current.position.kind]} {current.position.pages}쪽까지 다시 조회</small>}
    </button>
    <button type="button" aria-label="이전 검색 지우기" onClick={clear}>×</button>
  </nav>
  return { searchReturn, trail }
}
