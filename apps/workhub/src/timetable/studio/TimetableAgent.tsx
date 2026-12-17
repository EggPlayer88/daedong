import { useEffect, useRef, useState } from 'react'
import { answerAgent, type AgentAnswer, type AgentDestination, type AgentLink, type AgentSource } from './agent'
import type { DeskIntent } from './desk'
import styles from './agent.css?inline'

export type { AgentDestination } from './agent'
type Props = AgentSource & {
  onBack:()=>void
  onSonnet:(question:string)=>void
  onDesk:(v:DeskIntent)=>void
  onGo:(destination:AgentDestination,date?:string,group?:string)=>void
}
type Turn = {question:string; reply:AgentAnswer}
const samples=[
  ['시수 확인','부족한 과목을 알려줘'],
  ['교환·승인','승인 현황 보여줘'],
  ['담당 교사','교사 배정 확인하기'],
  ['나이스','최신 자료 불러와'],
]
function Sparkle(){
  return <svg aria-hidden="true" width="24" height="24" fill="currentColor" viewBox="0 0 24 24">
    <path d="M10 3C11.5 10 12 11 19 13c-7 1.6-7.6 2.6-9 10-1.5-7.4-2-8.4-9-10 7-2 7.5-3 9-10ZM19 0c.7 3.6 1.3 4.1 5 5-3.7.8-4.3 1.4-5 5-.8-3.6-1.3-4.2-5-5 3.7-.9 4.2-1.4 5-5Z"/>
  </svg>
}
export function TimetableAgent(props:Props) {
  const {current,canConfirm,report,register,date}=props
  const [query,type]=useState('')
  const [turns,show]=useState<Turn[]>([])
  const [prefix,continueWith]=useState('')
  const input=useRef<HTMLTextAreaElement>(null)
  const latest=useRef<HTMLDivElement>(null)
  const last=turns.at(-1)
  // 보고서가 갱신되면 낡은 답변의 버튼이나 보완 중인 교시를 다시 쓰지 않는다.
  useEffect(()=>{show([]);continueWith('')},[report,register,date,canConfirm,current])
  useEffect(()=>{
    if(last)latest.current?.scrollIntoView({block:'nearest'})
  },[last])
  function ask(raw:string){
    const question=raw.trim()
    if(!question||!current)return
    const reply=answerAgent(props,question,prefix)
    show(prev=>[...prev.slice(-7),{question,reply}])
    type('')
    continueWith(reply.pending??'')
    input.current?.focus({preventScroll:true})
  }
  function reset(){
    type('');continueWith('');show([])
    input.current?.focus()
  }
  function review(link:AgentLink){
    if(!current)return
    if('desk' in link){
      if(canConfirm)props.onDesk(link.desk)
    } else if(canConfirm||link.destination!=='excel')props.onGo(link.destination,link.date,link.group)
  }
  const sample=register.rows.find(r=>r[0]>=date&&r[6]==='수업·활동')??register.rows[0]
  const hint=sample ? sample[2]+' '+sample[0].slice(5).replace('-','/')+' '+sample[3]+'교시 무슨 수업이야?' : '부족한 과목을 알려줘'
  return <section className="ta-panel" aria-label="시간표 도우미">
    <style>{styles}</style>
    <header className="hr-line">
      <div className="ta-heading"><span><Sparkle/></span><h2>시간표 도우미</h2></div>
      <div className="hr-controls">
        {!!(last||query.trim())&&<button type="button" onClick={reset}>새 대화</button>}
        <button type="button" onClick={props.onBack}>돌아가기</button>
      </div>
    </header>
    {!current?<p role="status">최신 시간표를 확인하는 중이에요.</p>: <div className="ta-body">
      {!last&&<div className="ta-start">
        <h3>어떤 수업을 확인할까요?</h3>
        <div className="ta-samples">{[...samples.slice(0,3),canConfirm?samples[3]:['나이스','나이스 대조']].map(([topic,text])=>
          <button key={text} type="button" onClick={()=>ask(topic==='나이스'&&canConfirm?'나이스 '+text:text)}><span>{topic}</span>{text}</button>)}</div>
        <div className="hr-examples">
          <button type="button" onClick={()=>ask(hint)}>{hint}</button>
          {canConfirm&&<button type="button" onClick={()=>ask('과목 바꿔줘')}>과목 바꾸기</button>}
          <button type="button" onClick={()=>ask('보강 추천')}>보강 추천</button>
        </div>
      </div>}
      <div className="ta-log" role="log" aria-label="시간표 대화">
        {turns.map(({question,reply},i)=><div className="ta-turn" key={i}>
          <p className="ta-ask">{question}</p>
          <div ref={i===turns.length-1?latest:undefined} className="ta-reply">
            {reply.title&&<strong>{reply.title}</strong>}
            <p>{reply.text}</p>
            {i===turns.length-1&&<div className="hr-controls">
              {reply.links?.map((link,n)=><button key={link.label} type="button" className={!n?'hr-primary':''} onClick={()=>review(link)}>{link.label}</button>)}
              {reply.sonnet&&<button type="button" onClick={()=>props.onSonnet(question)}>Sonnet에 질문 옮기기</button>}
            </div>}
          </div>
        </div>)}
      </div>
      <form onSubmit={e=>{e.preventDefault();ask(query)}}>
        <div className="ta-compose">
          <textarea rows={2} aria-label="시간표 질문" placeholder={prefix?'빠진 정보만 적어 주세요':'시간표에 대해 물어보세요'} maxLength={500}
            ref={input} value={query} onChange={e=>type(e.target.value)}
            onKeyDown={e=>{
              if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){
                e.preventDefault();ask(query)
              }
            }}/>
          <button className="hr-primary" type="submit" aria-label="시간표 질문 보내기" disabled={!query.trim()}>
            <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20V4m-7 7 7-7 7 7"/>
            </svg>
          </button>
        </div>
        <div className="hr-line ta-foot">
          <small>{prefix?'변경 초안 작성 중':'현재 시간표 조회 · 무료'}</small>
          {prefix?<button type="button" onClick={reset}>초안 취소</button>:<button type="button" onClick={()=>props.onSonnet(query.trim())}>Sonnet 시수 분석 · 유료</button>}
        </div>
      </form>
    </div>}
  </section>
}
