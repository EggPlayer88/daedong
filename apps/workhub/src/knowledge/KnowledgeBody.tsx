import { useEffect, useMemo, useRef, useState } from 'react'
import type { KnowledgeSource } from './contracts'
import { citationRange, type TextRange } from './evidence'
import { Glyph } from '../design/Symbol'

type BodyProps = { source: KnowledgeSource; locator?: string }

export function KnowledgeBody(props: BodyProps) {
  const { source } = props
  return <SourceText key={JSON.stringify([source.schoolId, source.id, source.version])} {...props} />
}

function SourceText({ source, locator }: BodyProps) {
  const target = useMemo(() => locator ? citationRange(source, locator) : undefined, [source, locator])
  const [range, setRange] = useState<TextRange & { index?: number }>()
  const [query, setQuery] = useState('')
  const [missing, setMissing] = useState(false)
  const highlight = useRef<HTMLElement>(null)
  const { body } = source
  const needle = query.trim()
  // 같은 판 안에서만 찾는다. 각 위치는 다음 일치와 이전 일치가 같은 순서로 순환하도록 겹치지 않게 센다.
  const matches = useMemo(() => {
    const starts: number[] = []
    if (!needle) return starts
    for (let pos = body.indexOf(needle); pos !== -1; pos = body.indexOf(needle, pos + needle.length)) starts.push(pos)
    return starts
  }, [body, needle])
  useEffect(() => {
    if (!range) return
    // 인용 원문에 바로 갈 때만 초점을 옮긴다. 찾기에서는 같은 입력란·버튼으로 계속 이동할 수 있다.
    if (range.index === undefined) highlight.current?.focus({ preventScroll: true })
    highlight.current?.scrollIntoView({ block: range.index === undefined ? 'start' : 'nearest' })
  }, [range])
  function find(previous = false) {
    if (!needle) return
    setMissing(!matches.length)
    if (!matches.length) { setRange(undefined); return }
    let index: number
    if (range?.index !== undefined) index = (range.index + (previous ? -1 : 1) + matches.length) % matches.length
    else {
      // 인용 위치를 확인한 직후에는 인용 구절 앞이나 뒤부터 찾는다.
      const next = matches.findIndex(pos => pos >= (previous ? range?.start ?? 0 : range?.end ?? 0))
      index = previous ? (next <= 0 ? matches.length : next) - 1 : Math.max(next, 0)
    }
    const start = matches[index]
    setRange({ start, end: start + needle.length, index })
  }
  return <>
    {locator && (target
      ? <button type="button" onClick={() => { setMissing(false); setRange({ ...target }) }}>인용 위치로 이동</button>
      : <p className="knowledge-muted">이 판의 본문에서 정확한 인용 위치를 찾지 못했습니다. 원문에서 문구를 찾거나 연결된 원본을 확인해 주세요.</p>)}
    <div className="knowledge-find">
      <label>원문에서 찾기<input type="search" maxLength={500} value={query} placeholder="문구 또는 시트명 / 셀 주소"
        onChange={event => { setQuery(event.target.value); setMissing(false); setRange(undefined) }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); find(event.shiftKey) } }}/></label>
      <div className="knowledge-find-controls">
        {range?.index !== undefined && <span role="status">{range.index + 1} / {matches.length}</span>}
        <button type="button" disabled={!needle} onClick={() => find(true)}><Glyph name="back" />이전 일치</button>
        <button type="button" disabled={!needle} onClick={() => find()}>다음 일치<Glyph name="right" /></button>
      </div>
    </div>
    {missing && <p role="status">일치하는 문구가 없습니다. 띄어쓰기와 위치 표기를 확인해 주세요.</p>}
    <div className="knowledge-body" tabIndex={0}>{range
      ? <>{body.slice(0, range.start)}<mark ref={highlight} tabIndex={-1}>{body.slice(range.start, range.end)}</mark>{body.slice(range.end)}</>
      : body}</div>
  </>
}
