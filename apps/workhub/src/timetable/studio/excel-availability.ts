import type { Course, Plan, Slot } from '../../teacher-roster/contracts'
import type { HoursReport } from './analysis'
import type { MakeupPick } from './makeup-plan'
import { subjectKey } from './subject-aliases'

export type ExcelAllocation = {
  version: number
  rows: [date: string, group: string, period: number, subject: string, teachers: string[]][]
}
export type ExcelTeachers = { from: string; to: string }
type Other = { plan: Plan; classId: string; slot: Slot; subject: string }
export type ExcelLookup = (pick: MakeupPick, plans: Plan[], slot: Slot, original: Course, target: Course) =>
  { teachers: ExcelTeachers; others: Other[] } | undefined

const clean = (name: string) => name.normalize('NFC').replace(/\s/g, '')
const courseKey = (semester: number, group: string, subject: string) => [semester, group, subjectKey(subject)].join('/')
const lessonKey = (date: string, group: string, period: number) => [date, group, period].join('/')

// 내부 엑셀에는 명부 ID가 없다. 같은 학기·학급·교과의 담당이 한 명이고 그 이름이
// 해당일 기본표에서 한 교사만 가리킬 때만 공강을 대조한다. 계정 연결에는 쓰지 않는다.
export function excelLookup(excel: ExcelAllocation, report?: HoursReport): ExcelLookup {
  const reject = () => undefined
  if (!report || !Number.isSafeInteger(excel.version) || excel.version < 0 || !Array.isArray(excel.rows)) return reject
  const lessons = new Map(report.rows.map(row => [lessonKey(row[0], row[2], row[3]), row]))
  const teachers = new Map<string, string[]>()
  const assignments = new Map<string, string>()
  const dates = new Map<string, Set<string>>()
  function record(date: string, group: string, period: number) {
    if (!dates.has(date)) dates.set(date, new Set())
    dates.get(date)!.add(lessonKey(date, group, period))
  }
  for (const [date,,group,period] of report.rows) record(date, group, period)
  for (const row of excel.rows) {
    if (!Array.isArray(row) || row.length !== 5) return reject
    const [date, group, period, subject, names] = row
    const key = lessonKey(date, group, period)
    if (teachers.has(key) || !Array.isArray(names) || names.some(n => typeof n !== 'string' || !clean(n))) return reject
    record(date, group, period)
    const lesson = lessons.get(key)
    const matched = lesson && lesson[5] === subject && lesson[6] === '수업·활동'
    teachers.set(key, matched ? names.map(clean) : [])
    if (!matched) continue
    const course = courseKey(lesson[1], group, subject)
    const name = names.length === 1 ? clean(names[0]) : ''
    assignments.set(course, !assignments.has(course) || assignments.get(course) === name ? name : '')
  }

  return (pick, plans, slot, original, target) => {
    const key = lessonKey(pick.date, pick.className, pick.period)
    const source = lessons.get(key)
    const donor = teachers.get(key)
    if (!source || source[5] !== pick.from || donor?.length !== 1) return
    const from = donor[0], to = assignments.get(courseKey(source[1], pick.className, pick.to))
    if (!to || to === from || assignments.get(courseKey(source[1], pick.className, pick.from)) !== from) return
    const roster = plans.flatMap(p => p.teachers.filter(t => t.kind === 'person'))
    function unique(id: string, name: string) {
      const matches = roster.filter(t => t.id === id || clean(t.name) === name)
      if (matches.length && matches.every(t => t.id === id && clean(t.name) === name)) return matches[0].name
    }
    const fromName = unique(original.teacherId, from), toName = unique(target.teacherId, to)
    if (!fromName || !toName) return

    // 반별 시각이 다를 수 있다. 모든 학급에서 실제로 겹치는 교시를 확인하고, 누락·행사·
    // 미대조 교시나 기본표에 시각 자체가 없는 배정은 공강으로 간주하지 않는다.
    const unverified = new Set(dates.get(pick.date))
    const groups = new Set<string>(), others: Other[] = []
    for (const plan of plans) {
      const slots = plan.slots.filter(s => s.day === slot.day)
      for (const group of plan.classes) {
        const label = group.grade + '-' + group.number
        if (groups.has(label)) return
        groups.add(label)
        if (label === pick.className) {
          const courses = plan.courses.filter(c => c.classId === group.id && subjectKey(c.subject) === subjectKey(pick.from))
          if (courses.length !== 1) return
        }
        for (const s of slots) {
          const id = lessonKey(pick.date, label, s.period)
          unverified.delete(id)
          if (s.start >= slot.end || s.end <= slot.start || id === key) continue
          const assigned = teachers.get(id)
          if (label === pick.className || !assigned?.length || assigned.includes(to) || assigned.includes(from)) return
          others.push({plan, classId:group.id, slot:s, subject:lessons.get(id)![5]})
        }
      }
    }
    if (unverified.size) return
    return { teachers: { from:fromName, to:toName }, others }
  }
}
