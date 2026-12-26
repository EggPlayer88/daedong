import { useState } from 'react'
import guide from '../../../main/api/workhub-documents/_assets/knowledge-intake.json'
import { DesignSurface } from '../design/Primitives'
import { requestBlobDownload } from '../files/download'
import { sourceLabels, type KnowledgeSource, type SourceKind } from './contracts'

// 마지막 날도 적용 기간에 포함한다. 같은 제목이더라도 적용 대상은 원문으로 판단한다.
export function PublicationReview({ draft, items, date }: { draft: KnowledgeSource; items: KnowledgeSource[]; date: string }) {
  const title = (source: KnowledgeSource) => source.title.normalize('NFC').trim().replace(/\s+/g, ' ')
  const overlaps = items.filter(row => row.id !== draft.id && row.status === 'published' && title(row) === title(draft)
    && (!row.effectiveThrough || row.effectiveThrough >= draft.effectiveFrom)
    && (!draft.effectiveThrough || draft.effectiveThrough >= row.effectiveFrom))
  const state = draft.effectiveFrom > date ? '시행 예정' : draft.effectiveThrough && draft.effectiveThrough < date ? '기간 만료' : '적용 기간 안'
  return <section className="knowledge-compare" aria-label="게시 전 자료 대조">
    <strong>게시 전 확인 · {date} 기준 {state}</strong>
    <p>{draft.title} · {draft.effectiveFrom} ~ {draft.effectiveThrough || '종료일 없음'} · {draft.locator}</p>
    <p>게시한 자료는 시행 전이나 만료 후에도 AI 자동 검색에 포함될 수 있습니다. 적용일과 공개 범위, 기존 판의 게시 종료 여부를 확인하세요.</p>
    {overlaps.length > 0 && <>
      <strong>현재 쪽에서 같은 제목의 게시 자료와 기간이 겹칩니다. 대상과 부칙을 대조하세요.</strong>
      <ul>{overlaps.map(row => <li key={row.id}>{row.version}판 · {row.effectiveFrom} ~ {row.effectiveThrough || '종료일 없음'} · {row.locator} · {row.body === draft.body ? '본문 동일' : '본문 다름'}</li>)}</ul>
    </>}
    <p>현재 검색 결과의 이 쪽만 대조합니다. 다른 쪽이나 다른 제목의 자료도 따로 확인하세요.</p>
  </section>
}

export const intakeTemplates = {
  inventory: {
    name: '학교 자료 목록.csv',
    mime: 'text/csv',
    text: guide.fields.map(field => '"' + field.replaceAll('"', '""') + '"').join(',') + '\r\n',
  },
  handover: {
    name: '업무 인수인계 작성 양식.txt',
    mime: 'text/plain',
    text: guide.handover.map(section => [section.title, ...section.prompts.map(prompt => '□ ' + prompt + '  ')].join('\r\n')).join('\r\n\r\n') + '\r\n',
  },
}

export function KnowledgeIntake() {
  const [category, setCategory] = useState(guide.types[0].id)
  const [error, setError] = useState(false)
  const selected = guide.types.find(entry => entry.id === category) ?? guide.types[0]
  function download(key: keyof typeof intakeTemplates) {
    const template = intakeTemplates[key]
    try {
      requestBlobDownload(new Blob(['\ufeff', template.text], { type: template.mime + ';charset=utf-8' }), template.name)
      setError(false)
    } catch { setError(true) }
  }
  return <DesignSurface>
    <details className="knowledge-compare">
      <summary>자료 분류와 등록 준비 · 인수인계 양식</summary>
      <div className="knowledge-pair">
        <label>준비할 자료
          <select aria-label="준비할 자료" value={category} onChange={event => setCategory(event.target.value)}>
            {guide.types.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </label>
        <div aria-live="polite">
          <strong>{selected.use} · 등록 시 추천 종류는 {sourceLabels[selected.kind as SourceKind]}입니다.</strong>
          <p>{selected.check}</p>
          <p>근거 위치 {selected.location}</p>
        </div>
      </div>
      <ol>
        <li>개인정보와 제한 자료는 제외하세요. 학교 사이트에서 HWPX·Excel을 가져오면 원문이 서버로 전송됩니다.</li>
        <li>같은 제목을 검색해 적용 대상과 기간을 대조하세요. 개정본은 기존 판과 구분해 새 초안으로 등록하세요.</li>
        <li>원문과 추출 내용을 확인하세요. 게시하면 학교 구성원이 읽고 AI가 인용할 수 있습니다. 참고 전용 자료는 별도로 보관하세요.</li>
      </ol>
      <div className="knowledge-actions">
        <button type="button" onClick={() => download('inventory')}>빈 자료 목록 받기 (CSV)</button>
        <button type="button" onClick={() => download('handover')}>인수인계 양식 받기 (TXT)</button>
      </div>
      {error && <p role="alert">양식을 받지 못했습니다. 브라우저 다운로드 설정을 확인하세요.</p>}
      <p>양식은 PC에서 작성합니다. 여기서 선택한 분류는 저장되지 않습니다.</p>
    </details>
  </DesignSurface>
}
