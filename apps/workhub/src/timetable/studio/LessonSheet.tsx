import { useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectionContext } from './year-connection'
import type { Span } from './operation-ledger'
import { lostAccess } from './comparison'
import { localTime } from './internal'
import { download } from './register'
import { assignSheet, prepareSheet, sameRows, serializeSheet, statusOf, type Assignment, type Inputs } from './lesson-sheet'
import { readInputs, saveSheet, sheetBody } from './lesson-sheet-source'
import styles from './lesson-sheet.css?inline'
import { DatedApproval } from './DatedApproval'

type Props=Omit<ConnectionContext,'active'> & {
  span:Span; selected:string; current:boolean; sharedStaff:boolean
  onBack:()=>void; onRefresh:()=>void; onLock:(value:boolean)=>void; onAccessLost:()=>void
}
type View={inputs:Inputs; prepared:ReturnType<typeof prepareSheet>}
const keyOf=(item:Assignment)=>item.reason?'확인 필요':item.temporary.length?'임시 배정':'소속 연결'
const label=(date:string)=>Number(date.slice(5,7))+'/'+Number(date.slice(8))+' '+'일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()]

export function LessonSheet(props:Props){
  const {member,server,connection,register,staff,span,current,onLock}=props
  const [attempt,retry]=useState(0), [busy,wait]=useState(true), [saving,store]=useState(false)
  const [data,load]=useState<View>(), [error,warn]=useState(''), [done,notify]=useState(false)
  const [fresh,rebuild]=useState<'keep'|'replace'>(), [edits,edit]=useState(new Map<string,string[]>())
  const [confirm,ask]=useState<'save'|'discard'|'reset'>(), [editing,open]=useState('')
  const [day,pick]=useState(''), [group,choose]=useState(''), [filter,show]=useState('전체')
  const generation=useRef(0), writing=useRef(false), previous=useRef<View|undefined>(undefined)
  const [batch,browse]=useState(false)
  const locked=batch||!!edits.size||saving||!!confirm||!!editing||!!fresh
  const month=span.from.slice(0,7), title=Number(month.slice(5))+'월'
  useEffect(()=>{onLock(locked);return ()=>onLock(false)},[locked,onLock])
  useEffect(()=>{
    const id=++generation.current, active=()=>generation.current===id
    const prior=previous.current
    wait(!!current);store(false);writing.current=false;load(undefined);warn('');notify(false)
    ask(undefined);open('')
    if(current)void readInputs({...props,active},span).then(inputs=>{
      if(!active())return
      const prepared=prepareSheet(span,register,inputs,staff)
      const list=prepared.candidates
      if(!prior){
        pick((list.find(c=>c.date===props.selected)??list.find(c=>c.date>=props.today)??list[0])?.date??'')
      }else{
        // 창 복귀로 같은 자료를 재조회해도 편집 중인 배정은 유지한다.
        const old=new Map(prior.prepared.candidates.map(c=>[c.key,c]))
        const changed=prior.inputs.saved.version!==inputs.saved.version||
          prior.inputs.roster.revision!==inputs.roster.revision||
          [...edits.keys()].some(k=>!list.some(c=>c.key===k&&c.subject===old.get(k)?.subject))
        if((fresh||edits.size)&&changed){
          warn('저장안이나 담당 기준이 바뀌었습니다. 편집을 취소하고 최신 수업안을 확인해 주세요.')
          return
        }
        pick(d=>!d||list.some(r=>r.date===d)?d:'')
        choose(g=>!g||list.some(r=>r.group===g)?g:'')
      }
      previous.current={inputs,prepared}
      load(previous.current)
    }).catch(e=>{
      if(!active())return
      if(lostAccess(e))props.onAccessLost()
      else warn('수업안을 불러오지 못했습니다. 최신 시간표와 명부를 다시 확인해 주세요.')
    }).finally(()=>{if(active())wait(false)})
    return ()=>{generation.current++}
  },[attempt,member.id,member.schoolId,server,connection,register,span,staff,current])
  const rows=useMemo(()=>data?assignSheet(data.prepared,data.inputs.roster,fresh!=='replace',edits,fresh==='keep'):[],[data,fresh,edits])
  const dates=[...new Set(rows.map(r=>r.date))]
  const groups=[...new Set(rows.map(r=>r.group))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
  const visible=rows.filter(r=>r.key===editing||(!day||r.date===day)&&(!group||r.group===group)&&(filter==='전체'||filter===keyOf(r)))
  const [page,pageTo]=useState(0), size=63
  const last=Math.max(0,Math.ceil(visible.length/size)-1)
  const index=editing?Math.max(0,Math.floor(visible.findIndex(r=>r.key===editing)/size)):Math.min(page,last)
  const pending=rows.filter(r=>r.reason).length
  const saved=data?.inputs.saved
  const changed=!!data&&(!saved?.version||data.prepared.stale||!sameRows(serializeSheet(rows),saved.rows))
  const tooBig=!!data&&new TextEncoder().encode(JSON.stringify(sheetBody(data.inputs,data.prepared.basis,serializeSheet(rows)))).length>119500
  const stale=!!data?.prepared.stale&&!fresh
  const conflicts=rows.filter(r=>r.conflict)
  const canSave=current&&changed&&!saving&&!error&&!stale&&!!rows.length&&!tooBig&&!editing&&!conflicts.length
  function back(){if(edits.size||fresh)ask('discard');else props.onBack()}
  function clear(){notify(false);open('');pageTo(0)}
  function change(key:string,ids:string[]){
    notify(false);edit(prev=>new Map(prev).set(key,ids))
  }
  async function save(){
    if(!canSave||!data||writing.current||confirm!=='save')return
    writing.current=true;store(true);notify(false)
    const id=generation.current, active=()=>id===generation.current
    try{
      const inputs=await saveSheet({...props,active},span,data.inputs,serializeSheet(rows))
      if(!active())return
      previous.current={inputs,prepared:prepareSheet(span,register,inputs,staff)}
      load(previous.current)
      edit(new Map());rebuild(undefined);notify(true)
    }catch(e){
      if(!active())return
      if(lostAccess(e))props.onAccessLost()
      else warn((e as {code?:string})?.code==='CONFLICT'?'시간표나 담당 자료가 바뀌었습니다. 최신 자료에서 다시 만들어 주세요.':
        '저장 여부를 확인하지 못했습니다. 다시 보내기 전에 저장안을 조회해 주세요.')
    }finally{
      if(active()){writing.current=false;store(false);ask(undefined)}
    }
  }
  const editor=rows.find(c=>c.key===editing)
  if(batch&&saved&&current&&!error)return <>
    <style>{styles}</style>
    <DatedApproval key={JSON.stringify([member.schoolId,member.id,month,saved.version,props.today])}
      member={member} server={server} register={register} today={props.today} month={month} rows={rows}
      version={saved.version} stale={changed} onAccessLost={props.onAccessLost}
      onClose={refresh=>{browse(false);if(refresh)retry(n=>n+1)}}/>
  </>
  return <section className="hr-card hl-sheet" aria-label="날짜별 운영 수업안">
    <style>{styles}</style>
    <div className="hr-line">
      <div><h3>{title} 운영 수업안 <small>관리자 전용</small></h3>
        <small>{staff?(props.sharedStaff?'공동 담당':'이번 엑셀 담당'):'기본표 담당 대조'}{saved?.savedAt&&' · 저장 '+localTime(saved.savedAt)}</small>
      </div>
      <div className="hr-controls">
        {!!saved?.version&&<button type="button" className="hr-primary" disabled={locked||!current||!!error}
          onClick={()=>browse(true)}>{changed?'최근 승인 결과':'일괄 승인·반영'}</button>}
        <button type="button" disabled={saving||!!confirm} onClick={back}>‹ 연간 시간표</button>
      </div>
    </div>
    {busy&&<p role="status">명부와 기존 수업 대조 중…</p>}
    {!current&&<p role="alert">최신 자료를 확인한 후 다시 열어 주세요.</p>}
    {error&&<div role="alert" className="hr-line"><span>{error}</span>
      <button type="button" onClick={()=>{previous.current=undefined;edit(new Map());rebuild(undefined);clear();show('전체');choose('');retry(n=>n+1)}}>{edits.size?'편집 취소 후 저장안 조회':'저장안 다시 조회'}</button>
      <button type="button" onClick={props.onRefresh}>최신 자료 불러오기</button></div>}
    {data&&current&&<>
      <div className="hl-stats" role="group" aria-label="이달 수업 분류">
        {['전체','소속 연결','임시 배정','확인 필요'].map(f=><button key={f} type="button" aria-pressed={filter===f}
          disabled={saving||!!confirm||!!editor} onClick={()=>{show(f);pick('');choose('');clear()}}>{f}
          <b>{(f==='전체'?rows:rows.filter(r=>keyOf(r)===f)).length}</b></button>)}
      </div>
      {!!data.prepared.protectedRows.length&&<details>
        <summary>기존 운영·승인 보호 {data.prepared.protectedRows.length}교시</summary>
        {[...new Set(data.prepared.protectedRows.map(r=>r.date))].sort().map(d=>{
          const items=data.prepared.protectedRows.filter(r=>r.date===d)
          return <div key={d}>{label(d)} · {items.length}교시 · {[...new Set(items.map(r=>r.reason))].join(', ')}</div>
        })}
      </details>}
      {!!data.prepared.exams&&<small>고사 {data.prepared.exams}교시 · 시수만 인정</small>}
      {stale&&<p role="alert">저장 후 원본이나 배정 기준이 바뀌어 최신 자료를 표시합니다. 저장하려면 다시 만들기를 눌러 주세요.</p>}
      {done&&<p role="status" className="hr-met">관리실에 비공개로 저장했습니다.</p>}
      <div className="hr-line">
        <div className="hr-controls">
          <select disabled={saving||!!confirm||!!editor} aria-label="수업안 날짜" value={day} onChange={e=>{pick(e.target.value);clear()}}>
            <option value="">이달 전체</option>{dates.map(d=><option key={d} value={d}>{label(d)}</option>)}
          </select>
          <select disabled={saving||!!confirm||!!editor} aria-label="수업안 학급" value={group} onChange={e=>{choose(e.target.value);clear()}}>
            <option value="">전체 학급</option>{groups.map(g=><option key={g}>{g}</option>)}
          </select>
          <small>{visible.length}교시</small>
        </div>
        <div className="hr-controls">
          {(!!saved?.version&&!fresh||!!edits.size)&&<button type="button" disabled={!!confirm||saving||!!editor||!!error}
            onClick={()=>ask('reset')}>다시 만들기</button>}
          <button type="button" disabled={!!confirm||saving||!!editor||!visible.length} onClick={()=>download(month+'_비공개수업안',[
            ['날짜','학급','교시','과목','담당','임시 배정','출처','상태'],
            ...visible.map(r=>[r.date,r.group,r.period,r.subject,r.names.join(' · '),r.temporary.join(' · '),r.source,statusOf(r)])])}>조회분 CSV</button>
          <button type="button" className="hr-primary" disabled={!!confirm||!canSave} onClick={()=>ask('save')}>{title} 비공개 저장</button>
        </div>
      </div>
      {tooBig&&<p role="alert">월별 저장 용량을 넘었습니다. 조회분을 CSV로 내려받아 주세요.</p>}
      {!!conflicts.length&&<div className="hr-line" role="alert">
        <strong className="hr-attention">동시 수업 {conflicts.length}교시 · 담당 중복을 해소한 후 저장하세요.</strong>
        <button type="button" disabled={!!editor} onClick={()=>{pick('');choose('');show('확인 필요');clear()}}>확인 필요 모아 보기</button>
      </div>}
      {confirm&&<div className="hl-prompt" role="group" aria-label="수업안 확인">
        {confirm==='save'?<>
          <strong>{title} 전체 {rows.length}교시 · {dates.length}일</strong>
          <span>실제 시간표와 교사 공개본은 그대로 유지됩니다.</span>
          {!!pending&&<span className="hr-attention">확인 필요 {pending}교시는 담당을 비워 둡니다.</span>}
        </>:<strong>{confirm==='reset'?'저장 전 편집을 지우고 최신 자료로 다시 만들까요?':'저장하지 않은 편집을 버릴까요?'}</strong>}
        {confirm==='reset'&&!!data.prepared.dropped&&<small>수업·명부가 바뀌어 이전 배정 {data.prepared.dropped}교시는 제외됩니다.</small>}
        <div className="hr-controls">
          <button type="button" disabled={saving} onClick={()=>ask(undefined)}>취소</button>
          {confirm==='reset'&&!!data.prepared.retained&&<button type="button" onClick={()=>{
            ask(undefined);rebuild('keep');edit(new Map());clear()
          }}>일치 배정 {data.prepared.retained}교시 유지</button>}
          <button type="button" className="hr-primary" disabled={saving} onClick={()=>{
            if(confirm==='save')void save()
            else if(confirm==='discard')props.onBack()
            else {ask(undefined);rebuild('replace');edit(new Map());clear()}
          }}>{saving?'저장 중…':confirm==='save'?'전체 비공개 저장':confirm==='reset'?'전체 새로 배정':'편집 취소하고 나가기'}</button>
        </div>
      </div>}
      {visible.length?<div className="hl-list">
        {visible.slice(index*size,(index+1)*size).map(a=>{
          const name=label(a.date)+' '+a.group+'반 '+a.period+'교시 '+a.subject
          return <div key={a.key} className="hl-row">
            <div className="hl-fields">
              <span>{label(a.date)} · {a.group}반</span>
              <strong>{a.period}교시 {a.subject}</strong>
              <span>{a.names.join(' · ')||'미배정'} <small>{a.source}</small></span>
              <span data-status={keyOf(a)}>{statusOf(a)}</span>
              <button type="button" aria-label={name+' 담당 편집'} aria-expanded={editing===a.key}
                disabled={!!confirm||saving||!!error||stale||!!editor&&editing!==a.key}
                onClick={()=>open(editing===a.key?'':a.key)}>{editing===a.key?'닫기':'담당 편집'}</button>
            </div>
            {editing===a.key&&<div className="hl-edit">
              {!!a.original.length&&<small>엑셀 표기 · {a.original.join(', ')}</small>}
              {!!a.temporary.length&&<small>소속 미연결 · {a.temporary.join(', ')}</small>}
              <div className="hr-controls">
                {a.names.map((n,i)=><button type="button" key={a.ids[i]} aria-label={n+' 배정 해제'}
                  onClick={()=>change(a.key,a.ids.filter((_,j)=>i!==j))}>{n} ×</button>)}
                <select value="" aria-label={name+' 명부에서 추가'} disabled={a.ids.length>=8}
                  onChange={e=>{if(e.target.value)change(a.key,[...a.ids,e.target.value])}}>
                  <option value="">담당 추가</option>
                  {data.prepared.people.filter(p=>!a.ids.includes(p.id)).map(p=><option key={p.id} value={p.id}
                    disabled={data.prepared.people.some(b=>b.id!==p.id&&b.name===p.name)}>{p.name}</option>)}
                </select>
                <button type="button" onClick={()=>{edit(prev=>{const next=new Map(prev);next.delete(a.key);return next});open('')}}>편집 취소</button>
              </div>
            </div>}
          </div>
        })}
      </div>:<p>{rows.length?'조건에 맞는 수업이 없습니다.':'이달 새로 만들 엑셀 수업이 없습니다.'}</p>}
      {last>0&&<div className="hr-controls">
        <button type="button" disabled={!!editor||!index} onClick={()=>pageTo(index-1)}>이전</button>
        <span>{index+1} / {last+1}</span>
        <button type="button" disabled={!!editor||index===last} onClick={()=>pageTo(index+1)}>다음</button>
      </div>}
    </>}
  </section>
}
