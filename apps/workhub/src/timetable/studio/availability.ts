import type { MakeupPick } from './makeup-plan'
import type { AvailabilityDay, AvailabilitySource } from './availability-source'
import type { HoursReport } from './analysis'
import { excelLookup, type ExcelAllocation, type ExcelLookup, type ExcelTeachers } from './excel-availability'
import { subjectKey } from './subject-aliases'
import type { ClassRow, Course } from '../../teacher-roster/contracts'
import type { CourseReplacement } from '../interventions-contracts'
import { timetableLocalDate } from '../operations-calendar'
import { pendingCourse, sameSlot } from './pending-changes'
import { dailyLoad, weeklyAssignment } from './agent-swap'

export type { ExcelAllocation } from './excel-availability'

type Status = 'available' | 'conflict' | 'unknown'
export type Availability = {
  status: Status; reason: string; detail?: string
  waiting?: boolean
  teacherStatus: Status; teacher: string
  roomStatus: Status; room: string
}
export type DailyWorkload = { from:number; to:number; hours:number }
export type AvailabilityCheck = ((pick: MakeupPick, selected: Iterable<MakeupPick>) => Availability) & {
  // 운영표가 비어 있는 날의 참고 전용 판정이다. 운영표의 배정 가능 상태를 만들지 않는다.
  weekly?: (pick: MakeupPick, selected: MakeupPick[]) => boolean
  excel?: (pick: MakeupPick) => ExcelTeachers | undefined
  // 한 번의 비교에만 쓰는 담당 교사 번호다. 이름·실제 소속 번호는 검토안에 담지 않는다.
  assignee?: (pick: MakeupPick, weekly: boolean) => number | undefined
  dailyWorkload?: (pick: MakeupPick, weekly: boolean) => DailyWorkload | undefined
}

type Span = { start: number; end: number }
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end
const clean = (value: string) => value.normalize('NFC').replace(/\s/g, '')
const one = <T>(items: T[]) => items.length === 1 ? items[0] : undefined
// TR1은 확정할 때 기존 학급과 연결하지 않은 새 학급의 id를 공식 ID로 사용한다.
const official = (group: ClassRow) => group.officialId ?? group.id
const key = (pick: MakeupPick) => JSON.stringify([pick.date, pick.className, pick.period, pick.from, pick.to])
const unverified = (reason: string, status: Status = 'unknown'): Availability => ({
  status, reason, teacherStatus: 'unknown', teacher: '교사 확인 필요', roomStatus: 'unknown', room: '교실 확인 필요',
})

// 운영표는 UTC 시각, 기본표는 학교 현지 시각이다. 교시 번호가 달라도 실제 구간이 겹치면 사용 중이다.
function datedLessons({ roster, lessons, references, complete }: AvailabilityDay) {
  if (!complete || !references || !lessons.length) return
  const refs = new Map(references.map(r => [r.lessonId, r]))
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: roster.timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
    year: 'numeric', month: '2-digit', day: '2-digit',
  })
  function minute(instant: string, end = false) {
    // 자정에 끝난 수업도 직전 날짜의 1440분까지다. 운영표는 정수 초 단위다.
    const p = Object.fromEntries(clock.formatToParts(Date.parse(instant) - (end ? 1000 : 0)).map(part => [part.type, part.value]))
    if ([p.year, p.month, p.day].join('-') !== roster.date) return NaN
    return (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) + Number(end)) / 60
  }
  const rows = []
  for (const lesson of lessons) {
    const ref = refs.get(lesson.id)
    if (!ref || ref.version !== lesson.version) return
    const start = minute(lesson.time.startsAt)
    const end = minute(lesson.time.endsAt, true)
    if (!(start < end)) return
    rows.push({ start, end, lesson, groups: ref.groups.map(g => g.id), rooms: ref.rooms.map(r => r.id) })
  }
  return rows
}

// 교실 정원은 동시에 수업할 수 있는 학급 수다. 연달아 쓴 두 수업을 동시 사용으로 세지 않는다.
function full(slot: Span, uses: Span[], capacity: number) {
  const events = uses.flatMap(use => [
    { at: Math.max(slot.start, use.start), delta: 1 }, { at: Math.min(slot.end, use.end), delta: -1 },
  ]).sort((a, b) => a.at - b.at || a.delta - b.delta)
  let count = 0
  return events.some(event => (count += event.delta) >= capacity)
}

type SwapOrigin = { date:string; period:number }
function resolve(pick: MakeupPick, day: AvailabilityDay, dated: ReturnType<typeof datedLessons>, reference?: { excel?: ExcelLookup; swap?: SwapOrigin }) {
  const { roster, members, basis } = day
  const pending=day.pendingCourses??[]
  if(pending.some(p=>sameSlot(pick,p)))return unverified('교과 보강 동의·승인을 기다리는 수업입니다.', 'conflict')
  // 다른 날에 선택해 둔 같은 과목은 지우지 않고 대기 상태로 둔다. 맞교환은 시수 증감이 없다.
  if(!reference?.swap && pendingCourse(pick,pending))return {
    ...unverified('같은 반·과목의 보강 동의·승인 대기 중'), waiting:true,
  }
  const weekday = new Date(pick.date + 'T00:00:00Z').getUTCDay() || 7
  const matches = roster.plans.flatMap(plan => plan.classes
    .filter(c => c.grade + '-' + c.number === pick.className).map(group => ({ plan, group })))
  const match = one(matches)
  if (!match) return unverified(matches.length ? '같은 학급의 기본표가 여러 개입니다.' : '기본표에 해당 학급이 없습니다.')
  const { plan, group } = match
  const slot = one(plan.slots.filter(s => s.day === weekday && s.period === pick.period))
  if (!slot) return unverified('기본표의 교시 시각을 확인할 수 없습니다.')
  // 약칭은 참고안에서만 비교한다. 승인용 교과·수업명은 종전대로 원문과 대조한다.
  const subject = reference ? subjectKey : clean
  // 분담 과목은 출발하는 교시가 명시된 교환에만 그 교시의 수업을 쓴다. 일반 보강은 추정하지 않는다.
  const swap = reference?.swap
  const dayOfOrigin = swap && (new Date(swap.date + 'T00:00:00Z').getUTCDay() || 7)
  const slotOfOrigin = swap && swap.date >= plan.from && swap.date < plan.until &&
    one(plan.slots.filter(s => s.day === dayOfOrigin && s.period === swap.period))
  const target = one(plan.courses.filter(c => c.classId === group.id && subject(c.subject) === subject(pick.to) &&
    (!swap || slotOfOrigin && plan.lessons.some(l => l.slotId === slotOfOrigin.id && l.courseId === c.id))))
  if (!target || !plan.teachers.some(t => t.id === target.teacherId && t.kind === 'person')) {
    return unverified('보강 과목의 담당 교사를 한 명으로 확인할 수 없습니다.')
  }
  const member = members.get(target.teacherId)
  const weekly = roster.plans.flatMap(p => {
    const courses = new Map(p.courses.map(c => [c.id, c]))
    const slots = new Map(p.slots.map(s => [s.id, s]))
    return p.lessons.filter(l => {
      const s = slots.get(l.slotId)!
      return s.day === weekday && overlaps(slot, s)
    }).map(l => ({ plan: p, course: courses.get(l.courseId)!, slotId: l.slotId }))
  })
  const original = one(weekly.filter(r => r.plan === plan && r.course.classId === group.id))
  if (!original || original.slotId !== slot.id || subject(original.course.subject) !== subject(pick.from)) {
    return unverified('기본표와 나이스의 기존 교과·교시를 대조해 주세요.')
  }

  // 공식 학급 ID와 수업명을 함께 대조한다. 다른 학급과의 합반을 통째로 빼지 않는다.
  const records = dated?.filter(l => overlaps(l, slot))
  const concurrent = records?.filter(l => l.lesson.state !== 'cancelled')
  const groupId = official(group)
  const source = concurrent && one(concurrent.filter(l => l.groups.includes(groupId)))
  const current = basis?.termId === plan.termId && !basis.unsupportedFeatures.length ? basis : null
  const blocksOf = (course: Course) => current?.lessons.filter(l => l.courseId === course.id) ?? []
  const matchesName = (course: Course, label: string) =>
    [course.name, course.subject, ...blocksOf(course).map(l => l.label)].some(name => clean(name) === clean(label))
  if (concurrent) {
    if (!source || source.groups.length !== 1 || source.start !== slot.start || source.end !== slot.end ||
        !matchesName(original.course, source.lesson.label)) return unverified('운영표의 기존 수업과 학급·교과·시각을 대조해 주세요.')
    if (day.pendingLessonIds?.has(source.lesson.id)) {
      return unverified('수업 변경 동의·승인을 기다리는 교시입니다.', 'conflict')
    }
    if (source.lesson.state !== 'scheduled' || (day.asOf && day.asOf >= source.lesson.time.startsAt)) {
      return unverified('이미 시작했거나 실시한 수업입니다.', 'conflict')
    }
  }
  // 공개 기간에 포함되더라도 일부 학급만 운영표에 반영됐을 수 있다. 취소가 명시된 경우만 빈 시간으로 본다.
  const groupOf = (l: typeof weekly[number]) => official(l.plan.classes.find(x => x.id === l.course.classId)!)
  const covered = records && weekly.every(l => records.some(row => row.groups.includes(groupOf(l))))
  const others = concurrent?.filter(l => l !== source) ?? []
  const baselineBusy = weekly.some(l => l !== original && l.course.teacherId === target.teacherId)
  const busy = member && others.some(l => l.lesson.teachers.some(t => t.id === member))
  let teacherConflict = busy ? '담당 교사가 다른 수업 중입니다.' :
    baselineBusy && (!covered || !member) ? '기본표에서 담당 교사의 수업이 겹칩니다.' : ''
  let roomConflict = '', blocked = ''
  let missing = !covered ? '이 날짜의 운영표와 교실 배치를 확인해 주세요.'
    : !member ? '담당 교사의 운영표 연결을 확인해 주세요.' : ''
  // 별도 공간을 사용하지 않는 수업은 편성 기준에도 학급과 교사만 연결되어 있어야 한다.
  const locationsKnown = others.every(l => {
    if (l.rooms.length) return true
    const row = one(weekly.filter(w => groupOf(w) === one(l.groups)))
    const id = one(l.lesson.teachers)?.id
    if (!row || !id || members.get(row.course.teacherId) !== id || !matchesName(row.course, l.lesson.label)) return false
    const assignments = blocksOf(row.course)
    return assignments.length > 0 && assignments.every(b => b.resourceIds.length === 2 &&
      b.resourceIds.includes(id) && b.resourceIds.includes(l.groups[0]))
  })
  if (!locationsKnown) missing ||= '같은 시간 다른 수업의 교실 배치를 확인해 주세요.'

  // 이름이 같은 교사나 교실을 연결하지 않는다. 같은 수업의 회차별 사용 자원이 다르면 추정하지 않는다.
  const blocks = blocksOf(target)
  const ids = blocks[0]?.resourceIds ?? []
  const resources = current?.resources.filter(r => ids.includes(r.id)) ?? []
  const aligned = current && member && ids.length && ids.length === resources.length &&
    blocks.every(l => l.resourceIds.length === ids.length && l.resourceIds.every(id => ids.includes(id))) &&
    one(resources.filter(r => r.kind === 'class'))?.id === groupId &&
    one(resources.filter(r => r.kind === 'teacher'))?.id === member
  const rooms = aligned ? resources.filter(r => r.kind === 'room') : []
  const pendingRooms:{id:string;start:number;end:number;rooms:string[]}[]=[]
  if(source && day.pendingReservations?.length){
    const {startsAt,endsAt}=source.lesson.time
    const held=day.pendingReservations.filter(r=>r.start<endsAt&&r.end>startsAt)
    if(member&&held.some(r=>r.teachers.includes(member)))teacherConflict='담당 교사가 같은 시간에 다른 수업 변경을 기다리고 있습니다.'
    const minute=(date:string)=>slot.start+(Date.parse(date)-Date.parse(startsAt))/60000
    for(const r of held)pendingRooms.push({id:r.id,rooms:r.rooms,start:minute(r.start),end:minute(r.end)})
  }
  let teacherUncertain = false, draftConflict = false
  // TA1 교과 보강은 원 담당 한 명의 수업만 바꿀 수 있다. 교환은 각 이동 방향에서 별도로 대조한다.
  if (source && !reference) {
    const originalMember = members.get(original.course.teacherId)
    if (source.lesson.teachers.length > 1) return unverified('공동수업은 교과 보강으로 바꿀 수 없습니다.', 'conflict')
    if (!originalMember || !source.lesson.teachers.length ||
        !plan.teachers.some(t => t.id === original.course.teacherId && t.kind === 'person')) {
      teacherUncertain = true
      missing ||= '기존 수업의 담당 교사와 운영표 연결을 확인해 주세요.'
    } else if (source.lesson.teachers[0].id !== originalMember) {
      return unverified('운영표의 담당 교사가 기존 수업과 달라 교과 보강으로 바꿀 수 없습니다.', 'conflict')
    }
  }
  if (aligned) {
    const period = one(current.slots.filter(s => s.day === weekday && s.startMinute === slot.start &&
      s.endMinute === slot.end && s.periods === 1))
    if (!period) missing ||= '편성 기준의 교시 시각을 확인해 주세요.'
    else if (!blocks.some(b => b.periods === 1 && b.allowedSlotIds.includes(period.id))) blocked = '보강 과목의 허용 교시가 아닙니다.'
    if (period && current.fixed.some(f => f.slotId === period.id &&
        current.lessons.some(l => l.id === f.lessonId && l.courseId === original.course.id))) blocked = '기존 수업이 고정된 교시입니다.'
    if (resources.some(r => r.kind === 'student_group' || r.kind === 'equipment')) missing ||= '수강집단·장비의 사용 조건을 확인해 주세요.'
  }
  // 운영표에 초안 ID가 없어 어떤 판의 고정·불가 조건인지 확정할 수 없는 경우다.
  if (current && day.draftConditions) {
    for (const {slotId,lessonId} of day.draftConditions.fixed) {
      const fixedSlot = current.slots.find(s => s.id === slotId)
      if (fixedSlot?.day !== weekday || !overlaps(slot, {start:fixedSlot.startMinute,end:fixedSlot.endMinute})) continue
      const block = current.lessons.find(l => l.id === lessonId)
      if (block?.courseId === original.course.id || block?.resourceIds.some(id=>id===groupId || id===member || rooms.some(r=>r.id===id))) {
        draftConflict = true
        missing ||= '편성안의 고정 수업 조건을 확인해 주세요.'
        if (member && block.resourceIds.includes(member)) teacherUncertain = true
      }
    }
    for (const item of day.draftConditions.unavailable) {
      if (item.day !== weekday || !overlaps(slot, {start:item.startMinute,end:item.endMinute})) continue
      if (item.resourceId===member) teacherUncertain=true
      if (item.resourceId===member || item.resourceId===groupId || rooms.some(r=>r.id===item.resourceId)) {
        draftConflict = true
        missing ||= '편성안의 수업 불가 시간과 겹칩니다. 적용 판을 확인해 주세요.'
      }
    }
  }
  for (const item of current?.unavailable ?? []) {
    if (item.day !== weekday || !overlaps(slot, { start: item.startMinute, end: item.endMinute })) continue
    if (item.resourceId === member) teacherConflict = '담당 교사의 수업 불가 시간입니다.'
    if (item.resourceId === groupId) blocked = '학급의 수업 불가 시간입니다.'
    if (rooms.some(r => r.id === item.resourceId)) roomConflict = '교실 사용 불가 시간입니다.'
  }
  const capacityKnown = rooms.length > 0 && rooms.every(r => Number.isSafeInteger(r.capacity) && r.capacity > 0)
  if (!capacityKnown) missing ||= '보강 과목의 교실 배정과 동시 사용 한도를 확인해 주세요.'
  const detail = capacityKnown ? (rooms.length>1 ? rooms.length+'개 공간 · ' : '') +
    '동시 사용 한도 '+rooms.map(r=>r.capacity+'학급').join(' / ') : ''
  const excel = reference?.excel?.(pick, roster.plans, slot, original.course, target)
  // 기본표만 사용하는 경우에도 기존 교시·교과가 일치하고 한 명의 교사가 실제로 비어 있어야 한다.
  // 같은 교실의 다른 정규 수업은 취소된 것으로 가정하지 않는다. 회차별 배정이 다르면 보수적으로 센다.
  const weeklyRooms = () => {
    if (!reference || !day.weeklyOnly || source || blocked || teacherConflict || roomConflict || draftConflict ||
        reference.excel && !excel ||
        !reference.swap && original.course.teacherId === target.teacherId ||
        !plan.teachers.some(t => t.id === original.course.teacherId && t.kind === 'person') ||
        weekly.some(w => (!reference.swap || w !== original) && member && members.get(w.course.teacherId) === member) ||
        // 교환은 같은 날 원래 있던 수업을 옮길 수 있으므로 새 보강의 중복 방지와 구분한다.
        !reference.swap && plan.lessons.some(l => l.courseId === target.id && plan.slots.some(s => s.id === l.slotId && s.day === weekday))) return
    if (basis && !current || blocks.length && (!aligned || rooms.length && !capacityKnown)) return
    if (current) {
      const fixed = current.fixed.some(f => current.slots.some(s => s.id === f.slotId && s.day === weekday &&
        overlaps(slot, {start:s.startMinute,end:s.endMinute})) && current.lessons.some(l =>
          l.id === f.lessonId && (l.courseId === original.course.id ||
            l.resourceIds.some(id => id === groupId || id === member || rooms.some(r => r.id === id)))))
      if (fixed) return
    }
    // 엑셀에서 다른 반 수업이 바뀌어도 기본표상 예약은 유지한다. 같은 반·교시에
    // 중복된 공간은 한 번만 세고 변경 수업의 공간을 대조할 수 없으면 보류한다.
    const actual = rooms.length && excel ? excel.others.map(row => ({
      ...row, courses:row.plan.courses.filter(c => c.classId === row.classId && subject(c.subject) === subject(row.subject)),
    })) : []
    if (actual.some(row => !row.courses.length || row.courses.some(c => !blocksOf(c).length))) return
    return rooms.map(room => {
      const usesRoom = (c: Course) => blocksOf(c).some(b => b.resourceIds.includes(room.id))
      const regular = weekly.filter(w => w !== original && usesRoom(w.course))
      const extra = actual.filter(row => row.courses.some(usesRoom) && !regular.some(w =>
        row.plan === w.plan && row.classId === w.course.classId && row.slot.id === w.slotId))
      return { room, uses:[...regular.map(w => w.plan.slots.find(s => s.id === w.slotId)!), ...extra.map(row => row.slot)] }
    })
  }
  return { slot, target, plan, member, source, detail, teacherUncertain, others, rooms, weeklyRooms:weeklyRooms(), teachers:excel?.teachers,
    capacityKnown, covered, teacherConflict, roomConflict, pendingRooms, blocked, missing,
    sameTeacher: source && member ? source.lesson.teachers.some(t => t.id === member) : original.course.teacherId === target.teacherId }
}

type Resolution = ReturnType<typeof resolve>
type Resolved = Exclude<Resolution, Availability>

// 교과 보강 요청에는 운영표·기본표에서 다시 대조한 ID만 넣는다. 이 정보는 모델에 보내지 않는다.
export function replacementInput(day: AvailabilityDay, pick: MakeupPick): CourseReplacement | undefined {
  if (day.roster.date!==pick.date || !day.complete || !day.roster.available) return
  const item=resolve(pick,day,datedLessons(day))
  if ('status' in item || !item.member || !item.source || item.source.lesson.teachers.length!==1 ||
      !item.rooms.length || assess(item,[],false).status!=='available') return
  const lesson=item.source.lesson
  return {
    kind:'replace_course', lessonId:lesson.id, expectedVersion:lesson.version, pick:{...pick},
    courseId:item.target.id, teacherId:item.member, roomIds:item.rooms.map(r=>r.id).sort(),
    reason:`교과 시수 보강 · ${pick.className} ${pick.date} ${pick.period}교시 ${pick.from} → ${pick.to}`,
  }
}

function assess(item: Resolved, peers: Resolved[], uncertain: boolean): Availability {
  const { slot, target, member, source, rooms, capacityKnown, sameTeacher } = item
  let { teacherConflict, roomConflict, missing } = item
  if (peers.some(p => p.target.teacherId === target.teacherId || member && p.member === member)) {
    teacherConflict = '다른 보강 선택과 담당 교사가 겹칩니다.'
  }
  if (uncertain || peers.some(p => !p.source || !p.capacityKnown)) missing ||= '같은 시간에 선택한 다른 보강의 조건을 확인해 주세요.'
  const others = item.others.filter(l => !peers.some(p => p.source === l))
  if (source && capacityKnown) for (const room of rooms) {
    const uses = others.filter(l => l.rooms.includes(room.id))
    const reserved = peers.filter(p => p.rooms.some(r => r.id === room.id)).map(p => p.slot)
    // 같은 수업이 같은 공간에서 교사만 바뀌는 경우 예약을 중복 계산하지 않는다.
    const pending=item.pendingRooms.filter(r=>r.rooms.includes(room.id)&&!uses.some(l=>l.lesson.id===r.id))
    if (full(slot, [...uses, ...reserved, ...pending], room.capacity)) roomConflict ||= '교실 동시 사용 한도에 도달했습니다.'
  }
  const conflict = item.blocked || teacherConflict || roomConflict
  const teacherStatus = teacherConflict ? 'conflict' : item.covered && member && !uncertain && !item.teacherUncertain ? 'available' : 'unknown'
  const roomStatus = roomConflict ? 'conflict' : source && capacityKnown && !missing ? 'available' : 'unknown'
  return {
    status: conflict ? 'conflict' : missing ? 'unknown' : 'available', reason: conflict || missing,
    teacherStatus, roomStatus, detail:item.detail,
    teacher: teacherConflict ? '교사 시간 충돌' : item.teacherUncertain ? '교사 확인 필요' : (teacherStatus === 'unknown' ? '기본표상 ' : '') + (sameTeacher ? '기존 교사 담당' : '교사 공강'),
    room: roomConflict ? '교실 사용 충돌' : roomStatus === 'available' ? '교실 사용 가능' : '교실 확인 필요',
  }
}

// 날짜별 원자료만 재사용한다. 선택이 바뀔 때마다 동시 사용량을 다시 계산한다.
function createLookup(days: AvailabilitySource, excel?: ExcelAllocation, report?: HoursReport) {
  const dated = new Map<string, ReturnType<typeof datedLessons>>()
  const cache = new Map<string, Resolution>()
  const reference = { excel: excel && excelLookup(excel, report) }
  return function lookup(pick: MakeupPick, weekly = false, swap?: SwapOrigin) {
    const day = days.get(pick.date)
    if (!day) return unverified('이 날짜의 교사·교실을 조회해 주세요.')
    const { roster } = day
    if (!roster.available || roster.date !== pick.date || !roster.plans.length ||
        roster.plans.some(p => pick.date < p.from || pick.date >= p.until)) return unverified('이 날짜의 확정 기본표가 없습니다.')
    const id = (swap ? `swap/${swap.date}/${swap.period}/` : weekly ? 'weekly/' : '') + key(pick)
    if (!dated.has(pick.date)) dated.set(pick.date, datedLessons(day))
    if (!cache.has(id)) cache.set(id, resolve(pick, day, dated.get(pick.date), weekly ? {...reference,swap} : undefined))
    return cache.get(id)!
  }
}

// 방향별로 도착 교시의 기존 수업 하나만 비운다. 두 구간이 서로 겹치는지는 양쪽을 대조할 때 다시 확인한다.
export function createSwapLookup(days: AvailabilitySource, report: HoursReport, excel?: ExcelAllocation) {
  const lookup = createLookup(days, excel, report)
  return (pick: MakeupPick, origin: SwapOrigin) => {
    const item = lookup(pick, true, origin)
    if ('status' in item) return item
    const review = assess(item, [], false)
    const weeklyFull = item.weeklyRooms?.some(({room,uses}) => full(item.slot, uses, room.capacity))
    return { item, review, weeklyFull }
  }
}

export function createAvailability(days: AvailabilitySource, excel?: ExcelAllocation, report?: HoursReport): AvailabilityCheck {
  const lookup = createLookup(days, excel, report)
  const check: AvailabilityCheck = (pick, selected = []) => {
    try {
      const item = lookup(pick)
      if ('status' in item) return item
      const peers: Resolved[] = []
      let uncertain = false
      for (const other of selected) {
        if (other.date !== pick.date || key(other) === key(pick)) continue
        const peer = lookup(other)
        if ('status' in peer) { uncertain = true; continue }
        if (!overlaps(item.slot, peer.slot)) continue
        if (other.className === pick.className) return unverified('선택한 다른 보강과 학급 시간이 겹칩니다.', 'conflict')
        peers.push(peer)
      }
      return assess(item, peers, uncertain)
    } catch {
      return unverified('교사·교실 자료를 다시 확인해 주세요.')
    }
  }
  const teacherNumbers = new Map<string, number>()
  function numberOf(id: string) {
    if (!teacherNumbers.has(id)) teacherNumbers.set(id, teacherNumbers.size + 1)
    return teacherNumbers.get(id)!
  }
  check.assignee = (pick, weekly) => {
    const item = lookup(pick, weekly)
    if ('status' in item) return
    return numberOf(item.member ? 'member/' + item.member : 'teacher/' + item.target.teacherId)
  }
  // 수업을 받는 쪽뿐 아니라 같은 날 다른 교시를 넘긴 쪽도 함께 센다.
  // 운영 자료와 주간표의 교사 키를 섞거나 조회 누락을 공강으로 세지 않는다.
  const loads = new Map<string, number | undefined>()
  const weeklyShifts = new Map<Resolved, DailyWorkload | undefined>()
  check.dailyWorkload = (pick, weekly) => {
    const item = lookup(pick, weekly)
    if ('status' in item) return
    const {date, className, period, from} = pick
    if (weekly) {
      if (weeklyShifts.has(item)) return weeklyShifts.get(item)
      const base = weeklyAssignment(days,date,className,period,from)
      const shift = base && base.plan===item.plan.id ?
        {from:numberOf('teacher/' + base.id), to:numberOf('teacher/' + item.target.teacherId),
          hours:base.counts.get(item.target.teacherId) ?? 0} : undefined
      weeklyShifts.set(item,shift)
      return shift
    }
    const before = item.source && one(item.source.lesson.teachers)
    if (!before || !item.member) return
    const to = numberOf('member/' + item.member), key = date + '/' + to
    if (!loads.has(key)) loads.set(key,dailyLoad(days,date,item.member))
    const hours = loads.get(key)
    if (hours !== undefined) return {from:numberOf('member/' + before.id),to,hours}
  }
  const future = new Map<string, boolean>()
  check.weekly = (pick, selected) => {
    try {
      const day = days.get(pick.date)
      if (!day?.weeklyOnly || day.complete || day.lessons.length || day.references?.length !== 0 || !day.asOf) return false
      if (!future.has(pick.date)) future.set(pick.date, pick.date > timetableLocalDate(day.asOf, day.roster.timeZone))
      if (!future.get(pick.date)) return false
      const item = lookup(pick, true)
      if ('status' in item || !item.weeklyRooms) return false
      const peers: Resolved[] = []
      for (const other of selected) {
        if (pick.date !== other.date) continue
        if (pick.className === other.className && subjectKey(pick.to) === subjectKey(other.to)) return false
        const peer = lookup(other, true)
        if ('status' in peer || !peer.weeklyRooms) return false
        if (!overlaps(item.slot, peer.slot)) continue
        if (pick.className === other.className || item.target.teacherId === peer.target.teacherId ||
            item.member && item.member === peer.member) return false
        peers.push(peer)
      }
      return item.weeklyRooms.every(({room,uses}) => {
        const reserved = peers.filter(p => p.rooms.some(r => r.id === room.id)).map(p => p.slot)
        return !full(item.slot, [...uses, ...reserved], room.capacity)
      })
    } catch { return false }
  }
  // 교사명은 별도 조회로만 표시하고 보강 교시·CSV·AI 요청에는 넣지 않는다.
  if (excel) check.excel = pick => {
    if (!check.weekly?.(pick, [])) return
    const item = lookup(pick, true)
    return 'status' in item ? undefined : item.teachers
  }
  return check
}
