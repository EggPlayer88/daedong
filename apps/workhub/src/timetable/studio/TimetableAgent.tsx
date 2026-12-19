import { useEffect, useRef, useState } from 'react'
import { answerAgent, type AgentAnswer, type AgentDestination, type AgentLink, type AgentSource } from './agent'
import type { DeskIntent } from './desk'
import { AgentSwap } from './AgentSwap'
import { AgentEdit } from './AgentEdit'
import { AgentMakeup } from './AgentMakeup'
import { YearAdjustment } from './YearAdjustment'
import { refineDraft } from './agent-plans'
import type { EditContext } from './EditImpact'
import type { MakeupPick } from './makeup-plan'
import type { ResourceReview } from './useAvailability'
import styles from './agent.css?inline'

export type { AgentDestination } from './agent'
type Props = AgentSource & {
  context?:EditContext
  initial?:AgentTurn
  makeup?:{
    resources?:ResourceReview; plan:MakeupPick[]; allow:boolean; referenceOnly:boolean
    canApprove:boolean; onReview:(next:MakeupPick[])=>void; active:(needed:boolean)=>void
  }
  onBack:()=>void
  onSonnet:(question:string)=>void
  onDesk:(v:DeskIntent)=>void
  onGo:(destination:AgentDestination,date?:string,group?:string)=>void
}
export type AgentTurn = {question:string; reply:AgentAnswer}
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
  const {current,canConfirm,report,register,date,context,makeup}=props
  const [query,type]=useState('')
  const [turns,show]=useState<AgentTurn[]>(()=>props.initial?[props.initial]:[])
  const [prefix,continueWith]=useState('')
  const input=useRef<HTMLTextAreaElement>(null)
  const latest=useRef<HTMLDivElement>(null)
  const last=turns.at(-1)
  const plan=canConfirm&&current&&context?.current?last?.reply.plan:undefined
  const needMakeup=plan?.kind==='makeup'
  useEffect(()=>{
    if(!needMakeup||!makeup?.active)return
    makeup.active(true)
    return ()=>makeup.active(false)
  },[needMakeup,makeup?.active])
  // 보고서가 갱신되면 낡은 답변의 버튼이나 보완 중인 교시를 다시 쓰지 않는다.
  const basis=useRef({report,register,date,canConfirm,current})
  useEffect(()=>{
    const prev=basis.current
    if(report!==prev.report||register!==prev.register||date!==prev.date||canConfirm!==prev.canConfirm||current!==prev.current){
      show([]);continueWith('')
      basis.current={report,register,date,canConfirm,current}
    }
  },[report,register,date,canConfirm,current])
  useEffect(()=>{
    if(last)latest.current?.scrollIntoView({block:'nearest'})
  },[last])
  function ask(raw:string){
    const question=raw.trim()
    if(!question||!current)return
    const full=[prefix,question].join(' ').trim()
    const reply=(plan&&!prefix?refineDraft(props,plan,question):undefined)??answerAgent(props,full)
    show(prev=>[...prev.slice(-7),{question:full,reply}])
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
  const sample=register.rows.find(r=>r[0]>=date&&r[6]==='수업·활동'&&!register.beforeApproval?.has([r[0],r[2],r[3]].join('/')))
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
        <h3>{canConfirm?'어떤 수업을 조정할까요?':'어떤 수업을 확인할까요?'}</h3>
        {canConfirm&&<div className="ta-actions">
          <button type="button" aria-label="과목 바꾸기" onClick={()=>ask('과목 바꿔줘')}><b>과목 바꾸기</b><small>편집 전후 시수 비교</small></button>
          <button type="button" onClick={()=>ask('교환 후보 찾아줘')}><b>교환 후보</b><small>맞교환 · 연쇄 교환</small></button>
          <button type="button" onClick={()=>ask('교사 부담을 분산해서 보강안 만들어줘')}><b>보강안 비교</b><small>부족 시수와 교사 부담</small></button>
          <button type="button" onClick={()=>ask('학년 말 부족 시수 자동 조정해줘')}><b>학년 말 조정</b><small>전 학급 부족 시수 비교</small></button>
        </div>}
        <div className="ta-samples">{[...samples.slice(0,3),canConfirm?samples[3]:['나이스','나이스 대조']].map(([topic,text])=>
          <button key={text} type="button" onClick={()=>ask(topic==='나이스'&&canConfirm?'나이스 '+text:text)}><span>{topic}</span>{text}</button>)}</div>
        <div className="hr-examples">
          <button type="button" onClick={()=>ask(hint)}>{hint}</button>
          {!canConfirm&&<button type="button" onClick={()=>ask('보강 추천')}>보강 추천</button>}
        </div>
      </div>}
      <div className="ta-log" role="log" aria-label="시간표 대화">
        {turns.length>1&&<details className="ta-past" key={'history-'+turns.length+'-'+last?.question}>
          <summary>이전 대화 {turns.length-1}건</summary>
          {turns.slice(0,-1).map(({question,reply},i)=><div key={i}>
            <b>{question}</b><p>{reply.text||reply.title}</p>
          </div>)}
        </details>}
        {last&&<div className="ta-turn" key={turns.length+'-'+last.question}>
          <p className="ta-ask">{last.question}</p>
          <div ref={latest} className="ta-reply">
            {last.reply.title&&<strong>{last.reply.title}</strong>}
            {!!last.reply.text&&<p>{last.reply.text}</p>}
            {context&&plan&&<div className="ta-proposal">
              {plan.kind==='swap'&&<AgentSwap request={plan.request} context={context} register={register}
                onDesk={props.onDesk} chain={plan.chain} onMode={chain=>{
                  const {request}=plan
                  const reply={...last.reply,title:request.group+(chain?' · 연쇄 교환':' · 교환 후보'),text:'',
                    plan:{...plan,chain:chain?true as const:undefined}}
                  show(prev=>[...prev.slice(0,-1),{...last,reply}])
                }}/>}
              {plan.kind==='edits'&&<AgentEdit context={context} register={register} intents={plan.intents}
                onDesk={props.onDesk} plan={makeup?.plan} onPlan={makeup?.canApprove?makeup.onReview:undefined}/>}
              {plan.kind==='makeup'&&makeup&&(plan.annual?
                <YearAdjustment intent={plan.intent} report={report} {...makeup} onIntent={intent=>{
                  const reply={...last.reply,plan:{...plan,intent}}
                  show(prev=>[...prev.slice(0,-1),{...last,reply}])
                }}/>:
                <AgentMakeup intent={plan.intent} report={report} {...makeup}/>)}
            </div>}
            <div className="hr-controls">
              {last.reply.links?.filter(link=>!(context&&last.reply.plan&&'desk' in link)).map((link,n)=><button key={link.label} type="button" className={!plan&&!n?'hr-primary':''} onClick={()=>review(link)}>{link.label}</button>)}
              {last.reply.sonnet&&<button type="button" onClick={()=>props.onSonnet(last.question)}>Sonnet에 질문 옮기기</button>}
            </div>
          </div>
        </div>}
      </div>
      <form onSubmit={e=>{e.preventDefault();ask(query)}}>
        <div className="ta-compose">
          <textarea rows={2} aria-label="시간표 질문" placeholder={prefix?'빠진 정보만 적어 주세요':needMakeup?'예) 금요일과 1교시 제외':'시간표에 대해 물어보세요'} maxLength={500}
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
