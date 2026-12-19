import { useEffect, useMemo, useState } from 'react'
import type { HoursReport } from './analysis'
import { keyOf, download } from './register'
import { makeupRows, simulateMakeup, type MakeupPick } from './makeup-plan'
import type { Availability } from './availability'
import type { ResourceReview } from './useAvailability'
import type { usePlanProgress } from './usePlanProgress'
import styles from './makeup.css?inline'

export type { MakeupPick } from './makeup-plan'
type Props = {
  onAskAI?: (item:{className:string;subject:string}) => void
  report: HoursReport
  resources?: ResourceReview
  progress?: ReturnType<typeof usePlanProgress>
  initialKey?: string
  plan?: MakeupPick[]
  onPlanChange?: (next: MakeupPick[]) => void
  onCompare: (day: string, group: string, period: number) => void
  onOpenExchange: (day: string) => void
  onEdit: () => void
  onFocus?: (key:string) => void
}
const dayLabel = (d:string) => `${d.slice(5,7)}.${d.slice(8)} (${'일월화수목금토'[new Date(d+'T00:00:00Z').getUTCDay()]})`
const course = (item:{className:string;subject:string}) => keyOf(item.className,item.subject)

const filters = [['all','전체'],['available','배정 가능'],['unknown','확인 필요'],['conflict','충돌']] as const

function Conditions({ item }: { item: Availability }) {
  return <span className="mk-conditions">
    <span data-state={item.teacherStatus}>{item.teacher}</span>
    <span data-state={item.roomStatus}>{item.room}</span>
    {item.detail && <span className="mk-resource">{item.detail}</span>}
    {item.reason && <small>{item.reason}</small>}
  </span>
}

export function MakeupDesk({ report, resources, progress, initialKey, plan, onPlanChange, onCompare, onOpenExchange, onEdit, onFocus, onAskAI }: Props) {
  const [local,setLocal] = useState<MakeupPick[]>([])
  const [key,setKey] = useState(initialKey)
  const [source,setSource] = useState('')
  const [group,setGroup] = useState('')
  useEffect(() => { setKey(initialKey); setSource(''); setStatus('all') }, [initialKey])
  const picks = plan ?? local
  const change = onPlanChange ?? setLocal
  const [status,setStatus] = useState('all')
  const {check,busy,failed} = resources ?? {}
  // 승인용 원문 일치 여부와 참고용 담당 대조는 구분한다. 참고안만 가능한 경우에도
  // 이미 대조된 담당을 다시 찾으라는 오류로 표시하지 않는다.
  function conditionLabel(pick:MakeupPick,item:Availability) {
    if(item.status!=='unknown'||!check?.weekly?.(pick,picks.filter(other=>other.date!==pick.date||
      other.period!==pick.period||other.className!==pick.className)))return item
    return {...item,teacher:check.excel?.(pick)?'엑셀 담당 대조':'기본표상 공강',reason:'참고용 · 운영표 확인 필요'}
  }
  const simulation = useMemo(() => simulateMakeup(report, picks, check), [report,picks,check])
  const { priorities, deficit, selected, remaining, changes, errors } = simulation
  const groups = [...new Set(priorities.map(item=>item.className))].sort((a,b) => a.localeCompare(b,'ko',{numeric:true}))
  const groupFilter = groups.length>1 && groups.includes(group) ? group : ''
  const visible = priorities.filter(item => !groupFilter || item.className===groupFilter)
  const focus = visible.find(item => course(item) === key) ?? visible[0]
  const { choices, capacity, spread } = focus ? simulation.candidates(focus) : { choices: [], capacity: 0, spread: [] }
  const [batch,setBatch] = useState<MakeupPick[]>([])
  const donors = [...new Set(choices.map(option => option.pick.from))]
  const filter = donors.includes(source) ? source : ''
  const options = choices.filter(({pick}) => !filter || pick.from===filter)
  const subset = resources && !busy && !failed ? status : 'all'
  const priority = {available:0,unknown:1,conflict:2}
  const shown = options.filter(c=>subset==='all'||c.condition?.status===subset)
    .sort((a,b)=>priority[a.condition?.status??'unknown']-priority[b.condition?.status??'unknown'])
  const pending = [...selected.values()].filter(pick=>simulation.conditions.get(pick)?.status==='unknown').length
  const known = report.items.filter(i => i.target !== null).length
  function remove(index: number) { change(picks.filter((_,i) => i !== index)) }
  function compare(pick: MakeupPick) { onCompare(pick.date, pick.className, pick.period) }
  function exportPlan() { download(report.year+'_보강검토안',makeupRows(report,picks,check)) }

  return <section className="hr-card hr-makeup" aria-label="보강 검토">
    <style>{styles}</style>
    <header className="hr-line">
      <h3>보강 검토</h3>
      <div className="hr-controls">
        <button type="button" onClick={onEdit}>연간 목표 {known?'수정':'입력'}</button>
        <button type="button" className="hr-primary" disabled={busy || !selected.size || !!errors.size} onClick={exportPlan}>검토안 CSV 받기</button>
      </div>
    </header>
    {progress?.notice&&<small role="status">{progress.notice}</small>}
    {resources && <div className="hr-line mk-review">
      <span aria-live="polite">{busy?'담당 교사와 교실 확인 중…':failed?'교사·교실 조회 실패 · 시수만 비교 중':
        progress?.approved!==undefined&&progress.pending!==undefined?
          '교과 보강 · 연간 승인 '+progress.approved+'교시 · 후보일 동의·승인 대기 '+progress.pending+'교시':
          '확정 기본표 · 날짜별 수업 · 조회된 편성안의 교사·교실 조건'}</span>
      {progress?.first&&<button type="button" onClick={()=>onOpenExchange(progress.first!.date)}>대기 내역 보기</button>}
      <button type="button" disabled={busy} onClick={resources.refresh}>교사·교실 다시 확인</button>
    </div>}
    {errors.size > 0 && <div className="hr-line mk-alert" role="alert">
      <span>다시 확인할 선택 {errors.size}건을 계산에서 제외했습니다.</span>
      <button type="button" onClick={() => change(picks.filter((_,i) => !errors.has(i)))}>제외한 선택만 지우기</button>
    </div>}
    {!focus ? <div className="mk-empty">
      <strong>{known ? '목표가 있는 교과는 모두 충족했습니다.' : '먼저 학급별 연간 목표를 입력하세요.'}</strong>
      <small>목표 미설정 {report.items.length-known}건</small>
    </div> : <>
      <div className="mk-summary" role="status">
        <span>전체 부족 <b>{deficit}</b>시간</span><span>선택 <b>{selected.size}</b>시간{!busy && pending>0 && <small> (확인 필요 {pending})</small>}</span>
        <span>남은 부족 <b>{remaining}</b>시간</span>
      </div>
      <div className="mk-grid">
        <div className="mk-column">
          <div className="hr-line"><strong>학급·과목 {visible.length}건</strong><small>부족 시수 큰 순</small></div>
          {groups.length>1 && <select aria-label="보강 대상 학급" value={groupFilter} onChange={e=>{
            const next=priorities.find(i=>!e.target.value||i.className===e.target.value)
            setGroup(e.target.value); setKey(''); setSource(''); setStatus('all'); if(next)onFocus?.(course(next))
          }}>
            <option value="">모든 학급</option>
            {groups.map(c => <option key={c}>{c}</option>)}
          </select>}
          <div className="mk-priorities" role="group" aria-label="부족한 학급·과목">
            {visible.map(item => <button type="button" key={course(item)} aria-pressed={item===focus}
              onClick={() => { setKey(course(item)); onFocus?.(course(item)); setSource(''); setStatus('all') }}>
              <span>{item.className} {item.subject}</span>
              <span className={item.after===item.target?'hr-met':'hr-short'}>{item.after===item.target?'목표 충족':(item.target-item.after)+'시간 부족'}</span>
            </button>)}
          </div>
        </div>
        <section className="mk-column" aria-label="보강 후보">
          <div className="hr-line">
            <div><strong>{focus.className} {focus.subject} · {focus.before} → {focus.after}시간</strong>
              <small>목표 {focus.target}시간 · 후보 {choices.length}건 · 시수상 최대 {capacity}시간</small></div>
            {onAskAI&&<button type="button" onClick={()=>onAskAI(focus)}>AI로 보강 검토</button>}
            {donors.length>1 && <select aria-label="기존 과목" value={filter} onChange={e=>{setSource(e.target.value);setStatus('all')}}>
              <option value="">모든 초과 과목</option>
              {donors.map(subject=><option key={subject}>{subject}</option>)}
            </select>}
          </div>
          {resources && !busy && !failed && !!choices.length && <div role="group" aria-label="교사·교실 조건" className="hr-controls mk-filters">
            {filters.map(([value,label])=><button key={value} type="button" aria-pressed={subset===value}
              onClick={()=>setStatus(value)}>{label} {value==='all'?options.length:options.filter(c=>c.condition?.status===value).length}</button>)}
          </div>}
          {!filter&&(subset==='all'||subset==='available')&&!errors.size&&!!spread.length&&<div className="hr-line mk-recommend">
            <small>{resources?'배정 가능 · ':''}이 교과가 없는 날부터 하루 한 교시씩</small>
            <button type="button" onClick={()=>{setBatch(spread);change([...picks,...spread])}}>분산 추천 {spread.length}시간 담기</button>
          </div>}
          {!!batch.length&&batch.every(p=>picks.includes(p))&&<div className="hr-line mk-recommend">
            <small role="status">{batch[0].className} {batch[0].to} {batch.length}시간을 검토안에 담았습니다.</small>
            <button type="button" onClick={()=>{change(picks.filter(p=>!batch.includes(p)));setBatch([])}}>추천 담기 취소</button>
          </div>}
          {!choices.length ? <div className="mk-empty">같은 반의 남은 평일 수업 중 초과분을 활용할 후보가 없습니다.</div> :
            !shown.length ? <div className="mk-empty">조건에 맞는 교시가 없습니다.</div> :
            <div className="mk-choices" key={course(focus)+'/'+subset}>
              {shown.map(({pick, donor, active, blocked, reserved, sameDay, condition}) => {
                const label = dayLabel(pick.date)+' '+pick.period+'교시'
                const id = pick.date+'/'+pick.period
                return <div key={id} className="mk-choice" data-active={active}>
                  <label>
                    <input type="checkbox" checked={active} aria-label={label+' '+pick.from+' → '+pick.to}
                      disabled={!!blocked || (!active && (busy || !!errors.size))} onChange={() => {
                        if (active && reserved) remove(picks.indexOf(reserved))
                        else change([...picks,pick])
                      }}/>
                    <span>{label}</span>
                    <span>{pick.from} <span aria-hidden="true">→</span> <b>{pick.to}</b>
                      <small>{blocked && blocked!==condition?.reason ? blocked : (active ? '선택됨' : '초과 '+(donor.after-donor.target)+'시간'+(sameDay?' · 당일 '+pick.to+' 있음':''))}</small>
                    </span>
                    {condition && !busy && <Conditions item={conditionLabel(pick,condition)}/>}
                  </label>
                  <button type="button" aria-label={label+' 대조'} onClick={() => compare(pick)}>대조</button>
                </div>
              })}
            </div>}
        </section>
      </div>
      <details><summary>추천 기준</summary><small>같은 반의 초과 시수를 보강에 활용합니다. 맞교환은 연간 시수가 같습니다. {resources?'확인 필요는 가안으로만 담고 자동 추천에서 제외합니다.':'교사·교실 일정은 따로 확인하세요.'}</small></details>
    </>}
    {changes.length>0 && <section className="mk-results" aria-label="시수 변화">
      <strong>연간 예상 시수 변화</strong>
      <div className="hr-scroll" tabIndex={0} aria-label="보강 전후 시수">
        <table><thead><tr><th>학급 · 교과</th><th>변경 전</th><th>검토안</th><th>목표</th><th>부족</th></tr></thead>
          <tbody>{changes.map(item => <tr key={course(item)}>
            <th scope="row">{item.className} · {item.subject}</th><td>{item.before}</td><td><b className="hr-surplus">{item.after}</b></td>
            <td>{item.target}</td><td className={item.target>item.after?'hr-short':'hr-met'}>{Math.max(0,item.target-item.after)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>}
    {picks.length>0 && <section className="mk-results" aria-label="선택한 보강 검토안">
      <div className="hr-line"><strong>선택한 교시</strong><small>미확정 · 검토안은 CSV로도 보관할 수 있습니다.</small></div>
      {picks.map((pick,index) => <div key={index} className="hr-line mk-picked">
        <span>{pick?.className} · {pick?.date} {pick?.period}교시 · {pick?.from} → {pick?.to}</span>
        {!busy && simulation.conditions.has(pick) && <Conditions item={conditionLabel(pick,simulation.conditions.get(pick)!)}/>}
        <div className="hr-controls">
          {errors.has(index) ? <b className="hr-short">{errors.get(index)}</b> : <>
            <button type="button" onClick={() => compare(pick)}>날짜 대조</button>
            <button type="button" disabled={busy} onClick={() => onOpenExchange(pick.date)}>교환·변경 검토</button>
          </>}
          <button type="button" onClick={() => remove(index)}>선택 해제</button>
        </div>
      </div>)}
    </section>}
  </section>
}
