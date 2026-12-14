// '1시 30분부터 2시간'에서 시각을 먼저 빼고, 남은 구절의 소요 시간만 해석한다.
const durationPattern = /(?:^|\s|(?<=부터))(?:(\d{1,2}|한|두|세|네)\s*시간(?:\s*(반|\d{1,2}\s*분))?|(\d{1,4})\s*분)(?:\s*동안)?(?=\s|$)/g
const spokenHours: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4 }
type DurationResult = { text: string; minutes?: number } | { error: string }

export function calendarDuration(raw: string, reply = false): DurationResult {
  const matches = [...raw.matchAll(durationPattern)]
  const match = matches[0]
  const text = match ? raw.replace(match[0], ' ').trim() : raw
  if (matches.length > 1 || /(?:\d|(?:^|\s)[한두세네])\s*시간|\d+\s*분/.test(text))
    return { error: '소요 시간은 한 번만 적어 주세요. 예: 오후 1시부터 2시간 30분' }
  if (!match) return { text }
  if (match[3]) {
    // '오후 1시 30분 30분'처럼 분이 겹치면 '부터'나 '동안' 없이 임의로 계산하지 않는다.
    if ((!reply && !/부터\s*$/.test(raw.slice(0, match.index)) && !match[0].endsWith('동안')) || !Number(match[3]))
      return { error: '시작 시각과 소요 시간을 구분해 주세요. 예: 오후 1시부터 30분' }
    return { text, minutes: Number(match[3]) }
  }
  const hours = spokenHours[match[1]] ?? Number(match[1])
  const minutes = match[2] === '반' ? 30 : Number(match[2]?.match(/\d+/)?.[0] ?? 0)
  if (!hours || hours > 23 || minutes > 59)
    return { error: '소요 시간을 확인해 주세요. 예: 1시간 30분' }
  return { text, minutes: hours * 60 + minutes }
}

export function endAfter(start: string, minutes: number): string | null {
  const [hour, minute] = start.split(':').map(Number)
  const end = hour * 60 + minute + minutes
  if (end >= 24 * 60) return null
  return String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0')
}
