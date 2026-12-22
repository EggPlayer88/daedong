import { useState } from 'react'
import { Action, FilterGroup, Progress, SearchField, StatusTag } from '../../../apps/workhub/src/design/Primitives'
import { Glyph } from '../../../apps/workhub/src/design/Symbol'
import { due, pending, people, received, title, type OpenInfo } from './sample'

type Props = { info: OpenInfo; ask: () => void; home: () => void }
export function Collection({ info, ask, home }: Props) {
  const [filter, setFilter] = useState<'전체'|'제출'|'미제출'>('전체')
  const [search, setSearch] = useState('')
  const groups = { 전체:people, 제출:received, 미제출:pending }
  const results = groups[filter].filter(p => (p.name + p.group).includes(search.trim()))
  return <div className="collection">
    <div className="crumb"><Action kind="plain" onClick={home}><Glyph name="back"/>홈</Action><span>/</span>자료 수합</div>
    <div className="report-heading">
      <h1>{title}</h1><StatusTag tone="success">진행 중</StatusTag>
    </div>
    <div className="report-actions">
      <span><Glyph name="clock"/>오늘 {due.slice(-5)} 마감</span>
      <Action kind="plain" onClick={()=>info('수합 안내', ['체험학습 장소와 학급별 인솔 계획을 작성해 주세요.', due + ' 마감', '배포 양식 · 체험학습 계획서.hwpx'])}>수합 안내 <Glyph name="right"/></Action>
    </div>
    <section className="dd-panel report">
      <div className="report-summary">
        <div>
          <h2>제출 현황</h2>
          <div className="progress-count"><strong>{received.length}<span> / {people.length}명</span></strong><b>{Math.round(received.length / people.length * 100)}%</b></div>
          <Progress label="제출 인원" value={received.length} total={people.length}/>
        </div>
        <div className="action-row">
          <Action onClick={()=>info('전체 다운로드 미리보기', ['제출현황.csv', ...received.map(p => p.name + '_계획서.' + p.file)])}><Glyph name="download"/>전체 다운로드</Action>
          <Action kind="solid" onClick={ask}><Glyph name="sparkle"/>미제출 {pending.length}명 안내 작성</Action>
        </div>
      </div>
      <div className="tools">
        <FilterGroup label="제출 상태" selected={filter} onSelect={setFilter}
          options={(Object.keys(groups) as (keyof typeof groups)[]).map(value=>({value,label:value,count:groups[value].length}))} />
        <SearchField label="이름, 학급 검색" value={search} onChange={setSearch}/>
      </div>
      <table className="dd-table" aria-label="학급별 제출 현황">
        <thead><tr><th>담당 교사</th><th>학급</th><th>상태</th><th>제출 시각</th><th>제출 파일</th></tr></thead>
        <tbody>{results.map((p) => <tr key={p.name}>
          <th scope="row">{p.name}</th><td>{p.group}</td>
          <td><StatusTag tone={p.file ? 'success' : 'warning'}>{p.file ? '제출' : '미제출'}</StatusTag></td>
          <td>{p.time || '—'}</td>
          <td>{p.file ? <button className="file-open" aria-label={p.name+' 계획서.'+p.file+' 정보'} onClick={()=>info(p.name+' 선생님 제출 파일',[p.group, p.name + '_계획서.' + p.file, '오늘 ' + p.time + ' 제출'])}><Glyph name="file"/><span>계획서.</span>{p.file}</button> : '—'}</td>
        </tr>)}</tbody>
      </table>
      {!results.length && <p role="status" className="empty">이름이나 학급을 다시 확인해 주세요.</p>}
    </section>
  </div>
}
