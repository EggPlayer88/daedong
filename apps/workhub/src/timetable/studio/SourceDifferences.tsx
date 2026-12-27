import { useEffect, useId, useRef, useState } from 'react'
import { keyAt, type Desk } from './desk'
import { download } from './register'
import { localTime } from './internal'
import { decisionLabels, type SourceComparison } from './source-comparison'
import { singleHourImpact } from './sync-impact'
import type { useSyncImpact } from './SyncImpact'

type Impact=ReturnType<typeof useSyncImpact>
const signed=(n:number)=>n>0?'+'+n:String(n)

export function SourceDetail({desk,id,impact,back}:{desk:Desk;id:string;impact:Impact;back:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null), title=useId()
  const original=desk.sourceComparison?.rows.find(row=>keyAt(row)===id)
  const pending=desk.changes.find(row=>keyAt(row)===id)
  const row=original??pending
  useEffect(()=>{dialog.current?.showModal()},[])
  if(!row)return null
  const [day,group,period,,api]=row
  const working=original?.[5]??pending?.[3]
  const {basis,notice,custom}=impact
  const held=desk.heldDays?.[day]
  const result=!held&&basis&&singleHourImpact(basis,original,pending)
  return <dialog className="hd-cell" aria-labelledby={title} ref={dialog} onClose={back}>
    <div className="hr-line">
      <h3 id={title}>{day} · {group}반 {period}교시</h3>
      <button type="button" onClick={()=>dialog.current?.close()}>목록으로 돌아가기</button>
    </div>
    <div className="hd-values">
      {original&&<div><small>확정 엑셀</small><strong>{original[3]||'빈칸'}</strong></div>}
      <div><small>현재 관리실</small><strong>{working||'빈칸'}</strong></div>
      <div><small>나이스 API</small><strong>{api||'빈칸'}</strong></div>
    </div>
    {held?<p className="hr-attention">이전 자료입니다. 정상 수신 후 다시 열어 시수 변동을 확인하세요.</p>
      :<p>{decisionLabels[original?.[6]??'pending']} · 이 한 칸만 API와 맞춘다고 가정합니다. 선택과 시간표는 그대로입니다.</p>}
    {held?null:working===api?<strong>관리실과 API가 이미 일치해 추가 증감이 없습니다.</strong>
    :!result||!basis?notice??<p className="hr-attention">시수 집계 자료를 확인한 뒤 비교할 수 있습니다.</p>
    :result.error!==undefined?<p className="hr-attention">{result.error}</p>
    :result.protectedCount?<strong>보호된 교시로 반영할 수 없습니다. 시수 변동 없음</strong>
    :result.matched?<strong>승인 내역에 이미 반영된 교시입니다. 시수 변동 없음</strong>
    :!result.changes.length?<strong>집계 교과가 같아 시수 변동이 없습니다.</strong>
    :<>
      <small>{custom?'개인 목표':'학교 기준'} · {basis.report.cutoff}까지 누계 · {group}반 학급 시수</small>
      {result.changes.map(c=><div className="hd-change" key={c.subject}>
        <strong>{c.subject} {signed(c.after-c.before)}시간</strong>
        <span>누계 {c.completed} → {c.current}</span>
        <span>학년 말 {c.before} → {c.after}</span>
        <span className={c.target!==null&&c.after<c.target?'hr-attention':''}>
          {c.target===null?'목표 미설정':'목표 '+c.target+' 대비 '+(c.after===c.target?'충족':signed(c.after-c.target))}
        </span>
      </div>)}
    </>}
  </dialog>
}

export function SourceDifferences({data,year,inspect,heldDays}:{
  data:SourceComparison;heldDays?:Desk['heldDays'];year:number;inspect:(id:string,trigger:HTMLButtonElement)=>void
}){
  const [group,pick]=useState(''), [month,choose]=useState(''), [status,filter]=useState('')
  const [limit,more]=useState(25)
  const {rows,received,confirmedAt}=data
  const matches=rows.filter(r=>(!group||r[1]===group)&&(!month||r[0].startsWith(month))&&(!status||r[6]===status))
  const groups=[...new Set(rows.map(r=>r[1]))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
  const months=[...new Set(rows.map(r=>r[0].slice(0,7)))].sort()
  const pending=rows.filter(r=>r[6]==='pending').length
  const dates=(day:string)=>(received[day]?localTime(received[day]):'초기 자료')+(heldDays?.[day]?' · 이전 자료 · 재조회 필요':'')
  const exportRows=()=>download(year+'_엑셀_API_차이',[
    ['날짜','학급','교시','엑셀 원본','나이스 API','관리실','처리','해당 일자 API 수신'],
    ...matches.map(([day,c,p,x,a,w,s])=>[day,c,p,x,a,w,decisionLabels[s],dates(day)])])
  return <details className="hd-sources" open={rows.length>0}>
    <summary>엑셀 ↔ API 차이 <b>{rows.length.toLocaleString('ko-KR')}칸</b>
      {!!rows.length&&<small>검토 대기 {pending} · 확인한 차이 {rows.length-pending}</small>}</summary>
    {!confirmedAt?<p>엑셀을 확정하면 원본 간 차이가 표시됩니다.</p>:<>
      <p>최근 엑셀 확정 {localTime(confirmedAt)} · 확정한 엑셀은 유지됩니다. 날짜를 누르면 한 칸의 시수 증감을 확인할 수 있습니다.</p>
      {rows.length>0&&<>
        <div className="hr-controls">
          <select aria-label="원본 차이 학급" value={group} onChange={e=>{pick(e.target.value);more(25)}}>
            <option value="">전체 학급</option>{groups.map(g=><option key={g} value={g}>{g}반</option>)}
          </select>
          <select aria-label="원본 차이 월" value={month} onChange={e=>{choose(e.target.value);more(25)}}>
            <option value="">전체 기간</option>{months.map(m=><option key={m}>{m}</option>)}
          </select>
          <select aria-label="원본 차이 처리 상태" value={status} onChange={e=>{filter(e.target.value);more(25)}}>
            <option value="">처리 전체</option>
            {Object.entries(decisionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
          <button type="button" disabled={!matches.length} onClick={exportRows}>원본 차이 CSV · {matches.length}칸</button>
        </div>
        {matches.length?<div className="hr-scroll hd-table" tabIndex={0}>
          <table aria-label="엑셀과 API 원본 차이"><thead><tr><th>날짜 · 학급</th><th>엑셀</th><th>API</th><th>관리실</th><th>처리</th></tr></thead>
            <tbody>{matches.slice(0,limit).map(([day,c,p,x,a,w,s])=><tr key={keyAt([day,c,p])}
              onClick={e=>{
                const trigger=e.currentTarget.querySelector('button')
                if(trigger)inspect(keyAt([day,c,p]),trigger)
              }}>
              <th scope="row"><button type="button" className="hd-inspect" aria-haspopup="dialog">
                {day} · {c}반 {p}교시 <span>시수 증감</span>
              </button><small>API {dates(day)}</small></th>
              <td data-caption="엑셀">{x||'빈칸'}</td><td data-caption="API">{a||'빈칸'}</td>
              <td data-caption="관리실"><strong>{w||'빈칸'}</strong></td>
              <td className={s==='pending'?'hr-attention':''}>{decisionLabels[s]}</td>
            </tr>)}</tbody>
          </table>
          {limit<matches.length&&<button type="button" onClick={()=>more(limit+25)}>원본 차이 더 보기</button>}
        </div>:<p role="status">이 조건에 맞는 차이가 없습니다.</p>}
      </>}
    </>}
  </details>
}
