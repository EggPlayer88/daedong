import { useRef, useState } from 'react'
import { isTimetableInternalId } from '../display-labels'
import type { HoursRow } from './analysis'
import { chainSummary, type ChainChoice } from './chain-swap'

const short=(day:string)=>day.slice(5).replace('-','/')
const slot=(row:HoursRow)=>short(row[0])+' '+row[3]+'교시'
const label=(value:string,placeholder:string)=>
  isTimetableInternalId(value)||/\d{1,2}:\d{2}/.test(value)?placeholder:value

export function ChainReview({choice}:{choice:ChainChoice}){
  const {moves,load}=choice
  const summary=chainSummary(choice)
  return <div className="ta-cycle">
    <div className="hr-line"><b>{moves.length}교시 순환</b><span className="hr-met">교과별 시수 유지</span></div>
    <ol aria-label="수업 이동 순서">{moves.map(({from,to,teacher,room},i)=>{
      const values=load.teachers[i].values
      return <li key={i}>
        <span className="ta-index">{i+1}</span>
        <div className="ta-cycle-lesson">
          <b>{label(from[5],'교과')} · {label(teacher,'교사 확인 필요')}</b>
          <small>{label(room,'교실 확인 필요')}</small>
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
