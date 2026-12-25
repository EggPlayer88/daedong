import { useEffect, useMemo, useRef, useState } from 'react'
import type { KnowledgeSource } from './contracts'
import { citationRange, type TextRange } from './evidence'

export function KnowledgeBody({ source, locator }: { source: KnowledgeSource; locator?: string }) {
  const target = useMemo(() => locator ? citationRange(source, locator) : undefined, [source, locator])
  const [range, setRange] = useState<TextRange>()
  const [query, setQuery] = useState('')
  const [missing, setMissing] = useState(false)
  const highlight = useRef<HTMLElement>(null)
  const { body } = source
  useEffect(() => {
    if (!range) return
    highlight.current?.focus({ preventScroll: true })
    highlight.current?.scrollIntoView({ block: 'start' })
  }, [range])
  function find() {
    const needle = query.trim()
    if (!needle) return
    let start = body.indexOf(needle, range?.end ?? 0)
    if (start === -1) start = body.indexOf(needle)
    setMissing(start === -1)
    setRange(start === -1 ? undefined : { start, end: start + needle.length })
  }
  return <>
    {locator && (target
      ? <button type="button" onClick={() => { setMissing(false); setRange({ ...target }) }}>인용 위치로 이동</button>
      : <p className="knowledge-muted">이 판의 본문에서 정확한 인용 위치를 찾지 못했습니다. 원문에서 문구를 찾거나 연결된 원본을 확인해 주세요.</p>)}
    <div className="knowledge-find">
      <label>원문에서 찾기<input type="search" maxLength={500} value={query} placeholder="문구 또는 시트명 / 셀 주소"
        onChange={event => { setQuery(event.target.value); setMissing(false); setRange(undefined) }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); find() } }}/></label>
      <button type="button" disabled={!query.trim()} onClick={find}>다음 일치</button>
    </div>
    {missing && <p role="status">일치하는 문구가 없습니다. 띄어쓰기와 위치 표기를 확인해 주세요.</p>}
    <div className="knowledge-body" tabIndex={0}>{range
      ? <>{body.slice(0, range.start)}<mark ref={highlight} tabIndex={-1}>{body.slice(range.start, range.end)}</mark>{body.slice(range.end)}</>
      : body}</div>
  </>
}
