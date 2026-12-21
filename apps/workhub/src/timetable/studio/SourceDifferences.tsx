import { useState } from 'react'
import { download } from './register'
import { localTime } from './internal'
import { decisionLabels, type SourceComparison } from './source-comparison'

export function SourceDifferences({data,year}:{data:SourceComparison;year:number}){
  const [group,pick]=useState(''), [month,choose]=useState(''), [status,filter]=useState('')
  const [limit,more]=useState(25)
  const {rows,received,confirmedAt}=data
  const matches=rows.filter(r=>(!group||r[1]===group)&&(!month||r[0].startsWith(month))&&(!status||r[6]===status))
  const groups=[...new Set(rows.map(r=>r[1]))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
  const months=[...new Set(rows.map(r=>r[0].slice(0,7)))].sort()
  const pending=rows.filter(r=>r[6]==='pending').length
  const dates=(day:string)=>received[day]?localTime(received[day]):'초기 자료'
  const exportRows=()=>download(year+'_엑셀_API_차이',[
    ['날짜','학급','교시','엑셀 원본','나이스 API','관리실','처리','해당 일자 API 수신'],
    ...matches.map(([day,c,p,x,a,w,s])=>[day,c,p,x,a,w,decisionLabels[s],dates(day)])])
  return <details className="hd-sources" open={rows.length>0}>
    <summary>엑셀 ↔ API 차이 <b>{rows.length.toLocaleString('ko-KR')}칸</b>
      {!!rows.length&&<small>검토 대기 {pending} · 확인한 차이 {rows.length-pending}</small>}</summary>
    {!confirmedAt?<p>엑셀을 확정하면 원본 간 차이가 표시됩니다.</p>:<>
      <p>최근 엑셀 확정 {localTime(confirmedAt)} · API 수신 시각은 변경 시각과 다를 수 있습니다.</p>
      {rows.length>0&&<>
        <div className="hr-controls">
          <select aria-label="원본 차이 학급" value={group} onChange={e=>{pick(e.target.value);more(25)}}>
            <option value="">전체 학급</option>{groups.map(g=><option key={g} value={g}>{g}반</option>)}
          </select>
          <select aria-label="원본 차이 월" value={month} onChange={e=>{choose(e.target.value);more(25)}}>
            <option value="">전체 기간</option>{months.map(m=><option key={m}>{m}</option>)}
          </select>
          <select aria-label="원본 차이 처리 상태" value={status} onChange={e=>{filter(e.target.value);more(25)}}>
            <option value="">처리 전체</option>
            {Object.entries(decisionLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
          <button type="button" disabled={!matches.length} onClick={exportRows}>원본 차이 CSV · {matches.length}칸</button>
        </div>
        {matches.length?<div className="hr-scroll hd-table" tabIndex={0}>
          <table aria-label="엑셀과 API 원본 차이"><thead><tr><th>날짜 · 학급</th><th>엑셀</th><th>API</th><th>관리실</th><th>처리</th></tr></thead>
            <tbody>{matches.slice(0,limit).map(([day,c,p,x,a,w,s])=><tr key={[day,c,p].join('/')}>
              <th scope="row">{day} · {c}반 {p}교시<small>API {dates(day)}</small></th>
              <td data-caption="엑셀">{x||'빈칸'}</td><td data-caption="API">{a||'빈칸'}</td>
              <td data-caption="관리실"><strong>{w||'빈칸'}</strong></td>
              <td className={s==='pending'?'hr-attention':''}>{decisionLabels[s]}</td>
            </tr>)}</tbody>
          </table>
          {limit<matches.length&&<button type="button" onClick={()=>more(limit+25)}>원본 차이 더 보기</button>}
        </div>:<p role="status">이 조건에 맞는 차이가 없습니다.</p>}
      </>}
    </>}
  </details>
}
