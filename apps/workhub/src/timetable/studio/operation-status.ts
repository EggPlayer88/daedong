import type { OperationsView } from '../operations-contracts'
import { timetableLocalDate } from '../operations-calendar'
import type { Ledger, Span } from './operation-ledger'
import type { PublishedWeek } from './teacher-publication'
import { subjectKey } from './subject-aliases'
import { slotKey } from './comparison'

// 실제 교사 ID와 시각으로 겹침을 본다. 공개 이름만 있는 학급·교실은 동명 또는 공동 사용이 가능하다.
export function checkOverlap(view:OperationsView, span:Span) {
  const owners=new Map<string,number>()
  const issues:{date:string; label:string; teacher:boolean}[]=[]
  for(const lesson of [...view.lessons].sort((a,b)=>a.time.startsAt.localeCompare(b.time.startsAt))){
    if(lesson.state==='cancelled')continue
    const date=timetableLocalDate(lesson.time.startsAt,view.timeZone)
    const from=Date.parse(lesson.time.startsAt), until=Date.parse(lesson.time.endsAt)
    const resources=[
      ...lesson.teachers.map(t=>({key:'t/'+t.id,label:t.name,teacher:true})),
      ...lesson.groupNames.map(label=>({key:'g/'+label,label,teacher:false})),
      ...lesson.roomNames.map(label=>({key:'r/'+label,label,teacher:false})),
    ]
    const seen=new Set<string>()
    for(const {key,label,teacher} of resources){
      if(seen.has(key))continue
      seen.add(key)
      const last=owners.get(key)??-Infinity
      if(last>from&&date>=span.from&&date<=span.to)issues.push({date,label:label+' · '+lesson.label,teacher})
      owners.set(key,Math.max(last,until))
    }
  }
  return issues
}

export function reviewPublished(ledger:Ledger, board:PublishedWeek) {
  const displayed=new Map(board.rows.map(([d,g,p,subject,kind])=>[slotKey(d,g,p),{subject,kind}]))
  const differences:{date:string;group:string;period:number;old:string;next:string;origin?:string}[]=[]
  const exams=[], unclear=[], unpublished=[]
  for(const slot of ledger.slots){
    const {date,group,period,exchange,actual,state}=slot
    const key=slotKey(date,group,period)
    const row=displayed.get(key)
    displayed.delete(key)
    if(state==='고사 운영 충돌'||state==='고사 과목 미확인'){exams.push(slot);continue}
    if(state==='중복 배치'||state==='교과 미확인'||state==='운영 미확인'){unclear.push(slot);continue}
    if(!board.published.includes(date)){if(actual||state==='고사 인정')unpublished.push(slot);continue}
    const next=state==='고사 인정'?slot.planned:actual
    if(state==='취소'&&(!row||!['고사','수업·활동'].includes(row.kind)))continue
    if(!next&&state!=='취소'){unclear.push(slot);continue}
    if(row && (row.kind==='고사')===(state==='고사 인정') && subjectKey(row.subject)===subjectKey(next))continue
    differences.push({date,group,period,old:row?.subject??'빈칸',next:next||'취소',origin:exchange})
  }
  // 공개된 수업만 있고 연결한 운영 교시가 없을 때도 일치로 집계하지 않는다.
  const unlinked=Array.from(displayed.values()).filter(r=>r.kind==='고사'||r.kind==='수업·활동').length
  return {differences,exams,unpublished,unknown:unclear.length+unlinked+ledger.gaps.reduce((a,b)=>a+b.count,0)}
}
