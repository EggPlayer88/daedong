import type {CalendarEvent, EventDraft, Membership} from '../contracts'
import type {RelationLabel} from '../connection/contracts'
import {normalizeDraft} from '../domain'
import {normalizeTaskInput} from '../tasks/validation'
import type {WorkbookSheet} from '../timetable/xlsx'
import {academicYear, comparedFields, incoming, type Schedule} from './contracts'

export type Binding = {key:string;eventId:string;choice:'excel'|'site'|'neis';version:number}
export type Assignment = {key:string;eventKey:string;department:string;memberId:string;title:string;notes:string;dueDate:string;offset:string}
export type Register = {year:number;schoolId:string;memberId:string;bindings:Binding[];tasks:Assignment[]}
export type AnnualContext = Register & {member:Membership;people:Membership[];departments:RelationLabel[];events:CalendarEvent[];rows:Schedule[]}
export type Entry = {key:string;eventId:string|null;version:number|null;sourceId:string|null;sourceVersion:number|null;
  replaces:string|null;previousVersion:number|null;choice:Binding['choice']|'reference';draft:EventDraft}
export type Plan = {events:Entry[];tasks:Assignment[]}
export type Preview = Plan & {errors:string[];skipped:number;notice?:string}
const scheduleHeader = ['일정ID','제목','시작일','종료일','장소','설명','시작시간','종료시간','일정판','나이스판']
const taskHeader = ['업무ID','일정ID','부서','담당자','할 일','기한','며칠 전','메모']
const fail = (msg:string):never => {throw Error(msg)}
const keyOf = (value:string) => /^[\p{L}\p{N}_.:-]{1,160}$/u.test(value) ? value : fail('ID는 문자·숫자·점·밑줄·콜론·붙임표로 입력하세요.')
const timestamp = (value:string) => Date.parse(value+'T00:00:00Z')
function iso(value:string) {
  if (/^\d{5}$/.test(value)) value = new Date((+value-25569)*86400000).toISOString().slice(0,10)
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || !Number.isFinite(timestamp(value)) || new Date(timestamp(value)).toISOString().slice(0,10)!==value) fail('날짜는 YYYY-MM-DD로 입력하세요.')
  return value
}
function time(value:string) {
  if (!/^0\.\d+$/.test(value)) return value
  const minutes=Number(value)*1440
  if (Math.abs(minutes-Math.round(minutes))>0.00001) fail('시간을 분 단위로 입력하세요.')
  return new Date(Math.round(minutes)*60000).toISOString().slice(11,16)
}
export function schoolEvents(c:AnnualContext) {
  return c.events.filter(e=>e.schoolId===c.schoolId && e.visibility==='school' && e.status!=='cancelled' && academicYear(e.startDate)===c.year)
}
function draftOf(d:EventDraft):EventDraft {
  const {title,description,location,startDate,endDate,allDay,startTime,endTime,visibility,audience}=d
  return {title,description,location,startDate,endDate,allDay,startTime,endTime,visibility,audience}
}
export function eventKey(c:AnnualContext,event:CalendarEvent) {
  const binding=c.bindings.find(b=>b.eventId===event.id)
  const source=c.rows.find(r=>r.eventId===event.id)
  return binding?.key ?? (source?'N:'+source.id:'E:'+event.id)
}
function entry(c:AnnualContext,choice:Entry['choice'],event?:CalendarEvent,source?:Schedule,draft?:EventDraft,key?:string):Entry {
  const old=event && c.rows.find(r=>r.eventId===event.id && r.id!==source?.id)
  if(old && (old.present || !old.current || old.current.version!==event?.version)) fail('이미 다른 원본에 연결된 일정입니다.')
  if(source?.eventId && (!source.current || source.eventId!==event?.id || source.current.version!==event?.version)) fail('기존 일정을 다시 조회하세요.')
  if(choice==='neis' && !source?.present) fail('수신 원본이 없습니다.')
  const base=event?draftOf(event):undefined
  const data=source && incoming(source.data)
  const next=choice==='neis' && data ? {...data,...(base && {allDay:base.allDay,startTime:base.startTime,endTime:base.endTime,location:base.location,audience:base.audience})} : draft ?? base
  if(!next || next.visibility!=='school' || academicYear(next.startDate)!==c.year) return fail('해당 학년도 학교 전체 일정만 처리합니다.')
  return {key:keyOf(key ?? (event?eventKey(c,event):'N:'+source!.id)),eventId:event?.id??null,version:event?.version??null,
    sourceId:source?.id??null,sourceVersion:source?.version??null,replaces:old?.id??null,previousVersion:old?.version??null,
    choice,draft:normalizeDraft(next,c.member,c.people)}
}
// 선택 이력이나 보류 여부와 관계없이 현재 두 원본을 직접 비교한다.
export function differences(c:AnnualContext) {
  const events=schoolEvents(c)
  const items:{source?:Schedule;event?:CalendarEvent}[]=[]
  for(const source of c.rows) {
    const event=events.find(e=>e.id===source.eventId)
    if(!source.present && !source.eventId) continue
    const d=incoming(source.data)
    if(!source.present || !event || !source.current || comparedFields.some(f=>event[f]!==d[f])) items.push({source,event})
  }
  for(const event of events) if(!c.rows.some(s=>s.eventId===event.id)) items.push({event})
  return items
}
export function resolveDifference(c:AnnualContext,choice:'site'|'neis',source?:Schedule,event?:CalendarEvent) {
  if(choice==='site' && !event) return fail('기존 학교 일정을 선택하세요.')
  return entry(c,choice,event,source)
}
export function workbook(c:AnnualContext,mode:'current'|'template'|'previous'='current',previous?:Register):WorkbookSheet[] {
  const events=mode==='current'?schoolEvents(c):[]
  const taskRows=(previous?.tasks??[]).map(t=>{
    const due=t.dueDate && !t.offset?String(+t.dueDate.slice(0,4)+1)+t.dueDate.slice(4):''
    return [t.key,t.eventKey?'올해일정ID입력':'',t.department,t.memberId,t.title,due,t.offset,t.notes]
  })
  return [
    {name:'학사일정',rows:[scheduleHeader,...events.map(e=>{
      const source=c.rows.find(s=>s.eventId===e.id)
      return [eventKey(c,e),e.title,e.startDate,e.endDate,e.location,e.description,e.startTime,e.endTime,String(e.version),source?String(source.version):'']
    })]},
    {name:'연간업무계획',rows:[taskHeader,...taskRows]},
    {name:'나이스원본',rows:[['일정ID','수신 제목','수신일','수신 상태','나이스판'],...c.rows.map(s=>[
      s.eventId?eventKeyById(c,s.eventId)??'':'N:'+s.id,s.data.title,s.data.date,s.present?'수신':'누락',String(s.version)])]},
    {name:'담당자목록',rows:[['담당자','이름','부서'],...c.people.map(m=>[m.id,m.name,m.departmentIds.map(d=>c.departments.find(x=>x.id===d)?.name??d).join(', ')])]},
    {name:'사용안내',rows:[['학교ID',c.schoolId],['학년도',String(c.year)],['학사일정','기존 ID와 판은 유지하세요. 새 일정은 고유 ID를 쓰고 판을 비우세요. 행 삭제는 취소로 처리하지 않습니다.'],
      ['연간업무계획','한 행에 업무 하나를 입력하세요. 업무ID는 매년 고유하게 부여하세요. 담당자는 이름 또는 소속 ID, 부서 전체는 부서명과 부서전체를 입력하세요.'],
      ['기한','YYYY-MM-DD 또는 일정ID와 며칠 전 중 한 방식만 쓰세요. 토·일도 포함합니다. 연결할 행사는 학사일정 또는 나이스원본의 일정ID를 복사하세요.'],
      ['예시','준비-01 / 축제-01 / 교무부 / 부서전체 / 축제 계획 수립 / 빈칸 / 30 / 예산 확인'],
      ['전년도','올해일정ID입력을 실제 올해 ID로 바꾸고 기한과 담당자를 확인하세요. 담당자별로 나뉜 업무는 업무ID를 그대로 유지하세요.']]}
  ]
}
function eventKeyById(c:AnnualContext,id:string) {
  const e=schoolEvents(c).find(e=>e.id===id)
  return e && eventKey(c,e)
}
function readRows(sheets:WorkbookSheet[],name:string,header:string[],errors:string[],fn:(row:string[])=>void){
  const sheet=sheets.find(s=>s.name===name)
  if(!sheet)return
  const [head=[],...rows]=sheet.rows
  if(sheet.hidden || header.some((v,i)=>head[i]!==v) || head.slice(header.length).some(Boolean)) {errors.push(name+' 시트의 첫 행을 양식과 동일하게 유지하세요.');return}
  rows.forEach((row,i)=>{
    if(!row.some(x=>x.trim()))return
    try{
      if(row.slice(header.length).some(Boolean)) fail('양식 밖에 입력한 값이 있습니다.')
      fn(header.map((_,j)=>(row[j]??'').trim()))
    }catch(e){errors.push(name+' '+(i+2)+'행 · '+(e instanceof Error?e.message:'값을 확인하세요.'))}
  })
}
// 학교가 쓰던 단일 표도 열 이름이 명확하면 읽는다. 순번이나 담당자를 추측해 만들지 않는다.
export function planSheets(input:WorkbookSheet[]):{sheets:WorkbookSheet[];notice:string} {
  const sheet=input.find(s=>s.name==='연간업무계획')??(input.length===1&&input[0].name!=='학사일정'?input[0]:undefined)
  if(!sheet || taskHeader.every((v,i)=>sheet.rows[0]?.[i]===v)&&sheet.name==='연간업무계획')return {sheets:input,notice:''}
  if(sheet.hidden)return fail('숨김 시트는 반영할 수 없습니다.')
  const labels=[['업무ID','연번','순번','번호'],['일정ID','행사ID'],['부서','담당부서','부서명'],['담당자','담당교사','담당자명'],
    ['할일','업무','업무명','세부업무','추진업무'],['기한','마감일','완료일','제출기한','처리기한'],['며칠전','행사며칠전'],['메모','비고']]
  for(const [index,header] of sheet.rows.slice(0,10).entries()){
    const fields=header.map(x=>x.replace(/\s/g,'').toUpperCase())
    const columns=labels.map(names=>fields.flatMap((v,i)=>names.includes(v)?[i]:[]))
    if(!columns[3].length||!columns[4].length||!columns[5].length&&!columns[6].length)continue
    if(!columns[0].length)fail('중복 배정을 막으려면 업무ID 또는 연번 열을 추가하세요.')
    if(columns.some(col=>col.length>1))fail('같은 의미의 열이 여러 개입니다. 담당자와 업무 등 각 항목은 한 열만 사용하세요.')
    const rows=sheet.rows.slice(1).map((r,i)=>i<index?[]:columns.map(col=>r[col[0]]??''))
    const ignored=header.filter((name,i)=>name.trim()&&!columns.some(col=>col[0]===i))
    return {sheets:input.map(s=>s===sheet?taskSheet(rows):s),
      notice:sheet.name+' 시트의 '+(index+1)+'행에서 업무 열을 찾았습니다. '+(ignored.length?'반영하지 않는 열은 '+ignored.join(', ')+'입니다.':'담당자와 기한을 확인하세요.')}
  }
  return fail('연간업무계획 시트 또는 연번·담당자·업무명·기한 열이 있는 단일 표를 사용하세요.')
}

export function preparePlan(c:AnnualContext,sheets:WorkbookSheet[],includeNew=false):Preview {
  const errors:string[]=[],tasks:Assignment[]=[],events=new Map<string,Entry>(),known=new Map<string,Entry>(),seen=new Set<string>()
  let skipped=0
  const info=sheets.find(s=>s.name==='사용안내')
  if(info && (info.rows[0]?.[1]!==c.schoolId || info.rows[1]?.[1]!==String(c.year))) errors.push('학교 또는 학년도가 다른 파일입니다.')
  if(sheets.length && !sheets.some(s=>['학사일정','연간업무계획'].includes(s.name))) errors.push('학사일정 또는 연간업무계획 시트가 필요합니다.')
  for(const event of schoolEvents(c)) {
    const source=c.rows.find(s=>s.eventId===event.id)
    if(source && source.current?.version!==event.version) continue
    const item=entry(c,'reference',event,source)
    known.set(item.key,item)
  }
  const unbound=c.rows.filter(s=>s.present&&!s.eventId)
  readRows(sheets,'학사일정',scheduleHeader,errors,([key,title,from,to,location,description,start,end,version,sourceVersion])=>{
    keyOf(key)
    if(seen.has(key)) fail('중복 일정ID입니다.')
    seen.add(key)
    const current=known.get(key)
    const event=current && c.events.find(e=>e.id===current.eventId)
    const source=current?c.rows.find(s=>s.id===current.sourceId):unbound.find(s=>'N:'+s.id===key)
    if(!current && (!source && /^(N|E):/.test(key) || c.bindings.some(b=>b.key===key))) fail('기존 연결을 확인할 수 없습니다.')
    const draft=normalizeDraft({title,location,description,startDate:iso(from),endDate:iso(to||from),allDay:!start&&!end,startTime:time(start),endTime:time(end),
      visibility:'school',audience:event?.audience??{all:true,groups:[],includeMemberIds:[],excludeMemberIds:[]}},c.member,c.people)
    if(current && [...comparedFields,'location','startTime','endTime','allDay'].every(k=>current.draft[k as keyof EventDraft]===draft[k as keyof EventDraft])) {skipped++;return}
    if((version && version!==String(current?.version)) || current && !version || sourceVersion!==(source?String(source.version):'')) fail('일정판 또는 나이스판이 다릅니다. 최신 파일을 내려받아 확인하세요.')
    events.set(key,entry(c,'excel',event,source,draft,key))
  })
  if(includeNew)for(const source of unbound) {
    const key='N:'+source.id
    if(source.dismissed || events.has(key)) continue
    // 기존 일정과의 중복 가능성은 사람이 확인한다. 제목으로 연결하지 않는다.
    if([...events.values()].some(e=>e.choice==='excel' && e.draft.title===source.data.title) ||
      [...known.values()].some(e=>e.draft.title===source.data.title) || c.bindings.some(b=>b.key===key)) {skipped++;continue}
    try{events.set(key,entry(c,'neis',undefined,source))}catch(e){errors.push(source.data.title+' · '+(e as Error).message)}
  }
  const created=new Set<string>()
  readRows(sheets,'연간업무계획',taskHeader,errors,([key,eventKey,dept,person,title,due,offset,notes])=>{
    keyOf(key)
    let linked=events.get(eventKey)??known.get(eventKey)
    if(eventKey && !linked) {
      const source=unbound.find(s=>'N:'+s.id===eventKey)
      if(!source || source.dismissed || c.bindings.some(b=>b.key===eventKey)) return fail('일정ID의 원본을 확인하세요.')
      if([...known.values(),...events.values()].some(e=>e.draft.title===source.data.title && e.sourceId!==source.id && (e.eventId||!e.sourceId))) fail('같은 이름의 기존 일정을 차이 탭에서 먼저 확인하세요.')
      linked=entry(c,'neis',undefined,source)
    }
    if(offset && (due || !linked || !/^(0|[1-9]\d{0,2})$/.test(offset) || +offset>365)) fail('기한을 비우고 일정ID와 0~365 사이의 일수를 입력하세요.')
    const dueDate=offset?new Date(timestamp(linked!.draft.startDate)-Number(offset)*86400000).toISOString().slice(0,10):iso(due)
    if(dueDate<String(c.year-1)+'-03-01' || dueDate>=String(c.year+2)+'-03-01') fail('학년도와 기한이 너무 멀리 떨어져 있습니다.')
    const fields=normalizeTaskInput({title,notes,dueDate})
    const departments=c.departments.filter(d=>d.id===dept||d.name===dept)
    if(dept && departments.length!==1) fail('부서명 또는 부서ID를 확인하세요.')
    const department=departments[0]?.id??''
    const all=person==='부서전체'
    if(!person || all && !department) fail('담당자 또는 부서를 입력하세요.')
    const people=c.people.filter(m=>m.schoolId===c.schoolId && m.active && (!department || m.departmentIds.includes(department)) && (all||m.id===person||m.name===person))
    if(!people.length || !all && people.length!==1) fail('담당자가 없거나 동명이인입니다. 담당자목록의 소속 ID를 사용하세요.')
    for(const m of people) {
      const unique=JSON.stringify([key,m.id])
      if(created.has(unique)) fail('업무ID와 담당자가 중복됩니다.')
      created.add(unique)
      const item:Assignment={key,eventKey,department,memberId:m.id,...fields,offset}
      const assigned=c.tasks.filter(t=>t.key===key)
      const previous=assigned.find(t=>t.memberId===m.id)
      if(assigned.length) {
        if(!previous || (Object.keys(item) as (keyof Assignment)[]).some(k=>item[k]!==previous[k])) fail('이미 배정된 업무ID입니다. 기존 담당자와 기한은 유지됩니다.')
        skipped++;continue
      }
      if(linked) events.set(eventKey,linked)
      tasks.push(item)
    }
  })
  if(events.size>600 || tasks.length>2000) errors.push('한 번에 일정 600건과 담당자별 업무 2,000건까지 처리합니다.')
  return {events:[...events.values()],tasks,skipped,errors}
}
export function suggestions(key:string,title:string,person:string) {
  return ([['30','운영 계획 수립'],['14','가정통신문·준비물 확인'],['7','최종 점검']] as const).map(([days,action])=>
    ['준비-'+key+'-'+days,key,'',person,title+' · '+action,'',days,''])
}
export function taskSheet(rows:string[][]):WorkbookSheet {
  return {name:'연간업무계획',rows:[taskHeader,...rows]}
}
