import { useRef, useState } from 'react'
import { isTimetableInternalId } from '../display-labels'
import { hoursTotals, type HoursReport, type HoursRow } from './analysis'
import { chainSummary, type ChainChoice, type searchChains } from './chain-swap'

const short=(day:string)=>day.slice(5).replace('-','/')
const slot=(row:HoursRow)=>short(row[0])+' '+row[3]+'교시'
const label=(value:string,placeholder:string)=>
  isTimetableInternalId(value)||/\d{1,2}:\d{2}/.test(value)?placeholder:value

export function ChainResults({result,className,report,custom}:{
  result:ReturnType<typeof searchChains>; className:string; report:HoursReport; custom:boolean
}){
  const {found,choices,limited,examined,missing,conflict}=result
  const goals=hoursTotals(report.items.filter(i=>i.className===className))
  return <div role="status">
    {limited&&<small className="hr-attention">탐색 한도 도달 · 이동 경로 {examined}건까지만 검토했어요. 희망 교시를 좁혀 다시 확인해 주세요.</small>}
    {missing&&<small className="hr-attention">자료 부족 · {missing}</small>}
    {!found&&conflict&&<small>제약 충돌 예시 · {conflict}</small>}
    {!found&&!limited&&!missing&&<small>현재 조건을 만족하는 연쇄 교환이 없어요.</small>}
    {found>0&&<>
      <b>부족 시수 해소 0시간 · 모든 안에서 같은 반의 교과별 시수가 유지됩니다.</b>
      <small>{custom?'개인 목표':'학교 목표'} · {goals.count?
        goals.count+'과목의 연간 예상 부족 '+goals.missing+'시간 유지':'목표 미설정으로 예상 부족은 확인 필요'}</small>
      {found>1&&<small>확인한 {found}안{found>choices.length?' 중 '+choices.length+'안':''} · 교사별 일일 수업 쏠림이 덜한 순</small>}
    </>}
  </div>
}

export function ChainReview({choice}:{choice:ChainChoice}){
  const {moves,load}=choice
  const summary=chainSummary(choice)
  return <div className="ta-cycle">
    <div className="hr-line"><b>{moves.length}교시 순환</b><span className="hr-met">교과별 시수 유지</span></div>
    <ol aria-label="수업 이동 순서">{moves.map(({from,to,teacher,room},i)=>{
      const values=load.teachers[i].values
      const change=values.reduce((sum,v)=>sum+v.after*v.after-v.before*v.before,0)
      return <li key={i}>
        <span className="ta-index">{i+1}</span>
        <div className="ta-cycle-lesson">
          <b>{label(from[5],'교과')} · {label(teacher,'교사 확인 필요')}</b>
          <small>{label(room,'교실 확인 필요')}</small>
          {!!change&&<small>{change<0?'수업 쏠림 완화':'수업 쏠림 증가'}</small>}
        </div>
        <div className="ta-cycle-route">
          <div><span>{slot(from)}</span> <b>→</b> <span>{slot(to)}</span></div>
          <small>하루 수업 · {values.map(v=>short(v.date)+' '+v.before+
            (v.before===v.after?'교시 유지':' → '+v.after+'교시')).join(' · ')}</small>
        </div>
      </li>
    })}</ol>
    <div className="hr-line"><b>하루 최대 수업</b><b>{load.before} → {load.after}교시</b></div>
    {summary&&<Consultation key={summary} text={summary}/>}
  </div>
}

function Consultation({text}:{text:string}){
  const field=useRef<HTMLTextAreaElement>(null)
  const [status,set]=useState<'copying'|'done'|'manual'>()
  async function copy(){
    set('copying')
    try{
      await navigator.clipboard.writeText(text)
      set('done')
    }catch{
      set('manual')
      if(field.current?.closest('details[open]')){
        field.current.focus()
        field.current.select()
      }
    }
  }
  return <details className="ta-consult">
    <summary>교사용 협의문</summary>
    <textarea aria-label="협의문 미리보기" readOnly ref={field} value={text} rows={text.split('\n').length}/>
    <div className="hr-controls">
      <button type="button" disabled={status==='copying'} onClick={()=>void copy()}>협의문 복사</button>
      <small role="status">{status==='done'?'복사했어요.':status==='manual'?'위 내용을 선택해서 직접 복사해 주세요.':
        status==='copying'?'복사 중…':'이름·교실 제외'}</small>
    </div>
  </details>
}
