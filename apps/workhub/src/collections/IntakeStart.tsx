import { revealHelp } from './focus-help'
import { useEffect, useRef, useState } from 'react'
import { Progress } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import { ASSISTANT_LIMITS, type AssistantServer, type AssistantInput } from '../assistant/contracts'
import type { CollectionRequest } from '../workflows/types'
import type { CollectionDetail, CollectionList, CollectionServer } from './contracts'
import type { Membership } from '../contracts'
import { draftInstruction, redactNames, asksForStatus, intakeDraft, intakeExamples, parseIntakeAnswer, type IntakeDraft } from './intake'
import { COLLECTION_TEXT_LIMITS } from './text-limits'
import { kinds, readPlan } from './quick-form'
import { summarizeCollectionSubmission } from './submission-summary'

interface HelpProps {
  server: AssistantServer
  memberId: string
  disabled: boolean
  label: string
  material: string
  instruction: string
  onResult: (answer: string) => void
}

// 요청 단위로 미확정 번호를 유지한다. 원문이 바뀌면 호출자는 새 key로 이 화면을 교체한다.
export function CollectionHelp({server,memberId,disabled,label,material,instruction,onResult}: HelpProps) {
  const [open,setOpen] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const request = useRef<string>()
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) revealHelp(panel.current) }, [open,error])
  const active = useRef(true)
  const sending = useRef(false)
  useEffect(()=>{active.current=true;return ()=>{active.current=false}},[])
  const prompt = instruction + '\n' + JSON.stringify({자료:material})
  async function ask() {
    if (disabled || sending.current || prompt.length > ASSISTANT_LIMITS.promptChars) return
    const key = request.current ?? 'collection-'+crypto.randomUUID()
    request.current = key
    sending.current = true
    setError('')
    setBusy(true)
    const input:AssistantInput = {intent:'guided_collection',mode:'personal',studentContext:null,
      threadId:null,expectedVersion:0,quality:'quick',reviewOf:null,prompt,references:[]}
    try {
      const result = await server.ask(memberId,input,key)
      if (!active.current) return
      if (result.state !== 'completed') throw Error()
      const exchange = result.thread.exchanges.find(e=>e.requestKey === key)
      if (!exchange || exchange.prompt !== prompt || exchange.intent !== input.intent) throw Error()
      request.current = undefined
      const answer = exchange.segments.map(s=>s.text).join('\n').trim()
      if (!answer) throw Error()
      onResult(answer)
      setOpen(false)
    } catch {
      if (active.current) setError(request.current
        ? '응답을 확인하지 못했습니다. 원래 요청으로 다시 확인하거나 직접 작성하세요.'
        : '제안을 읽지 못해 원래 내용을 유지했습니다. 직접 수정할 수 있습니다.')
    } finally {
      sending.current = false
      if (active.current) setBusy(false)
    }
  }
  return <div className="ci-help">
    <button type="button" disabled={disabled || busy} aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'AI 도움 닫기':label}</button>
    {open && <div className="ci-preview ca-reveal" ref={panel} tabIndex={-1}>
      <strong>학교 AI에 보낼 내용</strong>
      <p>{material}</p>
      <small>AI 대화에 기록됩니다. 개인정보가 없는지 확인하세요.</small>
      {prompt.length > ASSISTANT_LIMITS.promptChars
        ? <p role="alert">보낼 문장을 줄여 주세요.</p>
        : <button type="button" disabled={disabled||busy} onClick={()=>void ask()}>{busy?'제안 준비 중…':request.current?'원래 요청 확인':'내용 확인 후 요청'}</button>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>
}

type StartProps = {
  paged:boolean
  list:CollectionList
  member:Membership
  roster:Membership[]
  date:string
  server:CollectionServer
  ai?:AssistantServer
  disabled:boolean
  onStart:(draft:IntakeDraft)=>void
  onReuse:(request:CollectionRequest)=>void
  onOpen:(id:string)=>void
}

export function IntakeStart(props:StartProps) {
  const [section,setSection]=useState<'brief'|'library'>()
  const [value,setValue]=useState('')
  const [preview,setPreview]=useState(false)
  const [query,setQuery]=useState('')
  const status=asksForStatus(value)
  const {disabled,date,member,roster,server,ai}=props
  // 짧은 요청은 입력하는 동안 로컬에서만 해석한다. 긴 원문은 미리보기를 요청할 때 한 번 처리한다.
  const parseNow=section==='brief' && !status && (preview || value.length<=COLLECTION_TEXT_LIMITS.title)
  const draft=intakeDraft(parseNow ? value : '',date,roster)
  const showPreview=preview || Boolean(draft.title && draft.dueDate && !draft.targetHint)
  const context=JSON.stringify([member.id,date,value,draft.targets])
  return <section className="ci-start" aria-label="수합 도우미">
    <div className="ci-line">
      <button type="button" aria-expanded={section==='brief'} disabled={disabled}
        onClick={()=>{setQuery('');setSection(section==='brief'?undefined:'brief')}}><Glyph name="chat" />한 문장으로 시작</button>
      <button type="button" aria-expanded={section==='library'} disabled={disabled}
        onClick={()=>{setQuery('');setSection(section==='library'?undefined:'library')}}><Glyph name="file" />내 양식함</button>
    </div>
    {section==='brief' && <div className="ci-panel">
      <label>무엇을 받을까요?
        <textarea rows={2} aria-label="수합 요청 한 문장" placeholder="다음 주 금요일까지 체험학습 참가 인원과 불참 사유 받아줘"
          value={value} disabled={disabled} onChange={e=>{setValue(e.target.value);setPreview(false)}}
          onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.repeat&&!e.nativeEvent.isComposing&&value.trim()){e.preventDefault();setPreview(true)}}}/>
      </label>
      {!showPreview && <div className="ci-line">
        <button type="button" className="cs-primary" disabled={disabled||!value.trim()} onClick={()=>setPreview(true)}>{status?'수합 찾기':'초안 미리보기'}</button>
        {!value.trim() && ['다음 주 금요일까지 체험학습 참가 인원 받아줘','아직 안 낸 선생님 누구야?'].map(example=>
          <button type="button" disabled={disabled} key={example} onClick={()=>{setValue(example);setPreview(true)}}>{example}</button>)}
      </div>}
      {showPreview && !status && <DraftPreview key={context} requested={preview} value={value} draft={draft} ai={ai} member={member} roster={roster} disabled={disabled} onStart={props.onStart}/>}
    </div>}
    {section==='library' && <div className="ci-panel">
      <strong>자주 쓰는 질문지</strong>
      <div className="ci-line">{intakeExamples.map(title=><button key={title} type="button" disabled={disabled}
        onClick={()=>props.onStart(intakeDraft(title,date,roster))}>{title}</button>)}</div>
      <small>이 학교에서 내가 공개한 수합만 가져옵니다. 제출 기록과 기한은 복사하지 않습니다.</small>
    </div>}
    {(section==='library'||(section==='brief'&&status&&preview)) &&
      <Library key={JSON.stringify([member.id,props.list.items.map(i=>[i.id,i.version]),section])} {...props}
        server={server} query={query} onQuery={setQuery} status={section==='brief'}/>}
  </section>
}

function DraftPreview({draft,value,member,roster,disabled,onStart,ai,requested}: Pick<StartProps,'member'|'roster'|'disabled'|'onStart'|'ai'> & {draft:IntakeDraft;value:string;requested:boolean}) {
  const [suggested,setSuggested]=useState<IntakeDraft>()
  const preview = useRef<HTMLDivElement>(null)
  // 직접 요청한 경우에만 초점을 옮겨 입력 중인 문장과 한글 조합을 유지한다.
  useEffect(() => { if (requested || suggested) revealHelp(preview.current) }, [requested,suggested])
  const show=suggested??draft
  const material = redactNames(value,roster)
  return <div className="ci-preview ca-reveal" tabIndex={-1} ref={preview}>
    <strong>{suggested?'AI 제안':'초안'} · {show.title||'제목을 입력해 주세요'}</strong>
    <p>{show.dueDate?show.dueDate+'까지':'기한 선택 필요'} · {show.targets.length
      ?show.targets.map(id=>roster.find(m=>m.id===id)?.name).join(', ')
      : (show.targetHint?show.targetHint+' · ':'')+'대상 직접 선택'}</p>
    {show.instructions && <p>{show.instructions}</p>}
    {show.fields.length ? <ul>{show.fields.map(f=><li key={f.id}>{f.label} · {f.choices?.join(' / ')||kinds[f.kind]}{f.required?'':' · 선택'}</li>)}</ul>
      : <p>다음 화면에서 HWPX·XLSX 양식을 선택하면 빈칸을 찾습니다. 작성한 파일 그대로 받을 수도 있습니다.</p>}
    <div className="ci-line">
      <button type="button" className="cs-primary" disabled={disabled} onClick={()=>onStart(show)}>이 내용으로 초안 열기</button>
      {suggested && <button type="button" onClick={()=>{
        setSuggested(undefined)
        if (!requested) revealHelp(preview.current)
      }}>처음 제안으로</button>}
    </div>
    <small>초안에서 직접 수정할 수 있습니다. 아직 교사에게 공개되지 않습니다.</small>
    {ai && !suggested && <CollectionHelp server={ai} memberId={member.id} label="AI로 초안 다듬기" key={material} disabled={disabled}
      material={material} onResult={text=>setSuggested(parseIntakeAnswer(text,draft))}
      instruction={draftInstruction}/>}
  </div>
}

function Library({paged,list,member,server,disabled,query,onQuery,status,onReuse,onOpen}: StartProps & {
  query:string;onQuery:(text:string)=>void;status:boolean
}) {
  const [extra,setExtra]=useState<CollectionRequest[]>([])
  const [fromStart,setFromStart]=useState(paged)
  const [cursor,setCursor]=useState(list.nextCursor)
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const items=[...list.items,...extra].filter(r=>r.status==='published'&&r.schoolId===member.schoolId&&r.managerMemberId===member.id&&r.title.includes(query.trim()))
  if (status) items.sort((a,b) => a.dueDate.localeCompare(b.dueDate))
  async function more(){
    if((!fromStart&&!cursor)||busy||disabled)return
    setBusy(true)
    try{
      const result=await server.list(member.id,fromStart ? undefined : cursor ?? undefined)
      setFromStart(false)
      setExtra(old=>[...old,...result.items.filter(r=>![...list.items,...old].some(i=>i.id===r.id))])
      setCursor(result.nextCursor)
      setFailed(false)
    }catch{setFailed(true)}finally{setBusy(false)}
  }
  return <div className="ci-panel">
    <label>{status?'어느 수합의 현황을 볼까요?':'지난 수합 찾기'}
      <input type="search" placeholder="수합 제목 검색" value={query} onChange={e=>onQuery(e.target.value)}/></label>
    {status && !!items.length && <small>내가 공개한 수합을 제출 기한 순으로 표시합니다.</small>}
    {!items.length&&<p>{query ? '제목을 바꿔 검색하세요.' : '현재 목록에 내가 공개한 수합이 없습니다.'}</p>}
    <div className="ci-archive">{items.map(r=><button type="button" key={r.id} disabled={disabled||busy}
      onClick={()=>status?onOpen(r.id):onReuse(r)}>
      <span>{r.title}<small>{r.dueDate} · {readPlan(r)?.fields.length? '질문 '+readPlan(r)?.fields.length+'개':'파일 제출'}</small></span>
      <b>{status?'현황 보기':'다시 쓰기'}</b>
    </button>)}</div>
    {failed&&<p role="alert">목록을 가져오지 못했습니다. 다시 시도하세요.</p>}
    {(fromStart||cursor)&&<button type="button" disabled={disabled||busy} onClick={()=>void more()}>{busy?'확인 중…':fromStart?'처음부터 더 보기':'다음 수합 더 보기'}</button>}
  </div>
}

// 미제출·검토 대기·보완은 서로 다른 작업이다. 학교 AI에는 이름과 답변을 제외한 건수만 전달한다.
export function CollectionFollowup({detail,member,date,ai,disabled,closed,showProgress}:{
  detail: CollectionDetail; member:Membership; date:string; ai?:AssistantServer; disabled:boolean; closed:boolean; showProgress?:boolean
}) {
  const groups: Record<string,string[]> = {'검토 대기':[], '보완 기한 지남':[], '보완 대기':[], '미제출':[]}
  const {request,units}=detail
  if (request.managerMemberId!==member.id || request.status!=='published' ||
      !Array.isArray(units) || !Array.isArray(request.units) || !units.length || units.length!==request.units.length) return null
  // 현재 제출본이 있는 부수를 센다. 검토 대기와 보완 요청도 제출본은 남아 있다.
  let received = 0
  for (const unit of units) {
    const s=summarizeCollectionSubmission(detail,unit,date)
    if (s.reviewState==='unavailable') return null
    if (s.current) received++
    if (s.reviewState==='pending') groups['검토 대기'].push(unit.label)
    else if (s.pendingSupplements.length || s.reviewState==='changes_requested')
      groups[s.supplementOverdue?'보완 기한 지남':'보완 대기'].push(unit.label)
    else if (!s.current) groups['미제출'].push(unit.label)
  }
  const progress = showProgress && <div className="cs-progress-overview">
    <div>제출 <strong>{received.toLocaleString()}부</strong> / 전체 {units.length.toLocaleString()}부</div>
    <Progress label="현재 제출본이 있는 제출 단위" value={received} total={units.length} />
  </div>
  const work=Object.entries(groups).filter(([,labels])=>labels.length)
  if(!work.length) return <>{progress}<p className="ci-progress">모두 제출했습니다. 남은 검토나 보완 요청이 없습니다.</p></>
  const counts=work.map(([task,labels])=>task+' '+labels.length+'부').join(' · ')
  const action=groups['검토 대기'].length?'제출물을 검토해 주세요. 최신판이 아직 검토 중입니다.'
    :groups['보완 기한 지남'].length?'보완 기한이 지난 제출 단위를 먼저 확인하세요.'
    :groups['미제출'].length?(closed?'접수가 마감됐습니다. 추가 접수가 필요하면 마감 관리를 확인하세요.':'아직 제출하지 않은 단위의 책임 교사를 확인하세요.')
    :'기존 보완 요청과 기한을 확인하세요.'
  return <>{progress}<details className="ci-next">
    <summary>다음 할 일 · {counts}</summary>
    <p>{action}</p>
    {work.map(([task,labels])=><p key={task}><strong>{task}</strong>　{labels.join(' · ')}</p>)}
    {ai && <Advice key={JSON.stringify([request.id,member.id,date,counts,closed,request.version])}
      server={ai} memberId={member.id} disabled={disabled} counts={counts} closed={closed}/>}
  </details></>
}

function Advice({counts,closed,...props}: Pick<HelpProps,'memberId'|'server'|'disabled'> & {counts:string;closed:boolean}) {
  const [advice,setAdvice]=useState('')
  if(advice)return <div className="ci-preview"><strong>AI 제안 · 담당자만 확인</strong><p>{advice}</p><small>안내는 자동으로 발송되지 않습니다.</small></div>
  return <CollectionHelp {...props} label="AI로 다음 할 일 정리" material={counts+(closed?' · 접수 마감':'')}
    instruction="문서 수합 건수만 보고 담당자가 먼저 할 일과 확인할 일을 짧게 제안하세요. 이름·일정·권한을 추측하거나 처리했다고 말하지 마세요. 보완과 미제출은 구분하고, 검토 대기는 검토 먼저, 마감 후에는 제출 독촉을 권하지 마세요."
    onResult={setAdvice}/>
}
