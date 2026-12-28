import { useMemo, type RefObject } from 'react'
import { Glyph } from '../design/Symbol'
import { HANDOVER_MANUAL_SECTIONS } from './handover-manual'

// 저장 원문은 건드리지 않고, 브라우저의 textarea와 같은 줄바꿈 기준으로 커서 위치만 계산한다.
function outline(value: string) {
  if (typeof value !== 'string' || !value.includes(HANDOVER_MANUAL_SECTIONS[0])) return []
  const body = value.replace(/\r\n?/g, '\n')
  const sections: { title: string; start: number; end: number }[] = []
  let start = 0
  for (const line of body.split('\n')) {
    const title = HANDOVER_MANUAL_SECTIONS.find(section => section === line.trim())
    if (title) {
      // 중복되거나 순서가 바뀐 제목은 다음 입력 위치를 확정할 수 없다.
      if (title !== HANDOVER_MANUAL_SECTIONS[sections.length]) return []
      sections.push({ title, start, end: start + line.length })
    }
    start += line.length + 1
  }
  if (sections.length !== HANDOVER_MANUAL_SECTIONS.length) return []
  return sections.map(({ title, end }, i) => {
    const until = sections[i + 1]?.start ?? body.length + 1
    const firstLine = end + 1
    const filled = Boolean(body.slice(firstLine, until).trim())
    return { title, filled, position: firstLine < until ? firstLine : end }
  })
}

export function ManualOutline({ body, editor }: { body: string; editor: RefObject<HTMLTextAreaElement> }) {
  const sections = useMemo(() => outline(body), [body])
  if (!sections.length) return null
  function jump(position: number) {
    const input = editor.current
    if (!input || input.matches(':disabled')) return
    input.setSelectionRange(position, position)
    input.focus()
    input.scrollIntoView({ block: 'center' })
  }
  return <div className="manual-outline" role="group" aria-label="인수인계 항목 바로가기">
    <div className="manual-outline-heading">
      <strong>인수인계 항목</strong>
      <span>{sections.filter(item => item.filled).length} / {sections.length} 입력</span>
    </div>
    <div className="manual-outline-links">
      {sections.map(({ title, filled, position }, index) => (
        <button type="button" key={title} data-filled={filled} onClick={() => jump(position)}
          aria-label={title + (filled ? ' · 입력 있음' : ' · 비어 있음')}>
          <span aria-hidden="true">{filled ? <Glyph name="check" /> : index + 1}</span>{title}
        </button>
      ))}
    </div>
  </div>
}
