import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { CollectionDetail } from './contracts'
import type { CollectionUnit } from '../workflows/types'
import { ListPagination } from '../app/ListPagination'
import { Glyph } from '../design/Symbol'
import { listWindow } from '../app/list-window'
import { collectionUnitRows, filterCollectionUnits, UNIT_FILTERS, unitFilterLabels, type UnitFilter } from './unit-workbench'

interface Props {
  detail: CollectionDetail; memberId: string; date: string; locked: boolean; activeUnitId?: string
  compact?: boolean
  children: (unit: CollectionUnit) => ReactNode
}
export function CollectionUnitWorkbench(props: Props) { return <Workbench key={props.detail.request.id} {...props} /> }
function Workbench({ detail, memberId, date, locked, activeUnitId, compact = false, children }: Props) {
  const [filter, setFilter] = useState<UnitFilter>('all'), [query, setQuery] = useState(''), [page, setPage] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const rows = useMemo(() => collectionUnitRows(detail, memberId, date), [detail, memberId, date])
  const matches = filterCollectionUnits(rows, filter, query), window = listWindow(matches, page)
  const pinned = rows.find(row => row.unit.id === activeUnitId && !window.items.some(item => item.unit.id === activeUnitId))
  const counts = new Map(UNIT_FILTERS.map(value => [value, filterCollectionUnits(rows, value, '').length]))
  function changeFilter(value: UnitFilter) { setFilter(value); setPage(0) }
  const filters = <>
    <div className="cs-workbench-controls">
      <div className="cs-workbench-filters" role="group" aria-label="제출 상태 선택">
        {UNIT_FILTERS.filter(value => value !== 'unavailable' || counts.get(value)).map(value =>
          <button type="button" key={value} aria-pressed={filter === value} disabled={locked} onClick={() => changeFilter(value)}>
            {unitFilterLabels[value]} {counts.get(value)}
          </button>)}
      </div>
      <label className="cs-workbench-search">
        <span>제출 단위·교사 찾기</span><Glyph name="search" />
        <input type="search" maxLength={200} value={query} disabled={locked} placeholder="제출 단위·교사 찾기"
          onChange={event => { setQuery(event.target.value); setPage(0) }} />
      </label>
    </div>
    <div role="status">
      {query.trim() && <p className="cs-muted">{unitFilterLabels[filter]} · 검색 결과 {matches.length.toLocaleString()}부</p>}
    </div>
  </>
  return <section className="cs-workbench" aria-label="제출 현황 찾기">
    <h4 ref={heading} tabIndex={-1}>제출 현황 <span>{rows.length.toLocaleString()}부</span></h4>
    {compact || rows.length < 2 ? <details className="cs-conversation-details"><summary>제출 단위·상태로 찾기</summary>{filters}</details> : filters}
    {locked && rows.length > 1 && <p className="cs-muted">작업을 마치면 다시 검색할 수 있어요.</p>}
    {pinned && <div className="cs-workbench-pinned"><p className="cs-muted">검색 결과 외 작성 중인 항목</p>{children(pinned.unit)}</div>}
    {!matches.length && <p className="cs-empty">조건에 맞는 제출 단위가 없습니다.{(query || filter !== 'all') && <button type="button" disabled={locked} onClick={() => { setQuery(''); changeFilter('all') }}>검색 조건 초기화</button>}</p>}
    {window.items.map(row => <div key={row.unit.id} data-collection-unit={row.unit.id}>{children(row.unit)}</div>)}
    <ListPagination label="제출 현황 페이지" window={window} disabled={locked} onPageChange={value => { setPage(value); heading.current?.focus() }} />
    <details className="cs-workbench-help"><summary>수합 정보·집계 기준</summary>
      <p>수합 {detail.request.version}판 · 내가 볼 수 있는 제출 단위마다 한 부씩 셉니다. 안내 대상은 교사 수로 표시합니다.</p>
      <p>최신 제출·철회·보완·검토 기록을 반영합니다. ‘내가 참여’는 다른 상태에도 포함됩니다.</p>
    </details>
  </section>
}
