// 3개 학년 × 3학급, 6·7·6·7·6교시. 실험실과 원어민은 전 학년이 공유한다.
export function syntheticBrowserWeek() {
  const resources = [], slots = [], lessons = [], courseLoads = [], fixed = [], preferences = []
  const add = (kind, id, label) => resources.push({ id, label, kind, capacity: 1 })
  for (let t = 0; t < 22; t++) add('teacher', 't' + t, '교사 ' + (t + 1))
  add('room', 'lab', '공용 실험실')
  for (const [d, length] of [6, 7, 6, 7, 6].entries()) for (let p = 0; p < length; p++) {
    const startMinute = 540 + p * 55 + (p >= 4 ? 45 : 0)
    slots.push({ id: 's' + slots.length, day: d + 1, label: (p + 1) + '교시', startMinute, endMinute: startMinute + 45, periods: 1 })
  }
  const subjects = ['국어', '수학', '역사', '과학', '체육', '미술', '기술', '영어']
  for (let c = 0; c < 9; c++) {
    const grade = Math.floor(c / 3), group = 'c' + c
    add('class', group, (grade + 1) + '학년 ' + (c % 3 + 1) + '반')
    for (let k = 0; k < subjects.length; k++) courseLoads.push({ courseId: group + 'k' + k, periods: 4 })
    for (let i = 0; i < slots.length; i++) {
      const k = (i + 2 * (c % 3)) % subjects.length, courseId = group + 'k' + k
      const lessonId = courseId + 'n' + Math.floor(i / 8)
      const resourceIds = [group, 't' + ((grade * 7 + k) % 21)]
      if (Math.floor(i / 8) === grade && k === 3) resourceIds.push('lab')
      if (Math.floor(i / 8) === grade && k === 7) resourceIds.push('t21')
      lessons.push({ id: lessonId, label: subjects[k], courseId, periods: 1, resourceIds, allowedSlotIds: slots.map(s => s.id) })
      if (!i) fixed.push({ lessonId, slotId: 's0' })
      if (k === 1) preferences.push({ lessonId, slotId: 's31', weight: 3 })
    }
  }
  return { schemaVersion: 1, id: 'synthetic-week', revision: 1, schoolId: 'sample', termId: 'term1',
    sourceFingerprint: 'a'.repeat(64), schoolLevel: 'middle', unsupportedFeatures: [],
    resources, slots, lessons, courseLoads, fixed, preferences,
    unavailable: [{ resourceId: 't21', day: 1, startMinute: 540, endMinute: 585 }] }
}

// 국어·영어는 4회로 두고 다른 여섯 강좌에 2~5회를 돌아가며 배분한다.
// 9학급 모두 32차시를 유지하며, 과학 실험과 원어민 협력 수업은 각각 한 번만 남긴다.
export function mixedBrowserWeek(rotation) {
  const weekly = [5, 3, 5, 5, 2, 4]
  if (!Number.isInteger(rotation) || rotation < 0 || rotation >= weekly.length) throw new Error('주간 시수 순서를 확인해 주세요.')
  const b = syntheticBrowserWeek(), lessons = [], preferences = []
  for (const course of b.courseLoads) {
    const subject = Number(course.courseId.split('k')[1])
    if (subject > 0 && subject < 7) course.periods = weekly[(subject - 1 + rotation) % weekly.length]
    const entries = b.lessons.filter(l => l.courseId === course.courseId)
    const lab = Math.min(entries.findIndex(l => l.resourceIds.includes('lab')), course.periods - 1)
    for (let n = 0; n < course.periods; n++) {
      const lesson = structuredClone(entries[n] ?? entries[0])
      lesson.id = course.courseId + 'n' + n
      lesson.resourceIds = lesson.resourceIds.filter(id => id !== 'lab')
      if (n === lab) lesson.resourceIds.push('lab')
      lessons.push(lesson)
      if (subject === 1) preferences.push({ lessonId: lesson.id, slotId: 's31', weight: 3 })
    }
  }
  return { ...b, id: 'synthetic-mixed-' + rotation, lessons, preferences }
}
