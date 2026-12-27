import type { Membership } from '../../contracts'
import { addDays, fail, iso, range, record } from '../../neis/contracts'
import { timetableWeekStart } from '../operations-calendar'
import { timestamp } from './internal'

export type PublishedLesson = [date:string, group:string, period:number, label:string, kind:string]
export type PublishedWeek = { published:string[]; rows:PublishedLesson[]; publishedAt?:string }
export type PublicationWindow = { year:number; from:string; to:string }

// 월요일을 기준으로 하되 2월 말과 3월 초가 같은 주여도 두 학년도를 섞어 요청하지 않는다.
export function publicationWindow(selected:string):PublicationWindow {
  const term=range('schedule',selected)
  const monday=timetableWeekStart(selected), sunday=addDays(monday,6)
  return {year:term.year,from:monday<term.from?term.from:monday,to:sunday>term.to?term.to:sunday}
}

const kinds=new Set(['수업·활동','고사','휴업·방학','행사','자기주도학습'])

export function teacherWeek(input:unknown,member:Pick<Membership,'id'|'schoolId'>,span:PublicationWindow):PublishedWeek {
  const r=record(input)
  const stamped=Object.hasOwn(r,'publishedAt')
  if(Object.keys(r).length!==(stamped?9:8) || r.contract!=='teacher-publication.v1' ||
    r.memberId!==member.id || r.schoolId!==member.schoolId || r.year!==span.year ||
    r.from!==span.from || r.to!==span.to || !Array.isArray(r.published) || r.published.length>7 ||
    !Array.isArray(r.rows) || r.rows.length>10000)return fail()
  const published=r.published.map(iso)
  if(new Set(published).size!==published.length || published.some(d=>d<span.from || d>span.to))return fail()
  const seen=new Set<string>()
  const rows:PublishedLesson[]=r.rows.map(item=>{
    if(!Array.isArray(item)||item.length!==5)return fail()
    const [date, group, period, label, kind]=item
    if(!published.includes(date) || typeof group!=='string' || !/^[1-9]\d?-[1-9]\d?$/.test(group) ||
      !Number.isSafeInteger(period) || period<1 || period>20 || typeof label!=='string' || !label ||
      label.trim()!==label || label.length>100 || /[\x00-\x1f\x7f]/u.test(label) || !kinds.has(kind))return fail()
    const key=[date,group,period].join('/')
    if(seen.has(key))return fail()
    seen.add(key)
    return [date,group,period,label,kind]
  })
  if(!stamped)return {published,rows}
  if(!published.length)return fail()
  return {published,rows,publishedAt:timestamp(r.publishedAt)}
}
