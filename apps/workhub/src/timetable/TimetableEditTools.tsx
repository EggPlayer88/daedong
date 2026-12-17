import { useMemo, useState } from 'react'
import type { TimetableBasis } from './contracts'
import { slotLabel, type DraftSession } from './designer-model'
import { timetablePeriods } from './display-labels'
import { placementChanges, readHistory, type HistoryAction } from './edit-history'
import limits from './adjustments-limits.json'

type Filters = {
  basis: TimetableBasis; disabled: boolean; filter: string; onFilter: (id:string) => void
}
const normalize = (text:string) => text.normalize('NFKC').replace(/\s+/gu,'').toLocaleLowerCase('ko')
const kindLabel = { teacher:'교사', class:'학급', student_group:'학생 집단', room:'교실', equipment:'기자재' }

export function TimetableFindResource({ basis, disabled, filter, onFilter }:Filters) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState<'teacher'|'class'|''>('')
  const query = normalize(search)
  const counts = new Map<string, number>()
  for (const item of basis.resources) counts.set(item.label,(counts.get(item.label) ?? 0)+1)
  function label(item: TimetableBasis['resources'][number]) {
    return counts.get(item.label) === 1 ? item.label : item.label+' ['+item.id+']'
  }
  const matches = basis.resources.filter(item =>
    (!category || item.kind === category) && (!query || normalize(label(item)+' '+kindLabel[item.kind]).includes(query)))
  const current = basis.resources.find(item => item.id === filter)
  const choices = current && !matches.includes(current) ? [current,...matches] : matches
  return <div className="tte-finder">
    <div className="tte-category" role="group" aria-label="찾을 대상">
      {(['','class','teacher'] as const).map(kind => <button key={kind} type="button" disabled={disabled}
        aria-pressed={category===kind} onClick={() => {
          setCategory(kind); setSearch('')
          if (!kind) onFilter('')
        }}>
        {kind ? kindLabel[kind] : '전체'}
      </button>)}
    </div>
    <input type="search" aria-label="학급·교사 찾기" placeholder="학급·교사 찾기" maxLength={limits.searchLength}
      value={search} disabled={disabled} onChange={event => setSearch(event.target.value)}
      onKeyDown={event => {
        if (event.key==='Enter' && !event.nativeEvent.isComposing && matches.length===1) {
          event.preventDefault(); onFilter(matches[0].id)
        }
      }} />
    <select aria-label="표에서 볼 대상" value={filter} disabled={disabled} onChange={event => onFilter(event.target.value)}>
      <option value="">전체 수업</option>
      {choices.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
    </select>
    {(query || category) && <div className="tte-options">
      {matches.slice(0,8).map(item => <button key={item.id} type="button" disabled={disabled} aria-pressed={filter===item.id}
        onClick={() => onFilter(item.id)}>{label(item)}</button>)}
      {!matches.length && <span role="status">일치하는 대상이 없습니다.</span>}
      {matches.length > 8 && <span>전체 {matches.length}개는 위 목록에서 선택</span>}
    </div>}
  </div>
}

export function TimetableEditHistory({ session, basis, disabled, navigate }: {
  session:DraftSession; basis:TimetableBasis; disabled:boolean; navigate:(action:HistoryAction)=>void
}) {
  const {original, past, future} = readHistory(session)
  const changes = useMemo(()=>placementChanges(original,session.placements ?? []),[original,session.placements])
  const lessons = new Map(basis.lessons.map(lesson => [lesson.id,lesson]))
  const resources = new Map(basis.resources.map(row=>[row.id,row.label]))
  const periods = useMemo(() => timetablePeriods(basis.slots), [basis.slots])
  const location = (id?:string) => id ? slotLabel(basis,id,periods) : '미배정'
  return <div className="tte-history">
    <div className="timetable-actions">
      <button type="button" className="secondary" disabled={disabled || !past.length} onClick={()=>navigate('undo')}
        title="Ctrl+Z" aria-keyshortcuts="Control+z Meta+z">직전 배치로 되돌리기</button>
      <button type="button" className="secondary" disabled={disabled || !future.length} onClick={()=>navigate('redo')}
        title="Ctrl+Shift+Z" aria-keyshortcuts="Control+Shift+z Meta+Shift+z Control+y">다시 실행</button>
      <button type="button" className="secondary" disabled={disabled || !changes.length} onClick={()=>navigate('reset')}>처음 배치로 복원</button>
    </div>
    <details>
      <summary>변경 내역 · {changes.length}개 수업</summary>
      {changes.length ? <ol>{changes.map(change => {
        const lesson = lessons.get(change.id)
        return <li key={change.id}><b>{lesson?.label}</b>
          <small>{lesson?.resourceIds.map(id=>resources.get(id)).filter(Boolean).join(' · ')}</small>
          <span>{location(change.before)} → {location(change.after)}</span></li>
      })}</ol> : <p>이번 편집을 시작한 배치와 같습니다.</p>}
    </details>
  </div>
}
