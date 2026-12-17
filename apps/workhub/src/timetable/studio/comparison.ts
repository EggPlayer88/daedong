import type { Membership } from '../../contracts'
import { addDays, NeisError, range, type Lesson, type Snapshot } from '../../neis/contracts'
import type { Published } from '../../teacher-roster/published'
import { compareDay, type Difference, type Register } from './register'
import { subjectKey } from './subject-aliases'

export type Comparison = Difference & {date:string; category:string; changed:boolean}
export const comparisonReasons = ['교과 차이','여러 배치','분류 미확인','나이스 미확인','기본표 없음','집계 제외','고사','일치']
export const slotKey = (date:string,group:string,period:number) => [date,group,period].join('/')
export const noteworthy = (r:Comparison) => r.changed || !['일치','집계 제외','고사'].includes(r.status)
export const reviewable = (r:Comparison, today:string) => r.category !== '고사' && r.date >= today && (r.status === '교과 차이' || r.status === '일치')

export function comparisonDays(day:string, year:number, weekly:boolean) {
  const term = range('schedule',year+'-03-01')
  const monday = range('timetable',day).from
  if (day < term.from || day > term.to) throw new NeisError('INVALID_INPUT')
  return weekly ? Array.from({length:7},(_,i)=>addDays(monday,i)).filter(d=>d>=term.from && d<=term.to) : [day]
}

// 적용일이 주중에 바뀔 수 있어 각 날짜의 확정판을 확인한다. 동시에 두 날짜까지만 조회한다.
export async function loadPlans(days:string[], get:(date:string)=>Promise<Published>, active:()=>boolean) {
  const plans:Published[] = []
  for (let i=0; i<days.length; i+=2) {
    if (!active()) return
    const batch = await Promise.all(days.slice(i,i+2).map(async date=>{
      const plan = await get(date)
      if (plan.date !== date) throw new NeisError('INVALID_RESPONSE')
      return plan
    }))
    plans.push(...batch)
  }
  if (active()) return plans
}

export function checkLatest(next:Snapshot, member:Membership, days:string[], year:number) {
  if (!next.configured || !next.canManage || next.schoolId !== member.schoolId || next.memberId !== member.id) {
    throw new NeisError('FORBIDDEN')
  }
  if (next.errorCode || !next.fetchedAt || next.kind !== 'timetable' || next.year !== year ||
    next.from !== days[0] || next.to !== days[days.length-1] || (next.rows as Lesson[]).some(r=>
      !days.includes(r.date) || !/^0*[1-9]\d?$/.test(r.className) || !r.subject.trim()
    )) throw new NeisError('INVALID_RESPONSE')
  return next
}

export function lostAccess(error:unknown) {
  return !!error && typeof error === 'object' && 'code' in error &&
    ['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP','UNAUTHENTICATED','NOT_READY'].includes(String(error.code))
}

const clean = (s:string)=>s.normalize('NFC').replace(/\s/g,'')

export function compareRange(register:Register, plans:Published[], current?:Lesson[]):Comparison[] {
  const byDay = new Map<string,Register['rows']>(plans.map(p=>[p.date,[]]))
  const categories = new Map<string,string>(), subjects = new Map<string,string>(), excluded = new Map<string,string>()
  for (const row of register.rows) {
    const [date,,group,period,source,subject,kind] = row
    if (byDay.has(date)) {
      byDay.get(date)!.push(row)
      categories.set(slotKey(date,group,period),kind)
    }
    // 고사 시간의 원문도 '국어'일 수 있다. 과목명만으로 다른 날짜의 고사를 판정하지 않는다.
    if (kind === '고사' || kind === '학기 경계') continue
    if (subject) {
      subjects.set(clean(source),clean(subject))
      subjects.set(clean(subject),clean(subject))
    } else excluded.set(clean(source),kind)
  }
  const rows = plans.flatMap(plan=>compareDay(plan.date,byDay.get(plan.date)!,plan,current).map(r=>{
    const date = plan.date
    let category = categories.get(slotKey(date,r.group,r.period)) ?? ''
    let status = r.status
    const changed = !!current && clean(r.saved) !== clean(r.neis)
    // 고사와 학기 경계는 날짜·교시 기준이다. 행사나 휴업이 실제 교과로 바뀐 경우는 새 원문으로 판정한다.
    if (changed && status !== '여러 배치' && category !== '고사' && category !== '학기 경계') {
      const reason = excluded.get(clean(r.neis))
      const subject = subjects.get(clean(r.neis))
      category = ''
      if (!r.neis) {
        status = '나이스 미확인'
      } else if (reason && !subject) {
        category = reason
        status = '집계 제외'
      } else if (!subject || reason || date > register.coverageEnd) {
        // 미분류 행사·학년도 자료 밖의 최신 원문은 관리자 확인 전까지 차이로 세지 않는다.
        status = '분류 미확인'
      } else {
        category = '수업·활동'
        status = !r.published ? '기본표 없음' : subjectKey(r.published) === subjectKey(subject) ? '일치' : '교과 차이'
      }
    }
    return {...r,date,status,category,changed}
  }))
  return rows.sort((a,b)=>comparisonReasons.indexOf(a.status)-comparisonReasons.indexOf(b.status) ||
    Number(b.changed)-Number(a.changed) || a.date.localeCompare(b.date) ||
    a.group.localeCompare(b.group,'ko',{numeric:true}) || a.period-b.period)
}

export function comparisonCsv(rows:Comparison[], latest:boolean) {
  return [
    ['날짜','학년','반','교시','확정 기본표','나이스 기준',...(latest?['나이스 최신','원문 변동']:[]),'비교 결과','제외 사유'],
    ...rows.map(r=>[r.date,...r.group.split('-'),r.period,r.published,r.saved,...(latest?[r.neis,r.changed?'변동':'']:[]),
      r.status,r.status==='집계 제외'?r.category:''])
  ]
}
