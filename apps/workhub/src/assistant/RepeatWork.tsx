import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import { Action, FilterGroup } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import { collectionExamples, taskExamples, currentExample, matchingExamples, similarOpen, repeatInput,
  type RepeatDraft, type RepeatSources, type Examples, type Example } from './repeat-work'
import styles from './repeat-work.css?inline'
import surface from './work-surface.css?inline'

interface Props {
  member: Membership
  date: string
  sources: RepeatSources
  query?: string
  onQuery?: (text: string) => void
  onEditing?: (editing: boolean) => void
  locked?: boolean
}
const kindLabel = { tasks: '완료한 할 일', collections: '담당 수합' }
const changed = '원본을 다시 확인해 주세요. 변경되었거나 지금 열 수 없는 업무입니다.'

// 현재 소속에서 읽은 문구만 잠시 사용한다. 과거 응답과 첨부는 조회하지 않는다.
export function RepeatWork({ member, date, sources, locked, query, onEditing, onQuery }: Props) {
  const { tasks, collections } = sources
  const [term, setTerm] = useState(query ?? '')
  const [filter, setFilter] = useState<'tasks' | 'collections'>('collections')
  const [taskRows, setTasks] = useState<Examples | null>()
  const [requests, setRequests] = useState<Examples | null>()
  const [limit, setLimit] = useState(6)
  const [refresh, reload] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editor, setEditor] = useState<{ source: Example; draft: RepeatDraft }>()
  const scope = useRef(0), flight = useRef(false), active = useRef({ sources, locked })
  active.current = { sources, locked }
  // 편집을 마치거나 취소하기 전에 다른 조회 결과로 바뀌어 입력이 사라지지 않게 한다.
  const editing = Boolean(editor)
  useLayoutEffect(() => {
    if (!editing) return
    onEditing?.(true)
    return () => onEditing?.(false)
  }, [editing, onEditing])
  const visited = useRef(new Set<string>())
  useEffect(() => {
    const token = ++scope.current
    visited.current.clear()
    setTasks(undefined); setRequests(undefined); setEditor(undefined); setBusy(false); flight.current = false
    if (tasks) void taskExamples(tasks, member, date).then(data => {
      if (scope.current === token) setTasks(data)
    }).catch(() => { if (scope.current === token) setTasks(null) })
    if (collections) void collectionExamples(collections, member, date).then(data => {
      if (scope.current === token) setRequests(data)
    }).catch(() => { if (scope.current === token) setRequests(null) })
    return () => { scope.current++ }
  }, [tasks, collections, member.id, member.schoolId, member.userId, date, refresh])

  async function nextPage() {
    const cursor = requests?.next
    if (locked || flight.current || !collections || !requests || !cursor) return
    const token = scope.current
    flight.current = true; setBusy(true); setError('')
    try {
      const page = await collectionExamples(collections, member, date, cursor)
      if (scope.current !== token) return
      if (page.next && visited.current.has(page.next) || page.rows.some(row => requests.rows.some(prior => prior.id === row.id))) throw Error()
      visited.current.add(cursor)
      setRequests({ rows: [...requests.rows, ...page.rows], open: [...requests.open, ...page.open], next: page.next })
      setLimit(value => value + 6)
    } catch {
      if (scope.current === token) setError('다음 수합을 읽지 못했습니다. 목록을 다시 확인해 주세요.')
    } finally {
      if (scope.current === token) { setBusy(false); flight.current = false }
    }
  }
  function select(source: Example) {
    if (locked || flight.current) return
    setError('')
    setEditor({ source, draft: { kind: source.kind, title: source.title, notes: source.notes, dueDate: '' } })
  }
  async function review() {
    if (locked || flight.current || !editor) return
    const { source, draft } = editor
    let input: RepeatDraft
    try { input = repeatInput(draft, date) }
    catch { setError('제목·내용과 새 기한을 확인해 주세요.'); return }
    const token = scope.current
    flight.current = true; setBusy(true); setError('')
    try {
      const fresh = await currentExample(sources, member, date, source)
      if (scope.current !== token) return
      if (!fresh) throw Error()
      if (active.current.locked || !active.current.sources.prepare(input))
        setError('작성 중인 업무를 마친 뒤 다시 시도해 주세요.')
    } catch {
      if (scope.current === token) setError(changed)
    } finally {
      if (scope.current === token) { setBusy(false); flight.current = false }
    }
  }
  const mode = !collections ? 'tasks' : !tasks ? 'collections' : filter
  const result = mode === 'tasks' ? taskRows : requests
  const rows = matchingExamples(result?.rows ?? [], term)
  const disabled = locked || busy
  function edit(key: 'title' | 'notes' | 'dueDate', text: string) {
    if (!editor || disabled) return
    setError('')
    setEditor({ ...editor, draft: { ...editor.draft, [key]: text } })
  }
  return <section className="repeat-work work-surface" aria-label="지난 업무에서 새로 작성" aria-busy={busy || !editor && result === undefined}>
    <style>{surface}</style>
    <style>{styles}</style>
    {!editor ? <>
      <header className="work-toolbar">
        {tasks && collections ? <FilterGroup label="지난 업무 종류" selected={mode} onSelect={next => {
          if (!disabled) { setFilter(next); setLimit(6); setError('') }
        }} options={[{ value: 'collections', label: kindLabel.collections }, { value: 'tasks', label: kindLabel.tasks }]} />
          : <strong>{kindLabel[mode]}</strong>}
        <Action kind="plain" disabled={disabled} onClick={() => { setError(''); reload(n => n + 1) }}>다시 확인</Action>
      </header>
      <div className="work-panel">
      <label className="dd-search">
        <Glyph name="search" />
        <input type="search" aria-label="지난 업무 제목" value={term} placeholder="제목 검색" disabled={disabled}
          onChange={event => { setTerm(event.target.value); onQuery?.(event.target.value); setLimit(6) }} />
      </label>
      {result === undefined ? <p role="status">목록 확인 중…</p> : result === null ? <p role="alert">목록을 확인하지 못했습니다.</p> :
        !rows.length ? <p role="status">{term ? '불러온 목록에 일치하는 제목이 없습니다.' :
          mode === 'tasks' ? '완료한 할 일이 없습니다.' : '불러온 목록에 직접 공개한 수합이 없습니다.'}</p> :
        <ul>{rows.slice(0, limit).map(row => <li key={row.kind + row.id}>
          <div><strong>{row.title}</strong>
            <small>{[row.dueDate ? '이전 기한 ' + row.dueDate : '기한 없음', row.review && '담당자 검토',
              row.formCount ? '양식 ' + row.formCount + '개' : ''].filter(Boolean).join(' · ')}</small></div>
          <div className="repeat-actions">
            {row.kind === 'collections' && <Action kind="plain" disabled={disabled}
              onClick={() => { if (!sources.original(row.id)) setError('작성 중인 수합을 확인해 주세요.') }}>원본 열기</Action>}
            <Action kind="soft" disabled={disabled} onClick={() => select(row)}>{row.kind === 'tasks' ? '다시 작성' : '문구 사용'}</Action>
          </div>
        </li>)}</ul>}
      {rows.length > limit ? <Action kind="plain" className="work-more" disabled={disabled} onClick={() => setLimit(limit + 6)}>더 보기</Action>
        : result?.next && <Action kind="plain" className="work-more" disabled={disabled} onClick={() => void nextPage()}>
          {busy ? '이전 수합 확인 중…' : '이전 수합 더 보기'}</Action>}
      </div>
    </> : <div className="repeat-edit work-panel">
      <header className="work-toolbar"><strong>{mode === 'tasks' ? '새 할 일' : '새 수합'}</strong>
        <Action kind="plain" disabled={disabled} onClick={() => { setError(''); setEditor(undefined) }}>편집 취소</Action></header>
      {mode === 'collections' && <small>제목과 안내만 가져왔습니다. 양식과 대상은 원본에서 다시 쓸 수 있어요.</small>}
      <label>제목<input value={editor.draft.title} disabled={disabled} onChange={e => edit('title', e.target.value)} /></label>
      <label>{mode === 'tasks' ? '메모' : '안내 내용'}<textarea aria-label={mode === 'tasks' ? '메모' : '안내 내용'} rows={4} value={editor.draft.notes} disabled={disabled}
        onChange={e => edit('notes', e.target.value)} /></label>
      <label>새 기한<input type="date" min={date} value={editor.draft.dueDate} disabled={disabled}
        onChange={e => edit('dueDate', e.target.value)} /></label>
      {/(?:\d+\s*(?:월|일|년)|\d+[-./]\d+|오늘|내일|다음\s*주|이번\s*주)/.test(editor.draft.title + ' ' + editor.draft.notes) &&
        <small className="repeat-reminder">문구에 적힌 날짜도 확인해 주세요.</small>}
      {similarOpen(result?.open ?? [], editor.draft) && <p role="status">{mode === 'tasks' ?
        '같은 제목의 진행 중인 할 일이 있습니다.' : '같은 제목의 수합 초안이 있습니다.'}</p>}
      <Action kind="solid" disabled={disabled || !editor.draft.title.trim()} onClick={() => void review()}>
        {busy ? '원본 확인 중…' : mode === 'tasks' ? '할 일 검토' : '수합 초안 검토'}</Action>
    </div>}
    {error && <p role="alert">{error}</p>}
  </section>
}
