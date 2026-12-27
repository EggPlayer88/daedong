import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const targets = read('../../apps/main/api/neis/_assets/class-targets-2026.json').rows
const range = n => Array.from({ length: n }, (_, i) => i + 1)
const all = range(9), A = [1, 2, 3], B = [4, 5, 6], C = [7, 8, 9]
const lengths = [6, 7, 6, 7, 6], starts = [525, 580, 635, 690, 785, 840, 895]
const subjects = [
  '', '국어', '사회', '역사', '도덕', '수학', '디지털 리터러시', '정보', '기술·가정', '과학', '체육', '스포츠',
  '음악', '미술', '진로와 직업', '영어', '보건', '한문', '국어(주제)', '사회(주제)', '도덕(주제)', '수학(주제)',
  '과학(주제)', '진로탐색', '영어(원어민)', '창체', '한문(주제)',
]
const times = (day, period, count = 1) => ({ day, startMinute: starts[period - 1], endMinute: starts[period + count - 2] + 45 })
const sid = (d, p, k = 1) => 'd' + d + 'p' + p + (k === 2 ? 'b' : '')
const subjectOf = name => name.endsWith('(주제)') ? '주제선택' : name === '영어(원어민)' ? '영어' : name

// 교원 22명의 학급별 주당 시수만 대조한다. 기존 시간표의 배정 결과는 입력에 포함하지 않는다.
function checkLoads(lessons) {
  const { courses } = read('../fixtures/teacher-roster/nine-classes.json').plan
  const teachers = [21, 10, 6, 16, 18, 17, 13, 2, 7, 5, 8, 3, 19, 11, 14, 9, 12, 15, 20, 22, 4, 1]
  for (const [i, t] of teachers.entries()) for (const c of all) {
    const expected = courses.filter(x => x.teacherId === 'teacher_' + (i + 1) && x.classId === 'class_' + c)
      .reduce((n, x) => n + x.weeklyHours, 0)
    const actual = lessons.filter(l => l.resourceIds.includes('t' + t) && l.resourceIds.includes('c' + c))
      .reduce((n, l) => n + l.periods, 0)
    assert.equal(actual, expected, '교사 ' + t + ' 학급 ' + c)
  }
}

// 3개 학년 × 3개 학급 × 주 32교시, 원어민 교사 한 명을 공유하는 합성 학교.
export function school(mode = 'roster') {
  assert.ok(['base', 'tight', 'art', 'roster', 'conflict'].includes(mode))
  const roster = mode === 'roster'
  const homerooms = roster ? [7, 17, 4, 15, 5, 2, 11, 9, 12] : [7, 4, 13, 8, 5, 15, 1, 9, 12]
  if (mode === 'conflict') homerooms[5] = 18 // 목요일 7교시 창체와 담임의 불가 시간 충돌
  const home = homerooms.map(t => 't' + t)
  const resources = [], slots = [], lessons = [], fixed = [], preferences = [], unavailable = []
  const add = (id, kind, label) => resources.push({ id, kind, label, capacity: 1 })
  for (const c of all) add('c' + c, 'class', Math.ceil(c / 3) + '-' + ((c - 1) % 3 + 1))
  for (const i of range(22)) add('t' + i, 'teacher', '교사 ' + String(i).padStart(2, '0'))
  add('native', 'teacher', '원어민')
  const rooms = { it: '정보실', art: '미술실', music: '음악실', tech: '기술실', science: '과학실', gym: '체육관', field: '운동장' }
  for (const [id, label] of Object.entries(rooms)) add(id, 'room', label)
  for (const d of range(5)) for (const p of range(lengths[d - 1])) {
    for (const k of p < lengths[d - 1] ? [1, 2] : [1]) {
      slots.push({ id: sid(d, p, k), label: p + (k === 2 ? '~' + (p + 1) : '') + '교시', periods: k, ...times(d, p, k) })
    }
  }
  function exclude(t, d, first, last) {
    unavailable.push({ resourceId: 't' + t, ...times(d, first, last - first + 1) })
  }
  for (const d of [1, 3, 4]) exclude(3, d, 1, 4)
  for (const d of [2, 4]) exclude(18, d, 6, 7)
  if (mode !== 'base') {
    for (const row of [[1,2,1,2], [5,5,5,6], [8,1,5,6], [13,3,1,2], [14,5,1,2], [20,2,4,5]]) exclude(...row)
  }

  const electives = new Set(['d1p6', 'd2p6', 'd2p7', 'd3p5', 'd3p6'])
  if (!roster) electives.add('d1p5')
  const regular = (c, d, p) => !(d === 4 && p === 7) && !(c <= 3 && electives.has(sid(d, p)))
    && !(B.includes(c) && d === 4 && p === c - 2)
  function allowed(s, t, c, d, p, k) {
    if (s === 25) return d === 4 && p === 7
    if (s === 7) return d === 4 && p === c - 2
    if (roster && [18, 20, 22].includes(s)) return d === 3 && p >= 5
    if (roster && [19, 21, 26].includes(s)) return d === 1 && p === 6 || d === 2 && p >= 6
    if (!roster && s >= 18 && s <= 23) return electives.has(sid(d, p))
    return range(k).every(x => regular(c, d, p + x - 1)) && (s !== 24 || d <= 3)
      && (t !== 16 || p <= 3) && (t !== 22 || p <= 4)
  }
  const counts = new Map(), loads = new Map()
  const subjectRooms = { 6: 'it', 7: 'it', 8: 'tech', 10: 'gym', 11: 'field', 12: 'music', 13: 'art' }
  function teach(t, s, classes, hours) {
    for (const c of classes) {
      const block = (s === 8 && c >= 4) || (s === 9 && c >= 7) || ((mode === 'art' || roster) && s === 13)
      for (let j = 0; j < hours;) {
        const k = j === 0 && block ? 2 : 1
        const courseId = 'g' + c + 's' + (s === 24 ? 15 : s)
        counts.set(courseId, (counts.get(courseId) ?? 0) + 1)
        const id = 'L' + c + '_' + String(s).padStart(2, '0') + '_' + counts.get(courseId)
        const resourceIds = ['c' + c, t === 'home' ? home[c - 1] : 't' + t]
        if (s === 24) resourceIds.push('native')
        if (subjectRooms[s]) resourceIds.push(subjectRooms[s])
        if (s === 9 && (mode !== 'base' || j === 0 && (t !== 13 || c >= 4))) resourceIds.push('science')
        const allowedSlotIds = []
        for (const d of range(5)) for (const p of range(lengths[d - 1] - k + 1)) {
          if (!allowed(s, t, c, d, p, k)) continue
          const slotId = sid(d, p, k)
          allowedSlotIds.push(slotId)
          // 점심을 넘는 연속 수업도 가능하며 2~3교시를 우선한다.
          if (k === 2 && p !== 2) preferences.push({ lessonId: id, slotId, weight: p === 4 ? 8 : 1 })
        }
        if (s === 7 || s === 25) fixed.push({ lessonId: id, slotId: allowedSlotIds[0] })
        lessons.push({ id, label: subjects[s], courseId, periods: k, resourceIds, allowedSlotIds })
        loads.set(courseId, (loads.get(courseId) ?? 0) + k)
        j += k
      }
    }
  }
  // 담당 교사 번호, 교과 번호, 대상 학급, 반별 시수. 영어·원어민은 하나의 강좌에 합산한다.
  for (const row of [
    [1,1,[3,...C],4], [2,1,[1,2],4], [2,1,B,3], [3,1,B,1],
    [3,18,roster ? [1,3] : A,1], ...(roster ? [[3,26,A,1]] : []), [3,17,B,1],
    [4,2,[...A,...C],2], [4,19,A,1], [5,3,B,3], [5,3,C,2], [6,4,A,1], [6,4,C,2], [6,20,roster ? [2,3] : A,1],
    [7,5,A,4], [7,21,A,1], [8,5,B,4], [8,5,C,1], [9,5,C,3], [9,6,A,2], [10,7,B,1],
    [11,8,B,4], [11,8,C,2], [12,9,A,1], [12,9,C,4], [13,9,A,1], [13,9,B,3], [13,22,roster ? [1,2] : A,1],
    [14,10,[...A,6],1], [14,10,C,3], [15,10,[...A,6],2], [15,10,[4,5],3], [16,11,all,1],
    [17,12,[...A,...B],1], [17,12,C,2], [18,13,[...A,...B],2], [19,14,B,1], [19,23,A,1],
    [20,15,[2,3,...B],2], [20,24,[2,3,...B],1], [21,15,[1],2], [21,15,C,3], [21,24,[1,...C],1],
    [22,16,C,1], ['home',25,all,1],
  ]) teach(...row)
  const courseLoads = [...loads].map(([courseId, periods]) => ({ courseId, periods }))
  for (const c of all) {
    const actual = {}
    for (const lesson of lessons.filter(l => l.resourceIds.includes('c' + c))) {
      const subject = subjectOf(lesson.label)
      actual[subject] = (actual[subject] ?? 0) + lesson.periods
    }
    const target = Object.fromEntries(targets.filter(r => r.grade === Math.ceil(c / 3) && r.weekly > 0).map(r => [r.subject, r.weekly]))
    assert.deepEqual(actual, { ...target, 스포츠: 1, 창체: 1 })
  }
  if (roster) checkLoads(lessons)
  const basis = {
    schemaVersion: 1, id: 'dd-synthetic-' + mode, schoolId: 'simulation', termId: 'y2026-s2', revision: 1,
    schoolLevel: 'middle', unsupportedFeatures: [], slots, resources, lessons, fixed, preferences, unavailable, courseLoads,
  }
  basis.sourceFingerprint = createHash('sha256').update(JSON.stringify(basis)).digest('hex')
  return { basis, home, targets, mode }
}

// 배정기의 내부 점유표 대신 원래 수업과 제출된 위치에서 다시 센다.
function inspect({ basis, home, targets, mode }, placements) {
  const slots = new Map(basis.slots.map(s => [s.id, s]))
  const resources = new Map(basis.resources.map(r => [r.id, r]))
  const selected = new Map(placements.map(p => [p.lessonId, p.slotId]))
  assert.equal(placements.length, basis.lessons.length)
  assert.equal(selected.size, placements.length, '수업 중복')
  for (const f of basis.fixed) assert.equal(selected.get(f.lessonId), f.slotId, '고정 수업 변경 ' + f.lessonId)
  const minutes = new Map(), periods = new Map(), weekly = new Map(), daily = new Map()
  const loads = new Map(), blocks = new Map(), native = new Map(), cells = new Map()
  const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n)
  const roster = mode === 'roster'
  for (const lesson of basis.lessons) {
    const { id, label, resourceIds: ids, periods: count } = lesson
    const slot = slots.get(selected.get(id))
    assert.ok(slot && lesson.allowedSlotIds.includes(slot.id) && slot.periods === count, '허용 교시 위반 ' + id)
    const d = slot.day, p = starts.indexOf(slot.startMinute) + 1, last = p + count - 1
    assert.ok(p > 0 && last <= lengths[d - 1] && slot.endMinute === starts[last - 1] + 45, '교시 경계 ' + id)
    const group = ids.filter(t => resources.get(t).kind === 'class')
    assert.equal(group.length, 1)
    const c = Number(group[0].slice(1)), subject = subjectOf(label), topic = subject === '주제선택'
    const teachers = ids.filter(t => resources.get(t).kind === 'teacher')
    const joint = label === '영어(원어민)'
    assert.equal(teachers.length, joint ? 2 : 1, '협력 수업 교사 수')
    assert.equal(teachers.includes('native'), joint)
    if (subject === '영어') assert.ok(teachers.includes(c === 1 || c >= 7 ? 't21' : 't20'), '영어 담당')
    if (joint) { assert.ok(d <= 3, '원어민 요일'); add(native, c, count) }
    if (label === '창체') assert.ok(d === 4 && p === 7 && teachers[0] === home[c - 1], '창체 담임')
    if (label === '정보') assert.ok(d === 4 && p === c - 2, '정보 시간')
    if (teachers.includes('t16')) assert.ok(p <= 3, '스포츠 시간')
    if (teachers.includes('t22')) assert.ok(p <= 4, '보건 시간')
    const room = { 정보: 'it', '디지털 리터러시': 'it', '기술·가정': 'tech', 체육: 'gym', 스포츠: 'field', 음악: 'music', 미술: 'art' }[label]
    if (room) assert.ok(ids.includes(room), '특별실 누락 ' + id)
    if (label === '과학' && mode !== 'base') assert.ok(ids.includes('science'))
    if (roster && topic) assert.equal(['국어(주제)', '도덕(주제)', '과학(주제)'].includes(label), d === 3, '선택 순환')
    for (let j = p; j <= last; j++) {
      const rotation = c <= 3 && (d === 1 && j >= (roster ? 6 : 5) || d === 2 && j >= 6 || d === 3 && j >= 5)
      assert.equal(topic || !roster && label === '진로탐색', rotation, '선택 시간')
      cells.set([c, d, j].join('/'), subject)
    }
    if (count === 2) add(blocks, c + '/' + label, 1)
    add(loads, lesson.courseId, count)
    add(weekly, c + '/' + subject, count)
    add(daily, [c, subject, d].join('/'), count)
    for (const resourceId of ids) {
      const key = resourceId + '/' + d
      assert.ok(!basis.unavailable.some(u => u.resourceId === resourceId && u.day === d
        && u.startMinute < slot.endMinute && slot.startMinute < u.endMinute), '불가 시간 침범 ' + key)
      if (!minutes.has(key)) minutes.set(key, new Uint8Array(1440))
      const occupancy = minutes.get(key)
      for (let t = slot.startMinute; t < slot.endMinute; t++) {
        if (++occupancy[t] > resources.get(resourceId).capacity) assert.fail('동시 점유 초과 ' + key)
      }
      if (!periods.has(key)) periods.set(key, new Set())
      for (let j = p; j <= last; j++) periods.get(key).add(j)
    }
  }
  assert.deepEqual(loads, new Map(basis.courseLoads.map(x => [x.courseId, x.periods])), '강좌별 시수')
  assert.equal(cells.size, 288)
  for (const c of all) {
    for (const d of range(5)) assert.equal(periods.get('c' + c + '/' + d)?.size, lengths[d - 1], '학급 빈칸')
    const curriculum = targets.filter(t => t.grade === Math.ceil(c / 3))
    for (const t of [...curriculum, {subject: '창체', weekly: 1}, {subject: '스포츠', weekly: 1}]) {
      const key = c + '/' + t.subject
      assert.equal(weekly.get(key) ?? 0, t.weekly, '주당 시수 ' + key)
      weekly.delete(key)
    }
    assert.equal(native.get(c), 1, '학급별 원어민 수업')
    for (const [name, required] of [['기술·가정', c >= 4], ['과학', c >= 7], ['미술', (mode === 'art' || roster) && c <= 6]]) {
      const key = c + '/' + name
      assert.equal(blocks.get(key) ?? 0, Number(required), '필수 연속 블록 ' + key)
      blocks.delete(key)
    }
  }
  assert.equal(weekly.size + blocks.size, 0, '미등록 교과·블록')
  const teacherRuns = []
  let maxConsecutive = 0, maxDaily = 0, gaps = 0, runs = 0, maxGaps = 0
  for (const teacher of basis.resources.filter(r => r.kind === 'teacher')) {
    let personal = 0, longDays = 0, morningRuns = 0
    for (const d of range(5)) {
      const day = periods.get(teacher.id + '/' + d)
      if (!day) continue
      maxDaily = Math.max(maxDaily, day.size)
      personal += Math.max(...day) - Math.min(...day) + 1 - day.size
      let run = 0, peak = 0
      for (const p of range(lengths[d - 1])) {
        run = day.has(p) ? run + 1 : 0
        peak = Math.max(peak, run)
      }
      // 합성 학교는 4교시 뒤 점심이다. 2~5교시 연속은 하루 연속 수업에만 포함한다.
      if (peak >= 4) { runs++; longDays++ }
      if ([1, 2, 3, 4].every(p => day.has(p))) morningRuns++
      maxConsecutive = Math.max(maxConsecutive, peak)
    }
    if (longDays) teacherRuns.push({ id: teacher.id, runs: longDays, morningRuns })
    gaps += personal
    maxGaps = Math.max(maxGaps, personal)
  }
  const values = [...daily.values()]
  const stats = { triples: values.filter(n => n >= 3).length, duplicateDays: values.filter(n => n >= 2).length, maxConsecutive, maxDaily, gaps }
  return { stats, runs, teacherRuns, maxGaps, cells, daily }
}

export function audit(data, placements) {
  return inspect(data, placements).stats
}

// 수업 ID나 교사가 달라져도 학생이 보는 과목과 요일이 같으면 차이에 넣지 않는다.
export function auditCandidates(data, candidates) {
  assert.equal(candidates.length, 3)
  const schedules = candidates.map(candidate => {
    const result = inspect(data, candidate.placements)
    const { stats, maxGaps, runs, teacherRuns } = result
    assert.equal(stats.triples, 0, '교과별 하루 3교시 이상 몰림')
    assert.equal(candidate.triples, stats.triples)
    assert.equal(candidate.longest, stats.maxConsecutive)
    assert.equal(candidate.gaps, stats.gaps)
    assert.equal(candidate.maxGaps, maxGaps)
    assert.equal(candidate.runs, runs)
    assert.equal(candidate.morningRuns, teacherRuns.reduce((n, t) => n + t.morningRuns, 0), '오전 1~4교시 연속 수업일')
    assert.equal(candidate.maxRuns, Math.max(0, ...teacherRuns.map(t => t.runs)), '개인 최다 4연속 일수')
    assert.equal(candidate.frequentTeachers, teacherRuns.filter(t => t.runs >= 3).length, '주 3일 이상 4연속 교사 수')
    const byTeacher = (a, b) => a.id.localeCompare(b.id)
    assert.deepEqual([...candidate.teacherRuns].sort(byTeacher), teacherRuns.sort(byTeacher), '교사별 4연속 및 오전 연속 수업일')
    return result
  })
  const differences = []
  for (const [left, right] of [[0, 1], [0, 2], [1, 2]]) {
    const a = schedules[left], b = schedules[right]
    const changed = Array(9).fill(0)
    for (const [key, subject] of a.cells) {
      if (subject !== b.cells.get(key)) changed[Number(key.split('/')[0]) - 1]++
    }
    let movedDays = 0
    for (const [key, count] of a.daily) movedDays += Math.max(0, count - (b.daily.get(key) ?? 0))
    const count = changed.reduce((n, v) => n + v, 0)
    assert.ok(count >= 58 && Math.min(...changed) >= 4 && movedDays >= 29,
      '과목 교체 ' + changed.join('/') + '칸, 요일 이동 ' + movedDays + '교시')
    differences.push({ count, movedDays })
  }
  return differences
}
