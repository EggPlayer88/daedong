import {useEffect,useRef,useState} from 'react'
import type {CalendarEvent,EventDraft,Membership} from '../contracts'
import {usePendingRequest} from '../app/pending-requests'
import {academicYear,incoming,NeisError,range,type Schedule,type Snapshot} from './contracts'
import {checkedScheduleRows} from './schedule-review'
import {message,Updated} from './shared'
import type {NeisServer} from './server'
import {differences,eventKey,planSheets,preparePlan,resolveDifference,schoolEvents,suggestions,taskSheet,workbook,
  type AnnualContext,type Plan,type Preview} from './annual-plan'
import {readTimetableXlsx,writeTimetableXlsx,type WorkbookSheet} from '../timetable/xlsx'
import limits from '../timetable/workbook-limits.json'
import {dateWithDay} from '../calendar/followup-review'
import './annual-plan.css'

type Props={mode:'differences'|'excel';server:NeisServer;member:Membership;date:string;onLock:(v:boolean)=>void;onUpdated?:()=>void}
type Request={year:number;plan:Plan}
const decisions={site:'사이트 유지',neis:'나이스 선택',excel:'엑셀 선택',reference:'연결만'}
function Details({draft}:{draft:EventDraft}){
  return <><strong>{draft.title}</strong><p>{draft.startDate}{draft.endDate!==draft.startDate?' ~ '+draft.endDate:''} · {draft.allDay?'종일':draft.startTime+' ~ '+draft.endTime} {draft.location}</p>
    {draft.description&&<p className="neis-pre">{draft.description}</p>}</>
}
function Difference({c,source,event,select}:{c:AnnualContext;source?:Schedule;event?:CalendarEvent;select:(plan:Plan)=>void}){
  const [match,setMatch]=useState('')
  const target=event??schoolEvents(c).find(e=>e.id===match)
  const binding=target && c.bindings.find(b=>b.eventId===target.id)
  const unavailable=!!source?.eventId && (!source.current||!target)
  const candidates=!source?.eventId && source?.present ? schoolEvents(c).filter(e=>!c.rows.some(r=>r.eventId===e.id&&(r.present||!r.current))):[]
  const choose=(kind:'site'|'neis')=>select({events:[resolveDifference(c,kind,source,target)],tasks:[]})
  const [error,setError]=useState('')
  function check(kind:'site'|'neis'){try{choose(kind)}catch(e){setError(message(e))}}
  return <article className="neis-schedule">
    <header><strong>{source?.present?event?'내용 차이':'나이스에만 있음':source?'이번 수신에서 빠짐':'사이트에만 있음'}</strong>
     {binding&&<span className="neis-badge">관리자 선택 · {decisions[binding.choice]}{binding.version!==target?.version?' · 이후 수정됨':''}</span>}</header>
    <div className="neis-comparison"><div><h4>{source&&!source.present?'이전 수신':'나이스'}</h4>{source?<Details draft={incoming(source.data)}/>:<p>연결된 원본 없음</p>}</div>
      <div><h4>사이트</h4>{target?<Details draft={target}/>:<p>{unavailable?'기존 일정 확인 필요':'연결된 일정 없음'}</p>}</div></div>
    {!!candidates.length&&<label>같은 행사라면 직접 연결 <select value={match} onChange={e=>{setMatch(e.target.value);setError('')}}>
      <option value="">별도 행사로 등록</option>{candidates.map(e=><option value={e.id} key={e.id}>{e.startDate} · {e.title} · {e.id.slice(-6)}</option>)}
    </select></label>}
    {!source?.present&&<p className="neis-meta">누락으로 취소하지 않습니다. 날짜가 바뀌었다면 새 나이스 행에서 이 행사를 연결하세요.</p>}
    {unavailable?<p>취소 상태나 공개 범위, 원본을 확인해 주세요.</p>:<div className="neis-tools">
     {target&&<button onClick={()=>check('site')}>사이트 일정 유지</button>}
     {source?.present&&<button onClick={()=>check('neis')}>{target?'나이스 값으로 변경':'새 학교 일정으로 등록'}</button>}
    </div>}
    {error&&<p role="alert">{error}</p>}
  </article>
}
function download(c:AnnualContext,sheets:WorkbookSheet[],suffix:string) {
  const bytes=writeTimetableXlsx(sheets)
  const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
  const link=document.createElement('a')
  link.href=url;link.download=c.year+'학년도_'+suffix+'.xlsx'
  link.click();setTimeout(()=>URL.revokeObjectURL(url),5000)
}

export function AnnualPlan({mode,server,member,date,onUpdated,onLock}:Props){
  const pending=usePendingRequest(member,'annualPlan')
  const original=pending.request?.command as Request|undefined
  const [year,setYear]=useState(original?.year??academicYear(date))
  const [c,setContext]=useState<AnnualContext>()
  const [data,setData]=useState<Snapshot>()
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('')
  const [preview,setPreview]=useState<Preview>(),[confirmed,setConfirmed]=useState(false)
  const [includeNew,setIncludeNew]=useState(false),[person,setPerson]=useState(''),[event,setEvent]=useState('')
  const [filter,setFilter]=useState(''),[page,setPage]=useState(0)
  const [revision,reload]=useState(0),generation=useRef(0),running=useRef(false)
  const locked=busy||!!pending.request||!!preview
  useEffect(()=>{onLock(locked);return()=>onLock(false)},[locked,onLock])
  useEffect(()=>{
    const token=++generation.current
    setContext(undefined);setData(undefined);setBusy(true);setError('');setPreview(undefined);setConfirmed(false);setEvent('');setPerson('');setPage(0)
    const r=range('schedule',date,year)
    void Promise.all([server.read(member,r),server.events(member),server.annual(member,year)]).then(([snapshot,events,register])=>{
      if(token!==generation.current)return
      if(!snapshot.canManage||snapshot.schoolId!==register.schoolId||snapshot.memberId!==register.memberId) throw new NeisError('FORBIDDEN')
      setData(snapshot)
      setContext({...register,member,events,rows:checkedScheduleRows(snapshot.rows as Schedule[],events)})
    }).catch(e=>{if(token===generation.current)setError(e instanceof NeisError&&e.code==='NOT_READY'?'연간 업무 저장 기능이 아직 설치되지 않았습니다. 관리자용 AP1 증분을 확인해 주세요.':message(e))})
      .finally(()=>{if(token===generation.current)setBusy(false)})
    return()=>{generation.current++}
  },[member,year,date,revision,server])
  function show(next?:Preview){setPreview(next);setError('');setNotice('');setConfirmed(false)}
  async function perform(run:()=>Promise<void>|void){
    if(locked||running.current)return
    const token=generation.current
    setBusy(true);setError('');setNotice('')
    try{await run()}catch(e){if(token===generation.current)setError(message(e).replaceAll('시간표','연간 계획'))}
    finally{if(token===generation.current)setBusy(false)}
  }
  async function upload(file:File){
    if(!c)return
    const token=generation.current
    if(!/\.xlsx$/i.test(file.name)||file.size>limits.fileBytes)throw Error('8MB 이하의 XLSX 양식을 선택하세요.')
    const {sheets,notice}=planSheets(readTimetableXlsx(new Uint8Array(await file.arrayBuffer()),true))
    if(generation.current===token)show({...preparePlan(c,sheets,includeNew),notice})
  }
  async function save(){
    if(running.current||busy)return
    if(!original&&(!confirmed||!preview||preview.errors.length||!c))return
    const command=original??{year,plan:{events:preview!.events,tasks:preview!.tasks}},key=pending.request?.key??crypto.randomUUID()
    const token=generation.current
    running.current=true;setBusy(true);setError('');setConfirmed(false);pending.put({key,command})
    try{
      const result=await server.saveAnnual(member,command.year,command.plan,key)
      if(token!==generation.current)return
      pending.remove(key);setPreview(undefined);setNotice('일정 선택·반영 '+result.events+'건 · 개인 할 일 배정 '+result.tasks+'건 완료')
      reload(n=>n+1);onUpdated?.()
    }catch(e){
      if(token!==generation.current)return
      setError(message(e))
      if(e instanceof NeisError&&['CONFLICT','INVALID_INPUT','FORBIDDEN','INACTIVE_MEMBERSHIP','IDEMPOTENCY_CONFLICT','NOT_READY'].includes(e.code)){
        pending.remove(key);setPreview(undefined)
      }
    }finally{running.current=false;if(token===generation.current)setBusy(false)}
  }
  const diff=c?differences(c).filter(({event,source})=>[event?.title,source?.data.title,event?.startDate,source?.data.date].some(s=>s?.includes(filter.trim()))):[]
  const events=c?schoolEvents(c):[]
  const selected=c&&events.find(e=>eventKey(c,e)===event)
  const selectedSource=c?.rows.find(r=>!r.eventId&&r.present&&'N:'+r.id===event)
  const changes=preview?.events.filter(e=>e.choice!=='reference')??[]
  return <section className="annual-plan" aria-busy={busy}>
    <div className="neis-tools">
     <label>학년도 <select disabled={locked} value={year} onChange={e=>{setYear(+e.target.value);setNotice('')}}>{Array.from({length:81},(_,i)=><option key={i}>{2020+i}</option>)}</select></label>
     <button disabled={locked} onClick={()=>reload(n=>n+1)}>원본 다시 확인</button>
    </div>
    {data&&<Updated data={data}/>}
    {busy&&<p role="status">학교 자료를 확인하고 있습니다.</p>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
    {original?<div className="neis-recovery"><p>저장 결과 확인이 필요합니다. 같은 요청 번호로 다시 확인해도 중복 배정되지 않습니다.</p>
      <button disabled={busy} onClick={save}>같은 요청의 결과 확인</button></div>:c&&<>
    {!preview && mode==='differences'&&<>
      <h3>나이스와 다른 일정 · {diff.length}건</h3>
      <p>학교 전체 일정의 제목·설명·시작일·종료일을 비교합니다. 관리자가 선택한 일정은 다음 수신에도 유지되고, 두 원본이 같아지면 이 목록에서 사라집니다.</p>
      <div className="neis-tools"><label>행사명 또는 날짜 <input type="search" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}/></label></div>
      {!data?.fetchedAt&&<p className="neis-warning">수신된 학사일정이 없어 일치 여부를 판단할 수 없습니다.</p>}
      <div className="neis-schedules">{diff.slice(page*15,page*15+15).map(row=><Difference key={row.source?.id??row.event?.id} {...row} c={c} select={plan=>show({...plan,skipped:0,errors:[]})}/>)}</div>
      {diff.length>15&&<div className="neis-tools"><button disabled={!page} onClick={()=>setPage(page-1)}>이전</button>{page+1} / {Math.ceil(diff.length/15)}<button disabled={(page+1)*15>=diff.length} onClick={()=>setPage(page+1)}>다음</button></div>}
    </>}
    {!preview&&mode==='excel'&&<fieldset disabled={busy} className="annual-options">
      <article className="neis-schedule">
        <h3>1. 학사일정과 연간 업무계획 준비</h3>
        <p>학교 전체 일정 {events.length}건 · 배정 가능한 교직원 {c.people.length}명 · 이 화면에서 배정한 업무 {c.tasks.length}건</p>
        <p>기존 일정을 바꾸려면 현재 파일에서 일정ID와 판을 유지하세요. 새 행은 고유 ID를 적고 판은 비워 두세요. 나이스원본 시트에서 일정ID를 복사해 업무를 연결할 수 있습니다.</p>
        <div className="neis-tools">
          <button onClick={()=>perform(()=>download(c,workbook(c),'학사일정'))}>학사일정 엑셀 다운로드</button>
          <button onClick={()=>perform(()=>download(c,workbook(c,'template'),'연간업무계획_양식'))}>빈 양식 다운로드</button>
          <button onClick={()=>perform(async()=>{
            const token=generation.current
            const previous=await server.annual(member,year-1)
            if(token!==generation.current)return
            if(!previous.tasks.length){setNotice('전년도 연간 계획에서 배정한 업무가 없습니다.');return}
            download(c,workbook(c,'previous',previous),'전년도업무_검토용')
          })}>전년도 업무 불러오기</button>
        </div>
        <p className="neis-meta">전년도 업무는 최초 배정 내용을 올해 양식으로 내려받습니다. 올해 행사 ID와 담당자를 확인한 뒤 올리세요. 내려받은 명단은 학교 안에서만 보관하세요.</p>
      </article>
      <article className="neis-schedule">
        <h3>2. 반영할 일정과 할 일 검토</h3>
        <p>학사일정과 연간업무계획 중 필요한 시트만 채우세요. 이름이 같으면 담당자목록의 소속 ID를 입력하세요. 부서 단위 배정은 부서명과 담당자 칸의 ‘부서전체’를 함께 입력하세요.</p>
        <label className="annual-check"><input type="checkbox" checked={includeNew} onChange={e=>setIncludeNew(e.target.checked)}/>연결하지 않은 신규 나이스 일정도 함께 검토</label>
        <p className="neis-meta">보류한 원본과 기존 동명 행사는 일괄 추가에서 제외합니다. 새 나이스 ID를 직접 지정한 업무는 해당 행사도 함께 검토합니다.</p>
        <div className="neis-tools"><label>계획 파일 <input type="file" accept=".xlsx" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void perform(()=>upload(file))}}/></label>
          <button onClick={()=>perform(()=>show(preparePlan(c,[],true)))}>신규 나이스 일정만 미리보기</button></div>
        <p className="neis-meta">연번·담당자·업무명·기한 열이 있는 단일 표도 읽을 수 있습니다. 8MB 이하 XLSX · 수식과 병합 셀 없이 값으로 저장하세요. 누락된 행은 삭제하지 않습니다.</p>
      </article>
      <article className="neis-schedule"><h3>행사 준비 업무 추천</h3>
        <p>행사 30일 전 운영 계획, 14일 전 안내·준비물 확인, 7일 전 최종 점검을 제안합니다. 주말도 포함하며 배정 전에 날짜를 확인할 수 있습니다.</p>
        <div className="neis-tools"><label>행사 <select value={event} onChange={e=>setEvent(e.target.value)}><option value="">선택</option>
          {events.map(e=><option key={e.id} value={eventKey(c,e)}>{e.startDate} · {e.title} · {e.id.slice(-6)}</option>)}
          {c.rows.filter(r=>r.present&&!r.eventId&&!r.dismissed).map(r=><option key={r.id} value={'N:'+r.id}>나이스 · {r.data.date} · {r.data.title} · {r.id.slice(-6)}</option>)}
        </select></label>
        <label>담당자 <select value={person} onChange={e=>setPerson(e.target.value)}><option value="">선택</option>{c.people.map(m=><option key={m.id} value={m.id}>{m.name} · {m.id.slice(-6)}</option>)}</select></label>
        <button disabled={!event||!person} onClick={()=>perform(()=>show(preparePlan(c,[taskSheet(suggestions(event,selected?.title??selectedSource?.data.title??'',person))])))}>준비 업무 미리보기</button></div>
      </article>
    </fieldset>}
    {preview&&<article className="neis-schedule"><header><h3>반영 전 확인</h3><button onClick={()=>show()} disabled={busy}>검토 닫기</button></header>
      <p>일정 선택·반영 {changes.length}건 · 담당자별 할 일 {preview.tasks.length}건 · 유지·제외 {preview.skipped}건</p>
      {preview.notice&&<p className="neis-warning">{preview.notice}</p>}
      {preview.errors.length>0&&<div role="alert"><strong>오류 {preview.errors.length}건 · 전체 반영을 멈췄습니다.</strong><ul>{preview.errors.slice(0,30).map((e,i)=><li key={i}>{e}</li>)}</ul></div>}
      {changes.map(change=>{
        const current=c.events.find(e=>e.id===change.eventId),source=c.rows.find(s=>s.id===change.sourceId)
        return <div key={change.key} className="annual-change">
          <strong>{decisions[change.choice]} · {change.key}</strong>
          <div className="neis-comparison"><div><h4>현재 사이트</h4>{current?<Details draft={current}/>:<p>신규 등록</p>}</div>
          <div><h4>반영 결과</h4><Details draft={change.draft}/></div></div>
          {source&&change.choice!=='neis'&&<details open><summary>{source.present?'나이스 원본':'이전 나이스 원본'}</summary><Details draft={incoming(source.data)}/></details>}
          {change.replaces&&<p className="neis-warning">이전 수신 원본과 연결을 끊고 새 나이스 원본으로 옮깁니다.</p>}
          {!current&&events.some(e=>e.title===change.draft.title)&&<p className="neis-warning">동명 일정이 있습니다. 별개 행사일 때만 추가하세요.</p>}
        </div>
      })}
      {!!preview.tasks.length&&<div className="neis-table-scroll"><table className="neis-table">
        <caption>개인 할 일로 배정될 업무</caption><thead><tr><th>담당자</th><th>부서</th><th>할 일</th><th>기한</th><th>연결할 행사</th></tr></thead>
        <tbody>{preview.tasks.map(t=><tr key={JSON.stringify([t.key,t.memberId])}><td>{c.people.find(m=>m.id===t.memberId)?.name} · {t.memberId.slice(-6)}</td>
          <td>{c.departments.find(d=>d.id===t.department)?.name??'개인'}</td><td>{t.title}<p className="neis-meta">{t.key}</p><p className="neis-pre">{t.notes}</p></td><td>{dateWithDay(t.dueDate)}</td>
          <td>{preview.events.find(e=>e.key===t.eventKey)?.draft.title??'연결 없음'}<p>{t.eventKey}</p></td></tr>)}</tbody>
      </table></div>}
      {!preview.errors.length&&!!(changes.length||preview.tasks.length)&&<div className="neis-confirm">
        <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>학교 전체 공개, 기존 일정의 변경 내용과 담당자별 기한을 확인했습니다.</label>
        <button className="primary" disabled={!confirmed||busy} onClick={save}>확인한 일정과 업무 반영</button>
      </div>}
    </article>}
    </>}
  </section>
}
