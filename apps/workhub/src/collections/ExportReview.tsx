import { modeLabel, type CollectionExportMode, type ExportReview } from './collection-export'

export function DownloadReview({ mode, review }: { mode: CollectionExportMode; review: ExportReview }) {
  const { lines, people } = review
  const excluded = lines.filter((l) => !l.included).length
  const pending = lines.filter((l) => l.pending).length
  const previous = lines.filter((l) => l.previous).length
  const noteworthy = lines.filter(
    (l) => l.previous || l.pending || !l.included || l.needsChanges,
  )
  return (
    <section className="cs-download-review" aria-label="내려받기 전 확인">
      <strong>
        {modeLabel(mode)} · 전체 {people}명 / 제출 {lines.length}부
      </strong>
      <p role="status">
        포함 {lines.length - excluded}부 · 제외 {excluded}부
      </p>
      <p>
        최신판 검토 대기 {pending}부 · 이전 완료본 포함 {previous}부
      </p>
      {!!noteworthy.length && (
        <details key={mode}>
          <summary>포함한 판과 제외 사유 확인 · {noteworthy.length}부</summary>
          <ul>
            {noteworthy.map((l) => (
              <li key={l.label}>
                <strong>{l.label}</strong>
                <span>{l.status}</span>
                <span>
                  {l.included ? l.revision + ' ' : ''}
                  {l.reason}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
