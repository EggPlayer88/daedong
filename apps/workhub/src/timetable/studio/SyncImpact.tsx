import { useEffect, useMemo, useRef, useState } from 'react'
import type { NeisServer } from '../../neis/server'
import { lostAccess } from './comparison'
import type { Choice, Desk } from './desk'
import type { EditContext } from './EditImpact'
import { parseRegister, type Register } from './register'
import { loadReplacements } from './replacements'
import { refreshedBasis, syncHourImpact, type SyncBasis } from './sync-impact'

type Context = EditContext & {register:Register; server:NeisServer}
const signed = (n:number) => n > 0 ? '+' + n : String(n)
const fromTo = (a:number,b:number) => a === b ? a : a+' → '+b

function Projection({result, label, secondary=false}:{
  result: ReturnType<typeof syncHourImpact>; label:string; secondary?:boolean
}) {
  if (!result.changes) return <p className="hr-attention">{label} · {result.error}</p>
  const {count,kept,protectedCount,matched,changes,missing} = result
  return <>
    <div className="hr-line">
      <strong>{label} · 나이스 {count}칸 반영 시</strong>
      <small>{!!kept && '유지 '+kept+'칸 · '}{!!protectedCount && '보호 '+protectedCount+'칸 · '}
        {!!matched && '승인 반영됨 '+matched+'칸 · '}
        {!changes.length ? '시수 변동 없음' : new Set(changes.map(c=>c.group)).size+'개 반 · '+new Set(changes.map(c=>c.subject)).size+'개 과목'}</small>
    </div>
    {changes.length>0 && <>
      <div className="hr-line">
        {missing ? <strong className={missing.after>missing.before?'hr-attention':missing.after<missing.before?'hr-met':''}>
          학교 전체 부족 {fromTo(missing.before,missing.after)}시간</strong> : <strong>목표 미설정</strong>}
        {missing && changes.some(c=>c.target===null) && <small>목표 없는 교과는 부족 합계에서 제외</small>}
      </div>
      <div className="hr-scroll hd-table" tabIndex={0}>
        <table aria-label={secondary?'대기 전체 시수 변화':'학급별 시수 변화'}>
          <thead><tr><th>학급 · 교과</th><th>누계</th><th>학년 말</th><th>증감</th><th>목표</th><th>목표 대비</th></tr></thead>
          <tbody>{changes.map(c=><tr key={c.group+'/'+c.subject}>
            <th scope="row">{c.group} · {c.subject}</th>
            <td data-caption="누계">{fromTo(c.completed,c.current)}</td>
            <td data-caption="학년 말">{fromTo(c.before,c.after)}</td>
            <td data-caption="증감"><strong>{signed(c.after-c.before)}</strong></td>
            <td data-caption="목표">{c.target??'—'}</td>
            <td data-caption="목표 대비" className={c.target!==null&&c.after<c.target?'hr-attention':''}>
              {c.target===null?'미설정':c.after===c.target?'충족':signed(c.after-c.target)}
            </td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </>
}

export function SyncImpact({basis,changes,choices,custom,review}:{
  basis:SyncBasis;changes:Desk['changes'];choices:ReadonlyMap<string,Choice>;custom:boolean;review:boolean
}) {
  const all = useMemo(()=>review ? undefined : syncHourImpact(basis,changes),[basis,changes,review])
  const selected = useMemo(()=>choices.size ? syncHourImpact(basis,changes,choices) : undefined,[basis,changes,choices])
  return <section className="hr-detail" aria-label="나이스 반영 시수 영향">
    <div className="hr-line">
      <h3>시수 영향 미리보기 <small>· 아직 미반영</small></h3>
      <small>{custom?'개인 목표':'학교 기준'} · {basis.report.cutoff}까지 누계</small>
    </div>
    {selected && <Projection label="선택안" result={selected}/>}
    {all && (selected ? <details>
      <summary>학년도 대기 전체를 반영하면?</summary>
      <Projection label="학년도 대기 전체" result={all} secondary/>
    </details> : <Projection label="학년도 대기 전체" result={all}/>)}
  </section>
}

// 대조 화면과 최종 확인이 한 판의 결과를 공유한다. 선택·필터 조작으로 재조회하지 않는다.
function useSyncBasis(context:Context, desk:Desk|undefined) {
  const {member,server,register,report,connection,current,hoursStatus,onAccessLost} = context
  const clear = useRef(onAccessLost)
  clear.current = onAccessLost
  const [attempt, retry] = useState(0)
  const eligible = !!(desk?.changes.length || desk?.sourceComparison?.rows.length) &&
    current && register.internal?.canConfirm && report?.year===register.year
  const same = register.internal?.version===desk?.version
  const ready = eligible && hoursStatus!=='pending'
  const local = useMemo(()=>ready && same && report ? {rows:register.rows,report} : undefined,
    [ready,same,register.rows,report])
  const request = useMemo(()=>ready && !same && desk && connection && report
    ? {desk,connection,member,server,register,report} : undefined,
    [ready,same,desk,connection,member,server,register,report,attempt])
  const [response, set] = useState<{request:typeof request; basis?:SyncBasis}>()
  useEffect(()=>{
    if (!request) return
    let active = true
    const {member,register,server,connection,desk,report} = request
    const {year} = register
    async function load() {
      const raw = await server.classHours(member,year)
      if (!active) return
      const next = parseRegister(raw,member,year)
      if (!next.internal?.canConfirm) { clear.current(); return }
      if (next.internal.version!==desk.version || next.desk?.sharedVersion!==register.desk?.sharedVersion) return
      const approved = await loadReplacements(connection,member.id,year)
      if (active) return refreshedBasis(next,report,approved)
    }
    void load().then(basis=>{if (active) set({request,basis})}).catch(error=>{
      if (!active) return
      if (lostAccess(error)) clear.current()
      else set({request})
    })
    return ()=>{active=false}
  },[request])
  if (!eligible || !desk) return {}
  if (!ready) return {notice:<small>승인 내역 확인 전 · 시수 영향 미산출</small>}
  if (request && response?.request!==request) return {notice:<small role="status">최신 시수 확인 중…</small>}
  const basis = local ?? (request && response?.request===request ? response.basis : undefined)
  if (!basis) return {notice:<div className="hr-line">
    <small className="hr-attention">최신 시간표·목표 또는 승인 내역 확인 필요</small>
    {request && <button type="button" onClick={()=>retry(i=>i+1)}>시수 다시 확인</button>}
  </div>}
  return {basis}
}

export function useSyncImpact(context:Context, desk:Desk|undefined, choices:ReadonlyMap<string,Choice>, review:boolean) {
  const {basis,notice} = useSyncBasis(context,desk)
  const custom = context.hoursStatus==='custom'
  const summary = !desk?.changes.length ? null : basis
    ? <SyncImpact basis={basis} changes={desk.changes} choices={choices} custom={custom} review={review}/>
    : notice
  return {basis,notice,custom,summary}
}
