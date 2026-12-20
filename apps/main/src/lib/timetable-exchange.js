// 전용 입구에서는 교환 허용만 받는다. 관리 위임이나 일반 업무실 참여로 해석하지 않는다.
export function parseTimetableExchange(value, profile, userId) {
  if (!profile || profile.id !== userId || profile.role !== 'teacher' || profile.is_active !== true) return null
  if (!value || value.contract !== 'workhub.timetable-exchange.v1' || value.allowed !== true || value.userId !== userId) return null
  if (Object.keys(value).sort().join(',') !== 'allowed,contract,memberId,schoolId,userId') return null
  if (![userId, value.schoolId, value.memberId].every(id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id))) return null
  return { ...value }
}
