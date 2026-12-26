import { useEffect, useRef, useState } from 'react'
import { useEditDraft } from '../app/edit-drafts'
import { usePendingRequest } from '../app/pending-requests'
import { Action, StatusTag } from '../design/Primitives'
import type { CalendarEvent, Membership } from '../contracts'
import { choices, dateWithDay, linkToEvent, readFollowups, reviewReason,
  type FollowupItem, type FollowupLink, type FollowupSources } from './followup-review'

interface Props {
  member: Membership
  sources: FollowupSources
  event: CalendarEvent
  date: string
  remember: () => void
  onRefresh: () => void
}

export function EventFollowups({ member, sources, event, date, remember, onRefresh }: Props) {
  const memory = useEditDraft<FollowupLink[]>(member, 'calendar-event-links-' + event.id)
  const [links, setLinks] = useState(() => memory.initial ?? [])
  const [results, setResults] = useState<(FollowupItem | null)[]>()
  const [onlyReview, setOnlyReview] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [kind, setKind] = useState<FollowupLink['kind']>()
  const [options, setOptions] = useState<FollowupItem[]>([])
  const [cursor, setCursor] = useState<string | null>()
  const [query, setQuery] = useState('')
  const request = useRef(0)
  const { tasks, collections, store } = sources
  const [storage,setStorage] = useState<'tab'|'server'|'loading'|'error'>(store?'loading':'tab')
  const storageRequest = useRef(0)
  useEffect(() => {
    if (!store) return
    const token = ++storageRequest.current
    setStorage('loading')
    void store(member,event).then(saved => {
      if (token !== storageRequest.current) return
      if (saved) {
        setLinks(saved)
        if (saved.length) memory.save(saved,false)
        else memory.remove()
      }
      setStorage(saved ? 'server' : 'tab')
    }).catch(() => { if(token === storageRequest.current) setStorage('error') })
    return () => { storageRequest.current++ }
  }, [store,member,event.id,event.version,memory])
  const pendingTask = usePendingRequest(member, 'task')
  const pendingCollection = usePendingRequest(member, 'collection')
  const blocked = !!pendingTask.request || !!pendingCollection.request
  useEffect(() => {
    const token = ++request.current
    setOptions([]); setKind(undefined); setError(''); setLoading(false); setResults(undefined)
    if (storage !== 'loading' && storage !== 'error' && !blocked && links.length && !(event.status === 'cancelled' && links.some(link => !link.cancelled))) {
      const live = () => token === request.current
      void readFollowups({ tasks, collections }, links, member, date, live).then(rows => {
        if (live()) setResults(rows)
      })
    }
    return () => { request.current++ }
  }, [links, member, date, tasks, collections, blocked, event.version, event.status, storage])
  // 이후 같은 원본이 다시 활성 상태로 조회된 경우에도 날짜만으로 검토를 끝내지 않는다.
  useEffect(() => {
    if (event.status === 'cancelled' && links.some(link => !link.cancelled)) {
      const observed = links.map(link => ({ ...link, cancelled: true }))
      setLinks(observed)
      memory.save(observed, false)
    }
  }, [event.status, links, memory])

  async function loadOptions(next: FollowupLink['kind'], after?: string) {
    if (loading || blocked) return
    const token = ++request.current
    setKind(next); setError(''); setLoading(true); setCursor(null); setOptions([])
    if (!after) setQuery('')
    try {
      const page = await choices(sources, next, member, date, after)
      if (request.current !== token) return
      setOptions(page.items); setCursor(page.nextCursor)
    } catch {
      if (request.current === token) setError('목록을 읽지 못했습니다. 소속과 연결을 확인한 뒤 다시 선택하세요.')
    } finally { if (request.current === token) setLoading(false) }
  }
  async function update(next: FollowupLink[]) {
    if (loading || blocked) return
    if (store && storage === 'server') {
      const remove = next.length < links.length
      const item = remove ? links.find(link => !next.includes(link)) : next[next.length-1]
      if (!item) return
      const token = ++storageRequest.current
      setLoading(true)
      try {
        const saved = await store(member,event,{kind:item.kind,id:item.id,remove})
        if (token !== storageRequest.current) return
        if (!saved) throw Error()
        next = saved
      } catch {
        if (token === storageRequest.current) setStorage('error')
        return
      } finally { if (token === storageRequest.current) setLoading(false) }
    }
    setResults(undefined)
    setLinks(next)
    if (next.length) { memory.save(next, false); remember() }
    else memory.remove()
  }
  const waiting = !blocked && links.length > 0 && !results
  const rows = results?.map((item, index) => {
    const link = links[index]
    const reason = item ? reviewReason(event, link, item) : '원본 조회 실패 · 다시 확인 필요'
    return { link, item, reason, index }
  }) ?? []
  const visible = onlyReview ? rows.filter(row => row.reason) : rows
  const filtered = options.filter(option => option.title.includes(query.trim()))
  return <section className="calendar-followups" aria-label="행사에 연결한 업무">
    <h3>할 일과 수합 기한</h3>
    {storage === 'tab' && <p>이 탭에서 직접 고른 업무만 연결합니다. 새로고침하면 연결이 사라집니다. 기한과 담당자, 진행 상태는 그대로 유지됩니다.</p>}
    {storage === 'server' && <p>내 소속에 연결을 저장합니다. 연결을 해제해도 원본과 담당자, 기한, 진행 상태는 유지됩니다.</p>}
    {storage === 'loading' && <p role="status">저장한 연결을 확인하고 있습니다.</p>}
    {storage === 'error' && <div role="alert">연결 결과를 확인하지 못했습니다. <Action onClick={onRefresh}>원본과 연결 다시 확인</Action></div>}
    {blocked ? <p role="status">이전 할 일·수합의 저장 결과부터 확인해 주세요.</p> : storage === 'loading' || storage === 'error' ? null : <>
      {waiting && <p role="status">연결한 업무를 확인하고 있습니다.</p>}
      {results && <><div className="calendar-followup-actions">
        <Action aria-pressed={!onlyReview} onClick={() => setOnlyReview(false)}>전체 {rows.length}건</Action>
        <Action aria-pressed={onlyReview} onClick={() => setOnlyReview(true)}>확인 필요 {rows.filter(r => r.reason).length}건</Action>
        <Action kind="plain" onClick={onRefresh}>원본과 기한 다시 확인</Action>
      </div>
      {!visible.length && <p role="status">다시 확인할 항목이 없습니다.</p>}
      <ul>{visible.map(({ link, item, reason, index }) => <li key={link.kind + link.id}>
        <div><strong>{link.kind === 'task' ? '할 일' : '수합'} · {item?.title ?? '원본 확인 불가'}</strong>
          {item && <p>{dateWithDay(item.dueDate)} · {item.state}</p>}
          {reason && <StatusTag tone="warning">{reason}</StatusTag>}
          {item && reason && <p>연결 당시 {dateWithDay(link.start)} → 현재 {event.status === 'cancelled' ? '취소' : dateWithDay(event.startDate)}</p>}
        </div><Action kind="plain" disabled={loading} onClick={() => update(links.filter((_, i) => i !== index))}>연결 해제</Action>
      </li>)}</ul></>}
      {!links.length && <p>직접 연결한 항목이 없습니다.</p>}
      {event.status !== 'cancelled' && <div className="calendar-followup-actions">
        <Action disabled={waiting || loading} onClick={() => loadOptions('task')}>내 할 일 고르기</Action>
        <Action disabled={waiting || loading} onClick={() => loadOptions('collection')}>수합 고르기</Action>
      </div>}
      {loading && <p role="status">선택할 목록을 확인하고 있습니다.</p>}
      {error && <p role="alert">{error}</p>}
      {kind && !loading && !error && <>
        <label>현재 목록에서 제목 검색<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
        {!filtered.length && <p>현재 목록에 해당하는 업무가 없습니다.</p>}
        <ul>{filtered.map(item => {
          const linked = links.some(link => link.kind === item.kind && link.id === item.id)
          return <li key={item.id}><div><strong>{item.title}</strong><p>{dateWithDay(item.dueDate)} · {item.state}</p>
            <details><summary>원본 구분</summary>{item.detail || '추가 내용 없음'} · 번호 끝 {item.id.slice(-6)}</details></div>
            <Action disabled={linked} onClick={() => {
              if (linked) return
              setOnlyReview(false)
              update([...links, linkToEvent(event, item)])
            }}>{linked ? '이미 연결됨' : '이 행사에 연결'}</Action>
          </li>
        })}</ul>
        <div className="calendar-followup-actions">{cursor && <Action onClick={() => loadOptions(kind, cursor)}>다음 목록</Action>}
          <Action kind="plain" onClick={() => { setKind(undefined); setOptions([]) }}>선택 닫기</Action></div>
      </>}
    </>}
  </section>
}
