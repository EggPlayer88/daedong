// 시간표 전용 위임은 학교 관리자나 일반 업무 참여 허용과 별개다.
export function parseTimetableManager(value, profile, userId) {
  if (!profile || profile.id !== userId || profile.role !== 'teacher' || profile.is_active !== true) return null
  if (!value || value.contract !== 'workhub.timetable-manager.v1' || value.allowed !== true || value.userId !== userId) return null
  if (Object.keys(value).sort().join(',') !== 'allowed,contract,memberId,revision,schoolId,userId') return null
  if (![userId,value.schoolId,value.memberId].every(id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id))) return null
  if (!Number.isSafeInteger(value.revision) || value.revision < 1) return null
  return { ...value }
}

export const hasTimetableManager = (profile, value) => Boolean(parseTimetableManager(value, profile, profile?.id))
