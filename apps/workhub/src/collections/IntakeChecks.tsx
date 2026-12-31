import type { MouseEvent, ReactNode } from 'react'

interface Checks {
  title: string
  dueDate: string
  date: string
  targetsValid: boolean
  pendingFile: boolean
  issue: string
  missingRows: number
}

// 화면에서 실제로 막힌 항목만 추려 해당 입력으로 바로 이동한다.
export function IntakeChecks({ title, dueDate, date, targetsValid, pendingFile, issue, missingRows }: Checks) {
  // 아무것도 입력하지 않은 초안에는 누락 안내를 띄우지 않는다.
  if (!title && !dueDate && !targetsValid && !pendingFile && !issue && !missingRows) return null
  const checks = [
    ...(pendingFile ? [['파일 사용 방법', '.qf-start']] : []),
    ...(!title.trim() ? [['제목 입력', '.cs-basics input']] : []),
    ...(!dueDate || dueDate < date ? [[dueDate ? '지난 기한 확인' : '기한 선택', '.cs-basics input[type=date]']] : []),
    ...(!targetsValid ? [['제출 대상 확인', '.cs-target-section']] : []),
    ...(missingRows ? [['엑셀 행 연결 ' + missingRows + '건', '.qf-mapping']] :
      issue ? [['질문 설정 확인', '.qf-start']] : []),
  ]
  if (!checks.length) return null
  function focus(event: MouseEvent<HTMLButtonElement>, selector: string) {
    const area = event.currentTarget.form?.querySelector<HTMLElement>(selector)
    if (!area) return
    const first = selector === '.qf-start'
      ? area.querySelector<HTMLElement>('.qf-callout button:enabled')
      : area.querySelector<HTMLElement>('select[data-ci-missing]:enabled')
    const target = first ?? (area.matches('input') ? area : Array.from(area.querySelectorAll<HTMLElement>(
      'input:not(.cs-sr-only):enabled,select:enabled,button:enabled,summary',
    )).find(item => item.getClientRects().length > 0))
    if (!target) area.tabIndex = -1
    const node = target ?? area
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'center' })
  }
  return <div className="ci-line ci-check" role="group" aria-label="남은 확인 항목">
    <strong>확인할 항목 {checks.length}개</strong>
    {checks.map(([label,selector]) => (
      <button type="button" key={label} onClick={event => focus(event,selector)}>{label}</button>
    ))}
  </div>
}

export function FileHelp({ summary }: { summary?: ReactNode }) {
  return <details className="ci-format">
    <summary>{summary ?? 'PDF·사진이나 이전 형식이라면?'}</summary>
    <p>PDF와 사진은 직접 첨부할 수 없습니다. 원본이 꼭 필요하면 담당자와 제출 방법을 확인하세요.
      HWP와 XLS는 한글이나 엑셀의 ‘다른 이름으로 저장’에서 위에 표시된 형식으로 저장하세요. 확장자만 바꾸면 파일이 열리지 않습니다.</p>
  </details>
}
