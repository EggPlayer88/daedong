import {collectionStateLabel,createCollectionPresentation,type CollectionStatuses} from '../collections/presentation'
import { Glyph } from '../design/Symbol'
import { Action } from '../design/Primitives'
import { useEffect, useId, useMemo, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { createHomeService, type HomeAction, type HomeKind, type HomeOverview } from './overview'
import styles from './home-overview.css?inline'
import { recoveryScope } from '../app/pending-requests'
import { homeCountRows, homeOverviewEmpty } from './counts'

interface Props { onOverview?: (data?: HomeOverview) => void; onOverviewError?: () => void; connection: SupabaseConnection; member: Membership; revision: number; onOpen: (item: HomeAction) => void; onOpenList?: (kind: HomeKind) => void; locked?: boolean }
const iconNames = { collection: 'collections', supplement: 'collections', message: 'messages', student_followup: 'students', cooperation: 'cooperation' } as const
const iconTones = { collection: 'info', supplement: 'warning', message: 'success', student_followup: 'warning', cooperation: 'assistant' } as const

export function HomeOverviewPanel(props: Props) { return <HomeOverviewScope key={recoveryScope(props.member)} {...props} /> }
function HomeOverviewScope({ onOverview, onOverviewError, connection, member, revision, onOpen, onOpenList, locked = false }: Props) {
  const service = useMemo(() => createHomeService(connection), [connection])
  const presentation=useMemo(()=>createCollectionPresentation(connection),[connection])
  const [statuses,setStatuses]=useState<CollectionStatuses>()
  const [data, setData] = useState<HomeOverview>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  useEffect(() => {
    let live = true
    onOverview?.()
    setLoading(true); setFailed(false); setStatuses(undefined)
    void service.load(member.id).then(async value => { if (!live)return;setData(value);setLoading(false);onOverview?.(value);const ids=[...new Set(value.items.filter(i=>i.kind==='collection'||i.kind==='supplement').map(i=>i.sourceId))];if(ids.length)try{const result=await presentation.statuses(member.id,ids);if(live)setStatuses(result)}catch{if(live)setStatuses(undefined)} }).catch(() => { if (live) { setData(undefined); setFailed(true); onOverviewError?.() } }).finally(() => { if (live) setLoading(false) })
    return () => { live = false; onOverview?.() }
  }, [service, presentation, member.id, revision, reload, onOverview, onOverviewError])

  const empty = Boolean(data && homeOverviewEmpty(data))
  const counts = data ? homeCountRows(data) : []
  // 종류별 수는 서로 더하지 않는다. 대표 목록이 일부이거나 같은 원본이 겹치면 제목의 숫자는 생략한다.
  const complete = data && !loading && !data.unavailable.length &&
    counts.every(row => row.count === data.items.filter(item => item.kind === row.kind).length) &&
    new Set(data.items.map(item => item.sourceId)).size === data.items.length
  // 서버가 준 순서는 유지한다. 첫 목록을 줄이더라도 긴급 항목은 접지 않는다.
  const collapsedItems = data?.items.filter((item, index) => index < 4 || item.priority === 'urgent') ?? []
  const shownItems = data ? (expanded ? data.items : collapsedItems) : []
  return <section className={`home-overview${empty ? ' home-overview-empty-state' : ''}`} aria-label="확인할 학교 업무" aria-busy={loading}>
    <style>{styles}</style>
    <header className="home-overview-heading dd-head">
      <h2>확인할 일{complete && <span className="dd-count">{data.items.length}</span>}</h2>
      {data && data.items.length > collapsedItems.length && <Action kind="plain" className="home-overview-more"
        aria-label={expanded ? '업무 목록 접기' : `확인할 업무 ${data.items.length}개 모두 보기`} aria-expanded={expanded} aria-controls={listId}
        onClick={() => setExpanded(value => !value)}>{expanded ? '접기' : '전체 보기'} <Glyph name="down" /></Action>}
    </header>
    {failed ? <div className="home-overview-failure" role="alert">
      <p>업무를 불러오지 못했어요</p>
      <button type="button" className="secondary" onClick={() => setReload(value => value + 1)}>추가 업무 다시 확인</button>
    </div> : !data ? <p className="home-overview-empty" role="status">내게 연결된 업무를 확인 중…</p> : <>
      <ul className="home-overview-items" id={listId}>{shownItems.map(item => {
        const urgent = item.priority === 'urgent'
        const row = (item.kind === 'collection' || item.kind === 'supplement') && statuses?.items.find(r => r.requestId === item.sourceId)
        const status = row && statuses && collectionStateLabel(row.status, row.dueDate, statuses.today, row.phase)
        return <li key={item.id}>
          <button type="button" disabled={locked || loading} onClick={() => onOpen(item)} className={urgent ? 'is-urgent' : undefined}>
            <span className="home-overview-icon" data-tone={iconTones[item.kind]} aria-hidden="true"><Glyph name={iconNames[item.kind]} /></span>
            <span className="home-overview-content">
              <span className="home-overview-title">{urgent && <strong>확인 필요<span> · </span></strong>}<span>{item.title}</span></span>
              <small>{item.label}{status && ` · ${status}`}{item.dueDate && <> · <time dateTime={item.dueDate}>{item.dueDate}{!/(오늘|내일|모레)까지/.test(item.label) && '까지'}</time></>}</small>
            </span>
            {!urgent && <Glyph name="right" />}
          </button>
        </li>
      })}</ul>
      {!empty && <div className="home-overview-counts" aria-label="종류별 전체 업무 건수">{counts.filter(row => row.count !== 0).map(row => <div key={row.kind}>
        {row.count === null ? <span>{row.label}<strong>확인 중</strong></span> : onOpenList ? <button type="button" disabled={locked || loading} onClick={() => onOpenList(row.kind)} aria-label={`${row.label} ${row.count.toLocaleString()}${row.unit} · ${row.destination} 목록 열기`}><span>{row.label}</span><strong>{row.count.toLocaleString()}{row.unit}</strong><Glyph name="right" /></button> : <span>{row.label}<strong>{row.count.toLocaleString()}{row.unit}</strong></span>}
      </div>)}</div>}
      {empty && <p className="home-overview-empty">지금 표시할 추가 업무가 없습니다.</p>}
      {data.unavailable.length > 0 && <div className="home-overview-retry">
        <p className="home-overview-note">일부 연결 항목은 확인 중입니다. 확인되지 않은 항목은 건수에 포함하지 않았습니다.</p>
        <Action kind="plain" disabled={locked || loading} onClick={() => setReload(value => value + 1)}>
          {loading ? '확인 중…' : '추가 업무 다시 확인'}
        </Action>
      </div>}
    </>}
  </section>
}
