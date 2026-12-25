import { useMemo, useState, useRef, useEffect } from 'react'
import { makeSuggestions, type HoursItem, type HoursReport } from './analysis'
import { keyOf, download, type Register } from './register'
import { slotKey } from './comparison'
import { defaults, gradeGaps, indexHours, labels, metrics, sliceHours, sumCells, type Metric, type Filters } from './grid'

import { formula, HoursOverview } from './HoursOverview'
import type { Curriculum } from './curriculum'

type Props = {
  onAskAI?:(item:HoursItem)=>void
  curriculum?:Curriculum
  beforeApproval?:Register['beforeApproval']
  report:HoursReport; classes:string[]; filters:Filters; onFilter:(f:Filters)=>void
  onEdit:(i:HoursItem)=>void; onMakeup:(i:HoursItem)=>void; onGroup:(c:string)=>void
  onOpenExchange:(day?:string)=>void; onCompare:(day:string,c:string,p?:number)=>void
  onWeek:(day:string,c:string,subject:string)=>void
}
const idOf = (i:HoursItem)=>keyOf(i.className,i.subject)
const balance = (i:HoursItem)=>i.delta===null?'미설정':i.delta===0?'충족':Math.abs(i.delta)+' '+labels[i.status]
const fmt = (n:number|null,m:Metric)=>n===null?'—':(n>0&&m==='delta'?'+':'')+n.toLocaleString('ko-KR')

export function HourGrid(props:Props) {
  const {report,classes,filters:f,onFilter}=props
  const {columns,items,byId,subjects}=sliceHours(report,classes,f)
  const {value,firstPast}=useMemo(()=>indexHours(report),[report])
  const courses=[...new Set(report.items.map(i=>i.subject))].sort((a,b)=>a.localeCompare(b,'ko'))
  const grades=[...new Set(classes.map(c=>c.split('-')[0]))]
  const selected=byId.get(f.current)
  const metric=f.metric, list=f.list, overview=f.overview && !list
  const trigger=useRef<HTMLButtonElement|null>(null)
  const [order,sort]=useState('group')
  const [byGap,sortByGap]=useState(false)
  const [filtersOpen,setFiltersOpen]=useState(false)
  const ordered=order==='group'?items:[...items].sort((a,b)=>order==='delta'
    ? (a.delta??Infinity)-(b.delta??Infinity)
    : b.projected-a.projected)
  function change(patch:Partial<Filters>){onFilter({...f,current:'',...patch})}
  function inspect(i:HoursItem,button:HTMLButtonElement) {
    trigger.current=button
    props.onGroup(i.className)
    change({current:selected===i?'':idOf(i)})
  }
  const rows=subjects.map(s=>{
    const cells=columns.map(c=>byId.get(keyOf(c,s)))
    const gap=gradeGaps(cells.filter((i):i is HoursItem=>!!i),i=>value(i,metric))
    return {s,cells,gap}
  })
  const totals=columns.map(c=>sumCells(items.filter(i=>i.className===c).map(i=>value(i,metric))))
  if(byGap)rows.sort((a,b)=>(b.gap??-1)-(a.gap??-1))
  const boundary=(index:number)=>index>0&&columns[index-1].split('-')[0]!==columns[index].split('-')[0]
  const filtered=!!(f.subject||f.status||f.scope)
  const filterSummary=[
    f.scope&&(grades.includes(f.scope)?f.scope+'학년':f.scope),
    f.subject,
    Object.entries(labels).find(([key])=>key===f.status)?.[1],
  ].filter(Boolean).join(' · ')
  return <section className="hr-card hr-grid" aria-label="교과별 학급 시수" data-overview={overview}>
    <div className="hr-line"><div className="hr-controls hr-filters">
      <button className="hr-filter-open" type="button" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round"><path d="M3 5h18M6 12h12m-8 7h4"/></svg>
        필터{!filtersOpen&&filterSummary?' · '+filterSummary:''}
      </button>
      <select aria-label="시수 학급" value={f.scope} onChange={e=>{
        if(classes.includes(e.target.value))props.onGroup(e.target.value)
        change({scope:e.target.value})
      }}>
        <option value="">전체 학급</option>{grades.map(g=><optgroup key={g} label={g+'학년'}>
          <option value={g}>{g}학년 전체</option>{classes.filter(c=>c.startsWith(g+'-')).map(c=><option value={c} key={c}>{c}반</option>)}
        </optgroup>)}</select>
      <select aria-label="교과별 학급 비교" value={f.subject} onChange={e=>change({subject:e.target.value,list:!overview && !!(e.target.value||f.status)})}>
        <option value="">전체 교과</option>{courses.map(s=><option key={s}>{s}</option>)}</select>
      <select aria-label="목표 대비 필터" value={f.status} onChange={e=>change({status:e.target.value,list:!overview && !!(e.target.value||f.subject)})}>
        <option value="">전체 상태</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
      {overview && <button type="button" className="hr-deficit" aria-pressed={f.status==='short'}
        onClick={()=>change({status:f.status==='short'?'':'short'})}>부족만 보기</button>}
      {filtered&&<button type="button" onClick={()=>onFilter(defaults)}>초기화</button>}
    </div>
    <div className="hr-toggle">
      <button type="button" aria-pressed={!!overview} onClick={()=>change({list:false,overview:true})}>시수 현황</button>
      <button type="button" aria-pressed={!list&&!overview} onClick={()=>change({list:false,overview:false})}>비교표</button>
      <button type="button" aria-pressed={list} onClick={()=>change({list:true,overview:false})}>상세 목록</button>
    </div></div>
    {selected&&<ItemReview key={f.current} {...props} item={selected} close={()=>{change({});trigger.current?.focus()}}/>}
    {!items.length?<p role="status">{f.status&&f.status!=='unset'&&!report.items.some(i=>i.target!==null&&columns.includes(i.className)&&(!f.subject||i.subject===f.subject))
      ? '연간 목표를 먼저 입력해 주세요.' : '선택한 조건에 해당하는 교과가 없습니다.'}</p>:overview?<HoursOverview classes={columns} items={items} curriculum={props.curriculum} selected={selected} onInspect={inspect}/>:<>
      <div className="hr-line"><div className="hr-controls">
        {list?<select value={order} aria-label="목록 정렬" onChange={e=>sort(e.target.value)}>
          <option value="group">학급순</option><option value="delta">부족 많은 순</option><option value="projected">예상 많은 순</option></select>
          :<select value={metric} aria-label="비교할 시수" onChange={e=>change({metric:e.target.value as Metric})}>
          {Object.entries(metrics).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>}
        <small>학급·교과 {items.length}건 · {items.reduce((n,i)=>n+i.projected,0).toLocaleString('ko-KR')}시간 예상</small>
      </div>{!list&&<button type="button" className="hr-link" onClick={()=>download(report.year+'_시수비교_'+metrics[metric],[
        [metrics[metric],...columns.map(c=>c+'반'),'같은 학년 최대 차이'],
        ...rows.map(({s,cells,gap})=>[s,...cells.map(i=>i?value(i,metric)??'':''),gap??'']),
        ['표시 합계',...totals.map(n=>n??''),'']
      ])}>비교표 CSV ↓</button>}</div>
      <div className="hr-scroll" tabIndex={0} aria-label="시수 비교표">
        {!list?<table className="hr-matrix">
          <thead><tr><th scope="col">교과</th>{columns.map((c,k)=><th key={c} data-boundary={boundary(k)} scope="col">{c}</th>)}
            <th scope="col" aria-sort={byGap?'descending':'none'}><button type="button" title="같은 학년 내 최대 차이"
              aria-label="반별 차이 큰 순" aria-pressed={byGap} onClick={()=>sortByGap(!byGap)}>반별 차이 {byGap?'↓':'↕'}</button></th></tr></thead>
          <tbody>{rows.map(({s,cells,gap})=><tr key={s}><th scope="row"><button type="button" onClick={()=>change({subject:s,list:true})}>{s} ›</button></th>
            {cells.map((i,k)=>{
              if (!i) return <td key={columns[k]} data-boundary={boundary(k)} aria-label="해당 없음" className="hr-muted">·</td>
              const n=value(i,metric)
              return <td key={columns[k]} data-boundary={boundary(k)} data-course={i.status}><button type="button" aria-expanded={selected===i}
                aria-label={i.className+' '+s+' '+metrics[metric]+' '+(n===null?'미설정':n+'시간')+' 상세'}
                title={i.className+' '+s+' · 예상 '+i.projected+'시간 · 목표 '+(i.target??'미정')}
                onClick={e=>inspect(i,e.currentTarget)}>
                {fmt(n,metric)}{i.delta!==null&&i.delta!==0&&metric!=='delta'&&<small aria-label={balance(i)}>{fmt(i.delta,'delta')}</small>}
              </button></td>
            })}
            <td className={gap?'hr-gap':'hr-muted'}>{gap??'—'}</td></tr>)}</tbody>
          <tfoot><tr><th scope="row">표시 합계</th>{totals.map((v,i)=><td key={columns[i]} data-boundary={boundary(i)}>{fmt(v,metric)}</td>)}<td/></tr></tfoot>
        </table>:<table><thead><tr><th>학급 · 교과</th><th>1학기 누계</th><th>2학기 누계</th><th>현재 누계</th><th>예정</th><th>학년 말 예상</th><th>연간 목표</th><th>예상 과부족</th></tr></thead>
          <tbody>{ordered.map(i=>{
            const first=firstPast.get(idOf(i))??0
            return <tr key={idOf(i)} data-active={selected===i}>
              <th scope="row"><button type="button" aria-expanded={selected===i} onClick={e=>inspect(i,e.currentTarget)}>{i.className} · {i.subject} ›</button></th>
              <td>{first}</td><td>{i.completed-first}</td><td>{i.completed}</td><td>{i.remaining}</td><td><b>{i.projected}</b></td>
              <td>{i.target??'—'}</td><td><span className={'hr-tag hr-'+i.status}>{balance(i)}</span></td>
            </tr>
          })}</tbody></table>}
      </div>
      {!list&&<small>반별 차이 = 같은 학년의 최대 차이 · ±는 연간 목표 대비 · 점은 해당 없음 · —는 미정 또는 비교 불가</small>}
    </>}
  </section>
}

export function MonthSlots({month,rows,beforeApproval,onWeek,onCompare}:Pick<Props,'beforeApproval'|'onWeek'|'onCompare'>&{
  month:string; rows:HoursReport['rows']
}) {
  return <div className="hr-slots"><b>{Number(month.slice(-2))}월 수업</b>
    {rows.filter(r=>r[0].startsWith(month)).map(([d,,group,p,source,subject,kind])=>{
      const key=slotKey(d,group,p)
      // 원문과 집계명이 다른 별칭도 있으므로 실제 승인으로 바뀐 교시만 구분한다.
      const prior=beforeApproval?.get(key)
      return <div className="hr-line" key={key}>
        <span>{d.slice(5).replace('-','/')} · {p}교시 · {prior?subject+' (승인 · 변경 전 '+prior[4]+')':source}{kind==='고사'&&' (고사)'}</span>
        <div className="hr-controls"><button type="button" onClick={()=>onWeek(d,group,subject)}>주간표</button>
          <button type="button" onClick={()=>onCompare(d,group,p)}>나이스 대조</button></div>
      </div>
    })}
  </div>
}

function ItemReview({report,item,curriculum,beforeApproval,close,onEdit,onMakeup,onOpenExchange,onCompare,onWeek,onAskAI}:Props&{item:HoursItem;close:()=>void}) {
  const [month,pick]=useState('')
  const panel=useRef<HTMLElement>(null)
  useEffect(()=>{panel.current?.focus({preventScroll:true});panel.current?.scrollIntoView({block:'nearest'})},[])
  const group=item.className, subject=item.subject
  const rows=report.rows.filter(r=>r[2]===group&&r[5]===subject)
  const exams=rows.filter(r=>r[6]==='고사')
  const pastExams=exams.filter(r=>r[0]<=report.cutoff).length
  const goal=formula(curriculum,item)
  const months=new Map<string,number>()
  for (const [d] of rows) {const m=d.slice(0,7);months.set(m,(months.get(m)??0)+1)}
  const max=Math.max(1,...months.values())
  return <aside className="hr-detail" ref={panel} tabIndex={-1} onKeyDown={e=>{if(e.key==='Escape')close()}} aria-label={group+' '+subject+' 상세'}>
    <div className="hr-line"><h3>{group} · {subject}</h3>
      <button type="button" className="hr-link" onClick={close}>상세 닫기</button></div>
    <div className="hr-controls"><b>누계 {item.completed} + 예정 {item.remaining} = 예상 {item.projected}시간</b>
      <button type="button" onClick={()=>onEdit(item)}>목표 {item.target===null?'설정':item.target+'시간 수정'}</button>
      {item.target!==null&&<strong className={'hr-'+item.status}>{balance(item)}</strong>}</div>
    {goal&&<small>{goal}</small>}
    {exams.length>0&&<small>지필고사 {exams.length}시간 포함 (누계 {pastExams} · 예정 {exams.length-pastExams}) · 고사 교시는 교환하거나 보강으로 바꿀 수 없습니다.</small>}
    {!!rows.length&&<div className="hr-months" aria-label="월별 편성 시수">{Array.from(months,([m,v])=><button type="button" key={m}
      aria-label={m+' 수업 '+v+'시간'} aria-expanded={month===m} onClick={()=>pick(month===m?'':m)}>
      <b>{v}</b><span style={{height:Math.max(3,Math.round(44*v/max))+'px'}}/><small>{Number(m.slice(-2))}월</small></button>)}</div>}
    {month&&<MonthSlots month={month} rows={rows} beforeApproval={beforeApproval} onWeek={onWeek} onCompare={onCompare}/>}
    {makeSuggestions(report,item).map(s=><div key={s.text} className="hr-line"><span>{s.text}</span>
      {s.date&&<div className="hr-controls"><button type="button" onClick={()=>onCompare(s.date!,group)}>해당 날짜 대조</button>
        <button type="button" onClick={()=>onOpenExchange(s.date)}>교환·변경 검토 →</button></div>}</div>)}
    {item.status==='short'&&<div className="hr-controls">
      <button className="hr-primary" type="button" onClick={()=>onMakeup(item)}>보강 후보 비교</button>
      {onAskAI&&<button type="button" onClick={()=>onAskAI(item)}>AI로 보강 검토</button>}
    </div>}
  </aside>
}
