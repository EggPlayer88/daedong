import { useEffect, useMemo, useRef, useState } from 'react'
import { StatusTag } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import { homeCountLabels } from '../home/counts'
import type { useCollectionEditor } from './useCollectionEditor'
import { canRetryListRead, homeRows, managerProgress, moreHomeRows, type HomeRows } from './list-insights'

type Model = ReturnType<typeof useCollectionEditor>
export type Progress = { total: number; received: number; changesRequested: number }

// 새 목록·입력·권한·상세 이동으로 화면이 바뀌면 진행 중 조회와 앞선 숫자를 함께 폐기한다.
export function useManagerProgress(model: Model, visible: boolean) {
  const { operations, member, list, locked, revision, reload, selectedId } = model
  const source = visible && !locked && !selectedId ? list : undefined
  const scope = useMemo(() => ({}), [source, member.id, operations, revision, reload])
  const flight = useRef<object>()
  const [state, setState] = useState<{ scope: object; pending: boolean; values: Map<string, Progress | null> }>()
  const values = state?.scope === scope ? state.values : new Map<string, Progress | null>()
  const pending = state?.scope === scope && state.pending
  const mine = source?.items.filter(item => item.status === 'published' && item.managerMemberId === member.id) ?? []
  const unchecked = mine.filter(row => !values.has(row.id))
  const incomplete = [...values.values()].some(value => value === null)
  useEffect(() => () => { flight.current = undefined }, [scope])

  async function check() {
    if (!operations || !mine.length || flight.current) return
    flight.current = scope
    const live = () => flight.current === scope
    const next = new Map<string, Progress | null>(unchecked.length ? values : [])
    setState({ scope, pending: true, values: next })
    const rows = await managerProgress(operations, member.id, unchecked.length ? unchecked : mine, live)
    if (!rows || !live()) return
    const updated = new Map(next)
    for (const row of rows) updated.set(row.id, row.progress)
    flight.current = undefined
    setState({ scope, pending: false, values: updated })
  }

  const control = operations && mine.length > 0 && <div className="cs-progress-actions">
    <span role="status">{values.size > 0 && (incomplete ? '일부 현황 확인 필요' :
      unchecked.length ? `담당 수합 ${values.size}/${mine.length}건 확인` : '담당 수합 조회 완료')}</span>
    <button type="button" onClick={() => void check()} disabled={pending}>
      {pending ? '현황 조회 중…' : !values.size ? '담당 수합 제출 현황' : unchecked.length ? '다음 현황 확인' : '현황 다시 확인'}
    </button>
  </div>
  return { control, values }
}

export function SubmissionProgress({ value }: { value: Progress | null }) {
  if (!value) return <small>현황 확인 필요</small>
  const { total, received, changesRequested } = value
  return <span className="cs-row-progress">
    <span>제출 {received}/{total}부</span>
    {received < total && <span>미제출 {total - received}부</span>}
    {changesRequested > 0 && <span>보완 {changesRequested}부</span>}
  </span>
}

export function HomeCollectionList({ model, clear, open }: {
  model: Model
  clear(): void
  open(id: string): void
}) {
  const { homeFilter, list, server, locked, member } = model
  const { kind, service } = homeFilter!
  const label = homeCountLabels[kind].label
  const [rows, setRows] = useState<HomeRows>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<'list' | 'more'>()
  const scope = useRef<object>()
  useEffect(() => {
    if (!list) return
    const token = scope.current = {}
    setRows(undefined)
    setFailed(undefined)
    setBusy(false)
    void service.load(member.id).then(data => {
      if (scope.current === token) setRows(homeRows(kind, data, list, member.id))
    }).catch(() => { if (scope.current === token) setFailed('list') })
    return () => { scope.current = undefined }
  }, [kind, service, member.id, list])

  async function more() {
    if (!rows || busy || locked || !scope.current) return
    const token = scope.current
    const live = () => scope.current === token
    setBusy(true)
    try {
      const next = await moreHomeRows(server, member, rows, live)
      if (next && live()) {
        setRows(next)
        setFailed(undefined)
      }
    } catch (error) {
      if (!live()) return
      if (canRetryListRead(error)) setFailed('more')
      else { setRows(undefined); setFailed('list') }
    } finally {
      if (live()) setBusy(false)
    }
  }

  const partial = rows && rows.items.length < rows.total
  const remaining = rows && (rows.pending.length > 0 || rows.next)
  const retry = failed === 'more' || !remaining && Boolean(rows?.retry.length)
  return <section aria-label={label} className="cs-home-selection">
    <div className="cs-heading">
      <h3 data-cs-focus="filtered-list" tabIndex={-1}>{label} {rows && <span>{rows.total}건</span>}</h3>
      <button type="button" disabled={locked} onClick={clear}>전체 수합 보기</button>
    </div>
    {failed === 'list' && <div className="cs-actions"><span role="alert">현황을 확인하지 못했습니다.</span>
      <button type="button" disabled={locked} onClick={() => model.setReload(n => n + 1)}>다시 확인</button>
    </div>}
    {!rows && !failed && <p role="status">현황 확인 중…</p>}
    {rows && !rows.total && <p role="status">{label}이 없습니다.</p>}
    {rows && rows.items.length > 0 && <div className="cs-list" aria-label="수합 목록">
      {rows.items.map(row => <button type="button" key={row.id} className="cs-list-item"
        disabled={locked} onClick={() => open(row.id)}>
        <span className="ca-request"><strong>{row.title}</strong></span>
        <span className="cs-list-meta">
          {row.dueDate ? <time dateTime={row.dueDate}>{row.dueDate}까지</time> : <span>기한 확인 필요</span>}
          <StatusTag tone={kind === 'supplement' ? 'warning' : 'info'}>{kind === 'supplement' ? '보완 요청' : '미제출'}</StatusTag>
        </span>
        <Glyph name="right" />
      </button>)}
    </div>}
    {partial && <div className="cs-actions">
      <span role="status">{rows.total}건 중 {rows.items.length}건 표시{rows.failed > 0 && ' · 일부 확인 실패'}</span>
      {(failed === 'more' || rows.retry.length > 0) && !busy && <span role="alert">일부 수합을 확인하지 못했습니다.</span>}
      {server.statuses && (remaining || rows.retry.length > 0)
        ? <button type="button" disabled={busy || locked} onClick={() => void more()}>{busy ? '확인 중…' : retry ? '나머지 수합 다시 확인' : '나머지 수합 확인'}</button>
        : <button type="button" disabled={locked} onClick={() => model.setReload(n => n + 1)}>최신 현황 확인</button>}
    </div>}
  </section>
}
