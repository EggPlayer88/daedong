import type { Membership } from '../../contracts'
import { addDays, csvCell, fail, range, record, type Lesson } from '../../neis/contracts'
import type { Published } from '../../teacher-roster/published'
import type { HoursRow, HoursTarget } from './analysis'

import { readCurriculum, type Curriculum } from './curriculum'
import { internalState, timestamp, type InternalState } from './internal'
import { subjectKey } from './subject-aliases'

type DeskStatus = {pending:number; unpublished?:number; sharedVersion?:number; receivedAt:string|null; publishedAt:string|null}
export type Register = { curriculum?: Curriculum; internal?:InternalState; desk?:DeskStatus; year: number; cutoff: string; coverageEnd: string; rows: HoursRow[]
  beforeApproval?:ReadonlyMap<string,HoursRow> }
const excludedKinds = new Set(['휴업·방학', '행사', '자기주도학습', '학기 경계'])
// 구형 자료의 고사는 집계 교과가 비어 있다. 원문만 보고 교과를 추정하지 않는다.
export function validHoursKind(source:string, subject:string, kind:string) {
  if (!subject) return kind === '고사' || excludedKinds.has(kind)
  if (kind !== '수업·활동' && kind !== '고사') return false
  return ![source,subject].some(s => ['자기주도학습','고사'].includes(s.replace(/\s/g,'')))
}
const text = (v: unknown): v is string => typeof v === 'string' && v.length <= 200 && !/[\x00-\x1f\x7f]/u.test(v)
const day = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v
export function parseRegister(input: unknown, member: Pick<Membership, 'schoolId'|'id'>, year: number): Register {
  const r = record(input), term = range('schedule', year + '-03-01')
  if (r.contract !== 'class-hours.v1' || r.schoolId !== member.schoolId || r.memberId !== member.id || r.year !== year ||
      !day(r.cutoff) || !day(r.coverageEnd) || r.cutoff < term.from || r.coverageEnd < r.cutoff || r.coverageEnd > term.to ||
      !Array.isArray(r.rows) || !r.rows.length || r.rows.length > 100000) return fail()
  const seen = new Set<string>(), rows: HoursRow[] = []
  let last = ''
  for (const row of r.rows) {
    if (!Array.isArray(row) || row.length !== 7) return fail()
    const [date, semester, group, period, source, subject, kind] = row
    if (!day(date) || date < term.from || date > r.coverageEnd || ![1,2].includes(semester) ||
        !text(group) || !/^[1-9]\d?-[1-9]\d?$/.test(group) || !Number.isInteger(period) || period < 1 || period > 20 ||
        !text(source) || !source.trim() || !text(subject) || subject.trim() !== subject || !validHoursKind(source,subject,kind)) return fail()
    const key = [date, group, period].join('/')
    if (seen.has(key)) return fail()
    seen.add(key)
    if (date > last) last = date
    rows.push([date, semester, group, period, source, subject, kind])
  }
  if (last !== r.coverageEnd || !rows.some(row => row[5])) return fail()
  rows.sort((a,b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]) || a[3]-b[3])
  const grades = new Set(rows.map(row=>Number(row[2].split('-')[0])))
  const curriculum = readCurriculum(r.curriculum,year,grades)
  const internal=r.internal===undefined?undefined:internalState(r.internal,year)
  let desk:DeskStatus|undefined
  if(r.desk!==undefined){
    const {pending,receivedAt,publishedAt,unpublished,sharedVersion}=record(r.desk)
    if(!internal?.canConfirm||typeof pending!=='number'||!Number.isSafeInteger(pending)||pending<0||pending>100000)return fail()
    if(unpublished!==undefined&&(typeof unpublished!=='number'||!Number.isSafeInteger(unpublished)||unpublished<0||unpublished>100000))return fail()
    if(sharedVersion!==undefined&&(typeof sharedVersion!=='number'||!Number.isSafeInteger(sharedVersion)||sharedVersion<0))return fail()
    desk={pending,unpublished,...(sharedVersion!==undefined&&{sharedVersion}),receivedAt:receivedAt===null?null:timestamp(receivedAt),publishedAt:publishedAt===null?null:timestamp(publishedAt)}
  }
  return { year, cutoff:r.cutoff, coverageEnd:r.coverageEnd, rows, ...(curriculum && {curriculum}), ...(internal && {internal}), ...(desk && {desk}) }
}

export function download(name: string, rows: (number|string)[][]) {
  const link = document.createElement('a')
  const cell = (v:number|string) => typeof v==='number' && Number.isFinite(v) ? String(v) : csvCell(v)
  const url = URL.createObjectURL(new Blob(['\ufeff',rows.map(row => row.map(cell).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'}))
  link.href = url
  link.download = name + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const keyOf = (group: string, subject: string) => group + '/' + subject
export type Values = Record<string,string>
export const goalHeader = ['학년도','학년','반','교과','연간목표']
export function goalRows(year: number, values: Values) {
  return [goalHeader,...Object.entries(values).map(([key, value]) => {
    const i = key.indexOf('/')
    return [String(year),...key.slice(0,i).split('-'),key.slice(i+1),value]
  })]
}

// 엑셀에서 편집한 5열 양식만 받는다. 누락한 행은 기존 목표를 유지하고, 명시적으로 비운 칸만 해제한다.
export function importGoals(source: string, year: number, initial: Values): Values {
  const lines = source.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/)
  const invalid = (n:number):never => { throw new Error(n+'행을 확인해 주세요. 내려받은 양식의 학년도·학급·교과는 그대로 두세요.') }
  const read = (line:string, n:number) => {
    const fields = line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^",]*)(?=,|$)/g)
    if (!fields || fields.length !== 5 || fields.join('') !== line) return invalid(n)
    return fields.map((v,i) => v.slice(i ? 1 : 0).trim().replace(/^"(.*)"$/,'$1').replace(/""/g,'"').trim())
  }
  if (lines.length < 2 || lines.length > Object.keys(initial).length + 1 || read(lines[0],1).join() !== goalHeader.join()) return invalid(1)
  const seen = new Set<string>(), next = {...initial}
  lines.slice(1).forEach((line,i) => {
    const [y,grade,num,subject,value] = read(line,i+2)
    const key = keyOf(grade+'-'+num,subject)
    if (String(year) !== y || !Object.hasOwn(initial,key) || seen.has(key) || !validGoal(value)) return invalid(i+2)
    seen.add(key)
    next[key] = value
  })
  return next
}
export const validGoal = (v: unknown): v is string => typeof v === 'string' && /^(?:0|[1-9]\d{0,3})?$/.test(v) && Number(v) <= 2000
export function targetsOf(values: Values): HoursTarget[] {
  return Object.entries(values).flatMap(([key,value]) => {
    if (!validGoal(value)) throw new Error('목표는 0~2,000 사이 정수로 입력하거나 비워 주세요.')
    const i = key.indexOf('/')
    return value === '' ? [] : [{className:key.slice(0,i),subject:key.slice(i+1),hours:Number(value)}]
  })
}

export type Difference = { group:string; period:number; published:string; neis:string; saved:string; status:string }
const normalized = (s:string) => s.normalize('NFC').replace(/\s/g,'')
export function compareDay(date:string, archive:HoursRow[], published:Published, current?:Lesson[]): Difference[] {
  if (published.date !== date) return fail()
  const weekday = new Date(date+'T00:00:00Z').getUTCDay() || 7
  const entries = new Map<string,{group:string;period:number;published:string[];neis:string[];saved:string[];subject:string;exam:boolean}>()
  function slot(group:string,period:number) {
    const key = group+'/'+period
    if (!entries.has(key)) entries.set(key,{group,period,published:[],neis:[],saved:[],subject:'',exam:false})
    return entries.get(key)!
  }
  for (const [when,,group,period,raw,subject,kind] of archive) {
    if (when !== date) continue
    const value = slot(group,period)
    value.saved.push(raw || kind)
    value.subject = subject
    value.exam = kind === '고사'
    if (!current) value.neis.push(raw || kind)
  }
  for (const lesson of current ?? []) {
    if (lesson.date !== date) continue
    if (!/^0*[1-9]\d?$/.test(lesson.className) || !lesson.subject.trim()) return fail()
    slot(lesson.grade+'-'+Number(lesson.className),lesson.period).neis.push(lesson.subject)
  }
  for (const p of published.plans) {
    const slots = new Map(p.slots.map(x=>[x.id,x])), courses = new Map(p.courses.map(x=>[x.id,x])), classes = new Map(p.classes.map(x=>[x.id,x]))
    for (const lesson of p.lessons) {
      const s = slots.get(lesson.slotId)!, c = courses.get(lesson.courseId)!, group = classes.get(c.classId)!
      if (s.day === weekday) slot(group.grade+'-'+group.number,s.period).published.push(c.subject)
    }
  }
  return Array.from(entries.values(), entry => {
    const {group,period,published:plan,neis,saved,subject} = entry
    const original = saved.join(' · '), now = neis.join(' · '), base = plan.join(' · ')
    const status = plan.length > 1 || neis.length > 1 ? '여러 배치' : original && !subject ? '집계 제외' :
      entry.exam ? '고사' : !base ? '기본표 없음' : !now ? '나이스 미확인' :
      subjectKey(base) === subjectKey(now) || (normalized(original) === normalized(now) && subjectKey(base) === subjectKey(subject)) ? '일치' : '교과 차이'
    return {group,period,published:base,neis:now,saved:original,status}
  }).sort((a,b)=>a.group.localeCompare(b.group,'ko',{numeric:true}) || a.period-b.period)
}
