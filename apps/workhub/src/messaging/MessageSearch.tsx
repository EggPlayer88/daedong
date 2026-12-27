import { useEffect, useRef, useState } from 'react'
import { MessagingError, type Message, type MessageFilter as Filter, type MessageHit as Hit } from './contracts'
import { groupOf } from './attachment-policy'
import { timeLabel } from './workspace-model'
import type { useMessagingWorkspace } from './useMessagingWorkspace'
import styles from './message-search.css?inline'

type SearchModel = Pick<ReturnType<typeof useMessagingWorkspace>,
  'threads' | 'fileGroups' | 'searchMessages' | 'unavailableThread' | 'loadingThreads' | 'locked' | 'readMessagePage' | 'openThread' | 'report'>
type PageRequest = { id: string; cursor?: string }
type Results = {
  pending: PageRequest[]
  hits: Hit[]
  checked: Map<string, number>
  limited: boolean
  next?: string
}
const batchSize = 6
const empty: Filter = { text: '', from: '', to: '', sender: '', file: '' }
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
const normalize = (value: string) => value.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

// 긴 본문은 일치한 문구 앞뒤를 보여 준다. 사용자 문자열은 그대로 텍스트로 렌더링한다.
function excerpt(body: string, query: string) {
  const text = body.normalize('NFC').replace(/\s+/g, ' ').trim()
  const needle = normalize(query)
  const index = needle ? text.toLowerCase().indexOf(needle) : -1
  const start = Math.max(0, index - 28)
  const end = Math.max(start + 90, index + needle.length + 18)
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

function matches(message: Message, filter: Filter) {
  const date = day.format(new Date(message.createdAt))
  if ((filter.from && date < filter.from) || (filter.to && date > filter.to)) return false
  if (!normalize(message.senderName).includes(normalize(filter.sender))) return false
  const keyword = normalize(filter.text)
  const files = message.attachments.filter(file => !filter.file || filter.file === 'any' ||
    groupOf(file.name, filter.file))
  return (!filter.file || files.length > 0) &&
    (!keyword || [message.body, ...files.map(file => file.name)].some(value => normalize(value).includes(keyword)))
}

// 검색 결과는 현재 소속의 메신저 화면에만 둔다. 직접 요청할 때마다 한정된 쪽만 순차 조회한다.
export function MessageSearch({ model }: { model: SearchModel }) {
  const { threads, loadingThreads, locked, readMessagePage, openThread, report, searchMessages } = model
  const [filter, setFilter] = useState(empty)
  const [result, setResult] = useState<Results>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  useEffect(() => {
    const id = model.unavailableThread?.id
    if (!id) return
    // 원본을 다시 열 수 없으면 해당 대화만 지운다. 늦게 끝난 검색이 발췌를 되살리지 않도록 한다.
    generation.current++
    setBusy(false)
    setResult(previous => {
      if (!previous || (!previous.checked.has(id) && !previous.pending.some(page => page.id === id))) return previous
      const checked = new Map(previous.checked)
      checked.delete(id)
      return { ...previous, checked, pending: previous.pending.filter(page => page.id !== id),
        hits: previous.hits.filter(hit => hit.message.threadId !== id) }
    })
  }, [model.unavailableThread])
  function change(next: Filter) {
    generation.current++
    setBusy(false)
    setFilter(next)
    setResult(undefined)
    setError('')
  }
  async function find(previous?: Results) {
    if (busy || locked || loadingThreads) return
    if (filter.from && filter.to && filter.from > filter.to) {
      setError('종료일을 시작일과 같거나 늦게 선택해 주세요.')
      return
    }
    const token = ++generation.current
    const pending: PageRequest[] = previous ? [...previous.pending] : threads.items.map(({ id }) => ({ id }))
    const hits = previous ? [...previous.hits] : []
    const checked = new Map(previous?.checked)
    setError('')
    setBusy(true)
    try {
      if (searchMessages) {
        const page = await searchMessages(filter, previous?.next)
        if (generation.current !== token) return
        const seen = new Set(hits.map(item => item.message.id))
        for (const hit of page.items) {
          if (seen.has(hit.message.id)) throw new MessagingError('INVALID_RESPONSE')
          seen.add(hit.message.id)
          hits.push(hit)
          checked.set(hit.message.threadId, 1)
        }
        setResult({ pending: [], hits, checked, limited: false, next: page.nextCursor ?? undefined })
        return
      }
      // 먼저 대화별 최신 쪽을 살핀 다음 남은 이전 쪽을 뒤에서 이어 간다.
      for (let i = 0; i < batchSize && pending.length; i++) {
        const { id, cursor } = pending[0]
        const page = await readMessagePage(id, cursor)
        if (generation.current !== token) return
        if (page.nextCursor && (!page.items.length || page.nextCursor === cursor)) throw new MessagingError('INVALID_RESPONSE')
        pending.shift()
        if (page.nextCursor) pending.push({ id, cursor: page.nextCursor })
        checked.set(id, (checked.get(id) ?? 0) + page.items.length)
        for (const message of [...page.items].reverse()) {
          if (matches(message, filter)) hits.push({ message, thread: page.thread.title || '대화' })
        }
      }
      setResult({ pending, checked, hits, limited: previous?.limited ?? Boolean(threads.nextCursor) })
    } catch (failure) {
      if (generation.current !== token) return
      setResult(undefined)
      report(failure, setError)
    } finally {
      if (generation.current === token) setBusy(false)
    }
  }
  const blocked = locked || busy || loadingThreads
  return <details className="messaging-content-search">
    <summary>본문·첨부 파일명·기간 검색</summary>
    <style>{styles}</style>
    <form aria-label="메시지 내용 검색" onSubmit={event => { event.preventDefault(); void find() }}>
      <p className="messaging-muted">{searchMessages ? '참여한 모든 대화에서 최신순으로 찾습니다.' : `현재 목록에 불러온 대화 ${threads.items.length}개에서 찾습니다.`} 날짜는 한국 시간 기준입니다.</p>
      <label>본문 또는 첨부 파일명
        <input type="search" value={filter.text} maxLength={200} onChange={event => change({ ...filter, text: event.target.value })} />
      </label>
      <div className="messaging-search-dates">
        <label>보낸 사람<input type="search" maxLength={200} value={filter.sender}
          onChange={event => change({ ...filter, sender: event.target.value })} /></label>
        <label>첨부 유형<select value={filter.file} onChange={event => change({ ...filter, file: event.target.value })}>
          <option value="">전체 메시지</option><option value="any">첨부 있음</option>
          <option value="hwpx">HWPX</option><option value="xlsx">Excel</option>
          <option value="pdf">PDF</option><option value="image">이미지</option>
          {model.fileGroups && <>
            <option value="office">문서·표·발표 자료</option>
            <option value="media">음성·영상</option>
            <option value="zip">ZIP 압축파일</option>
          </>}
        </select></label>
        <label>시작일<input type="date" value={filter.from} onChange={event => change({ ...filter, from: event.target.value })} /></label>
        <label>종료일<input type="date" value={filter.to} onChange={event => change({ ...filter, to: event.target.value })} /></label>
      </div>
      <div className="messaging-actions">
        <button type="submit" disabled={blocked || (!searchMessages && !threads.items.length) || !(filter.text.trim() || filter.from || filter.to || filter.sender.trim() || filter.file)}>메시지 찾기</button>
        <button type="button" onClick={() => change(empty)}>조건 지우기</button>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">메시지를 찾는 중…</p>}
    {result && <>
      <p role="status">
        {searchMessages ? `검색 결과 ${result.hits.length}건${result.next ? ' · 다음 결과가 있습니다.' : ' · 끝까지 확인했습니다.'}`
          : `검색 시점의 메시지 ${[...result.checked.values()].reduce((sum, count) => sum + count, 0)}건 중 ${result.hits.length}건 일치`}
        {result.pending.length > 0 && ' · 일부만 검색했습니다. 더 검색할 메시지가 있습니다.'}
        {result.limited && ' · 목록에 아직 불러오지 않은 대화는 제외했습니다.'}
      </p>
      <ul>
        {result.hits.map(({ message, thread, before }) =>
          <li key={message.id}>
            <button type="button" disabled={locked || busy}
              onClick={event => openThread(message.threadId, message.id, event.currentTarget, before)}>
              <strong>{thread} · {message.senderName}</strong>
              <time dateTime={message.createdAt}>{timeLabel(message.createdAt)}</time>
              {message.body && <span>{excerpt(message.body, filter.text)}</span>}
              {message.attachments.map(file => <span key={file.id}>첨부 · {file.name}</span>)}
            </button>
          </li>)}
      </ul>
      {(result.next || result.pending.length > 0) && <button type="button" disabled={blocked} onClick={() => void find(result)}>이어서 더 검색</button>}
    </>}
  </details>
}
