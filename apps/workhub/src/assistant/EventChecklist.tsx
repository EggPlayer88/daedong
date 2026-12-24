import { useState } from 'react'
import type { useEventPreparation } from './useEventPreparation'
import { evidenceBatchSize, rowId, type EvidenceRow } from './event-completion'
import styles from './event-checklist.css?inline'

const reason = { deadline: '기한 다름', condition: '조건 확인', exempt: '면제 조항', scope: '대상 확인' }
const sourceRule = { obligation: '필수', condition: '조건부', exempt: '면제·제외', scope: '적용 범위 확인' }

function Citation({ row }: { row: EvidenceRow }) {
  return <div className="event-citation">
    <strong>{row.title} · {row.version}판</strong>
    {row.rule && <span>{sourceRule[row.rule]}</span>}
    <small>{row.locator} · {row.line}행</small>
    <blockquote>{row.quote}</blockquote>
  </div>
}

function RuleReview({ rows }: { rows: EvidenceRow[] }) {
  const groups = new Map<string, EvidenceRow[]>()
  for (const row of rows) {
    if (!row.difference) continue
    const id = rowId(row)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  if (!groups.size) return null
  return <div className="event-comparison" role="group" aria-label="확인이 필요한 규정">
    <strong>확인 필요 {groups.size}개 · 초안 제외</strong>
    {Array.from(groups, ([id, items]) => {
      const { label, difference } = items[0]
      const dates = Array.from(new Set(items.map(item => item.deadline).filter(Boolean)))
      return <details key={id}>
        <summary>{label} · {reason[difference!]}
          {dates.length > 0 && <small>{dates.join(' / ')}</small>}
        </summary>
        {items.map((row, i) => <Citation key={i} row={row} />)}
      </details>
    })}
  </div>
}

export function EventChecklist({ kit }: { kit: ReturnType<typeof useEventPreparation> }) {
  const [panel, setPanel] = useState<'message' | 'files'>('message')
  const { batch, options, disabled, preview } = kit
  if (!batch) return null
  const { selection, data } = batch
  const references = data?.rows.filter(row => row.status !== 'current' && !row.difference) ?? []
  const hasChoice = kit.message && kit.collection
  const showFiles = hasChoice ? panel === 'files' : kit.collection
  const content = showFiles ? preview.instructions : preview.message
  return <section className="event-checklist" aria-label="행사 준비 서류" aria-busy={batch.loading}>
    <style>{styles}</style>
    <header><h3>준비 항목</h3>{data && <span>자료 {data.count}건 · 선택 {selection.length}개</span>}</header>
    {batch.loading && <p role="status">학교 자료 확인 중…</p>}
    {batch.issue && <p role="alert">{batch.issue}</p>}
    {data && <>
      {Boolean(batch.remaining?.length) && !data.incomplete && <button type="button" disabled={kit.disabled} onClick={kit.compareNext}>
        다음 자료 {Math.min(batch.remaining.length, evidenceBatchSize)}건 비교 · {batch.items.length}/{batch.items.length + batch.remaining.length}
      </button>}
      {(batch.more || data.incomplete) && <p role="status">{batch.more && '현재 검색 목록만 비교합니다. 더 많은 자료는 검색어를 좁혀 확인하세요. '}
        {data.incomplete && '일부 원본을 확인하지 못해 초안 연결을 멈췄습니다.'}</p>}
      {!options.length && <p>현재 적용할 항목을 찾지 못했습니다. 원문을 확인해 주세요.</p>}
      {(['submit', 'bring'] as const).map(kind => {
        const list = options.filter(row => row.kind === kind)
        if (!list.length) return null
        return <fieldset key={kind}><legend>{kind === 'submit' ? '제출 서류' : '준비물 · 안내에만 포함'}</legend>
          {list.map(row => {
            const id = rowId(row)
            const sources = data.rows.filter(item => item.status === 'current' && rowId(item) === id)
            const deadline = sources.find(item => item.deadline)?.deadline
            return <div key={id} className="event-choice">
              <label><input type="checkbox" disabled={disabled} checked={selection.includes(id)}
                onChange={() => kit.toggle(id)} aria-label={row.label} />
                <span>{row.label}{deadline && <small>기한 · {deadline}</small>}</span>{row.required && <small>필수</small>}</label>
              <details><summary>근거 {sources.length}</summary>
                {sources.map((item, i) => <Citation key={i} row={item} />)}</details>
            </div>
          })}
        </fieldset>
      })}
      <RuleReview rows={data.rows} />
      {references.length > 0 && <details className="event-references"><summary>참고·조건 확인 {references.length}건</summary>
        {references.map((row, i) => <div key={i}>
          <strong>{row.label} · {row.status === 'reference' ? '과거·참고' : '확인 필요'}</strong>
          <Citation row={row} />
        </div>)}
      </details>}
      {!batch.prior && <button type="button" className="assistant-quiet" disabled={disabled} onClick={kit.earlier}>이전 게시본도 비교</button>}
      {batch.prior && <small>이전 게시본 포함</small>}
      {!data.incomplete && options.length > 0 && (kit.message || kit.collection) && <div className="event-preview">
        {hasChoice && <div className="event-kind" role="group" aria-label="초안 미리보기">
          <button type="button" aria-pressed={!showFiles} onClick={() => setPanel('message')}>안내 메시지</button>
          <button type="button" aria-pressed={showFiles} onClick={() => setPanel('files')}>자료 수합</button>
        </div>}
        <p>{content || (showFiles && !options.some(row => row.kind === 'submit' && selection.includes(rowId(row))) ?
          '수합할 제출 서류를 선택해 주세요.' : selection.length ? '항목을 줄여 주세요.' : '안내할 항목을 선택해 주세요.')}</p>
        <button className="assistant-primary" type="button" disabled={disabled || !content}
          onClick={() => kit.propose(showFiles ? 'collectionDraft' : 'messageDraft')}>{showFiles ? '수합 초안 확인' : '안내 메시지 확인'}</button>
      </div>}
    </>}
    {(batch.issue || data?.incomplete) && <button className="assistant-quiet" type="button" disabled={disabled} onClick={kit.retry}>원본 다시 확인</button>}
  </section>
}
