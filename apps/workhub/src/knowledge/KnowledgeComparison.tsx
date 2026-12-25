import { useMemo, useState } from 'react'
import { DesignSurface, StatusTag } from '../design/Primitives'
import { sourceEffective, type KnowledgeSource } from './contracts'
import { differentClauses } from './evidence'

export function KnowledgeComparison({ items, date }: { items: KnowledgeSource[]; date: string }) {
  const sources = useMemo(() => items.filter(source => sourceEffective(source, date)), [items, date])
  const [pair, setPair] = useState<[string, string]>(['', ''])
  const first = sources.find(row => row.id === pair[0]), second = sources.find(row => row.id === pair[1])
  const differences = useMemo(() => first && second ? differentClauses(first, second, date) : [], [first, second, date])
  if (sources.length < 2) return null
  return <DesignSurface>
    <details className="knowledge-compare">
      <summary>현재 적용 자료 비교 · 현재 쪽 {sources.length}건</summary>
      <p>두 자료를 선택하면 같은 항목에서 문구가 다른 부분을 보여 줍니다. 서로 다른 자료의 판 번호로 우선순위를 정할 수 없습니다.</p>
      <div className="knowledge-pair">
        {([0, 1] as const).map(index => <label key={index}>{index === 0 ? '첫째 자료' : '둘째 자료'}
          <select value={pair[index]} onChange={event => setPair(index === 0 ? [event.target.value, pair[1]] : [pair[0], event.target.value])}>
            <option value="">자료 선택</option>
            {sources.map((item, i) => <option key={item.id} value={item.id} disabled={item.id === pair[1 - index]}>
              {i + 1}. {item.title} · {item.version}판 · {item.effectiveFrom}부터 · {item.locator}
            </option>)}
          </select>
        </label>)}
      </div>
      {first && second && <>
        <div className="knowledge-pair">
          {[first, second].map((row, i) => <div key={row.id}>
            <strong>{i + 1}. {row.title} · {row.version}판</strong>
            <p>{row.effectiveFrom}~{row.effectiveThrough || '종료일 없음'} · {row.locator}</p>
            <details><summary>비교 원문 펼치기</summary><div className="knowledge-body">{row.body}</div></details>
          </div>)}
        </div>
        <p role="status">{differences.length ? '문구가 다른 항목 ' + differences.length + '개입니다. 대상과 예외가 같은지 확인해 주세요.' :
          first.body === second.body ? '두 자료의 저장된 본문이 같습니다.' : '자동으로 짝지은 항목에서 차이를 찾지 못했습니다. 두 원문을 직접 대조해 주세요.'}</p>
        {differences.map((item, index) => <div key={index} className="knowledge-difference">
          <strong>{item.label}</strong> <StatusTag tone="warning">확인 필요</StatusTag>
          <div className="knowledge-pair"><p>1. {item.first}</p><p>2. {item.second}</p></div>
        </div>)}
        <p className="knowledge-muted">항목명 뒤에 쌍점이 있는 줄, 조 번호와 제목이 같은 줄, 기간 숫자만 다른 문장을 비교합니다. 반복된 항목과 다른 문단의 조건은 원문에서 확인해 주세요.</p>
      </>}
    </details>
  </DesignSurface>
}
