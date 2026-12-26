import { useEffect, useRef, useState } from 'react'
import type { Membership } from '../../contracts'
import { NeisError } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import { download } from './register'
import { encodeFile, internalReview, invalidFiles, localTime, staffPreview, verifyConfirmation, type InternalReview, type InternalState, type StaffPreview } from './internal'

type Props = {
  year:number; member:Membership; school:string; server:NeisServer
  status:InternalState; current:boolean; hasPlan:boolean
  onBack:()=>void; onRefresh:(version?:number,staff?:StaffPreview)=>void; onAccessLost:()=>void
  onStaff?:(staff:StaffPreview)=>void; forYear?:boolean
}
type Ready = { bytes:string[]; preview:InternalReview }
const number=(n:number)=>n.toLocaleString('ko-KR')
const fileHint='나이스 전체시간표(강의실) · 전체 학년 · 학기별 .xlsx 1개씩 · 각 1MB 이내'
const when=(d:string)=>d.slice(5).replace('-','/')+' ('+'일월화수목금토'[new Date(d+'T00:00:00Z').getUTCDay()]+')'

export function Coverage({ranges}:{ranges:InternalState['ranges']}) {
  return <div className="hr-internal-range">
    {ranges.map(({semester,from,to,count})=><span key={[semester,from,to].join('/')}>
      <b>{semester}학기</b> {from} ~ {to} · {number(count)}칸
    </span>)}
  </div>
}

export function InternalTimetable({year,member,school,server,status,current,hasPlan,onBack,onRefresh,onAccessLost,onStaff,forYear}:Props){
  const [files,choose]=useState<File[]>([]), [ready,review]=useState<Ready>()
  const [busy,progress]=useState(''), [error,warn]=useState(''), [uncertain,unknown]=useState(false)
  const [checked,check]=useState(false), [stale,outdated]=useState(false)
  const inflight=useRef(false), generation=useRef(0)
  const preview=ready?.preview
  const staff=preview&&onStaff&&staffPreview(preview)
  const changed=stale || !!preview&&preview.version!==status.version
  const title=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{
    title.current?.focus()
    return ()=>{generation.current++}
  },[])
  useEffect(()=>{
    if(!busy)return
    const block=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',block)
    return ()=>window.removeEventListener('beforeunload',block)
  },[busy])

  function select(list:File[]){
    if(inflight.current||uncertain||changed||!list.length)return
    review(undefined);check(false);warn('')
    if(invalidFiles(list)){
      choose([]);warn('1MB 이내의 .xlsx 파일을 한 개 또는 두 개 선택해 주세요.')
    }else choose(list)
  }

  async function send(confirm:boolean) {
    if(inflight.current||!current||!status.canConfirm||changed||!files.length)return
    if(confirm&&(!ready||!checked||ready.preview.locked||uncertain))return
    const id=++generation.current
    inflight.current=true
    progress(confirm?'내부 시간표 확정 중…':uncertain?'확정 여부 확인 중…':'현재 시간표와 비교 중…')
    warn('');check(false)
    try {
      const bytes=ready?.bytes??await Promise.all(files.map(encodeFile))
      if(id!==generation.current)return
      const response=confirm
        ?await server.confirmInternal(member,year,bytes,ready!.preview.token)
        :await server.previewInternal(member,year,bytes,!!onStaff)
      if(id!==generation.current)return
      const result=internalReview(response,member,year,files.length)
      if(confirm){
        const version=verifyConfirmation(ready!.preview,result)
        onRefresh(version,staffPreview(ready!.preview,version))
      }else if(uncertain&&result.locked){
        // 전송 결과가 끊겨도 새 쓰기는 하지 않는다. 같은 파일의 보호 상태만 조회한다.
        onRefresh(result.version,staffPreview(result))
      }else{
        unknown(false)
        review({bytes,preview:result})
      }
    }catch(e){
      if(id!==generation.current)return
      const code=e instanceof NeisError?e.code:''
      if(['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP','UNAUTHENTICATED'].includes(code))return onAccessLost()
      if(code==='CONFLICT'||code==='IDEMPOTENCY_CONFLICT')return outdated(true)
      if(code==='INVALID_INPUT')return warn('파일의 학년도·학기·전체 학년과 나이스 원본 양식을 확인해 주세요.')
      if(code==='NOT_READY')return warn('학교 시간표 설정을 확인한 뒤 다시 시도해 주세요.')
      if(confirm)unknown(true)
      else warn('비교 결과를 불러오지 못했습니다. 다시 확인해 주세요.')
    }finally{
      if(id===generation.current){inflight.current=false;progress('')}
    }
  }

  return <section className="hr-card hr-internal" aria-label="내부 시간표 비교">
    <header className="hr-line">
      <div><h2 tabIndex={-1} ref={title}>내부 시간표</h2><small>{school} · {year}학년도</small></div>
      <button type="button" disabled={!!busy} onClick={uncertain||changed?()=>onRefresh():onBack}>시수표로 돌아가기</button>
    </header>
    {!preview&&status.confirmedAt&&<div>
      <h3>확정된 기간</h3>
      <Coverage ranges={status.ranges}/>
      <small>최근 확정 {localTime(status.confirmedAt)} · 나이스 조회 시 확정본 유지</small>
    </div>}
    <div className="hr-internal-upload">
      <div><strong>{files.length?files.length+'개 선택 · '+number(Math.ceil(files.reduce((sum,f)=>sum+f.size,0)/1024))+'KB':'엑셀로 비교하기'}</strong>
        <small>{fileHint}</small></div>
      <div className="hr-controls">
        <label className="hr-file">{files.length?'다시 선택':'엑셀 선택'}
          <input type="file" multiple accept=".xlsx" disabled={!!busy||uncertain||changed}
            aria-label="나이스 전체시간표 엑셀 선택"
            onChange={e=>{select(Array.from(e.currentTarget.files??[]));e.currentTarget.value=''}}/>
        </label>
        {!preview&&<button type="button" className="hr-primary" disabled={!files.length||!current||!!busy||changed}
          onClick={()=>void send(false)}>차이 비교</button>}
      </div>
    </div>
    {busy&&<p role="status">{busy}</p>}
    {error&&<p role="alert">{error}</p>}
    {changed?<p role="alert">비교한 뒤 시간표가 바뀌었습니다. 시수표로 돌아가 다시 비교해 주세요.</p>:
      uncertain?<div className="hr-line"><p role="alert">확정 여부를 확인하지 못했습니다. 같은 파일로 저장 상태만 조회합니다.</p>
        <button type="button" disabled={!current||!!busy} onClick={()=>void send(false)}>확정 여부 확인</button></div>:
      preview&&<>
        <header><h3>{preview.locked?'이미 확정한 시간표입니다':'확정할 기간'}</h3><Coverage ranges={preview.ranges}/></header>
        {staff&&onStaff&&<div className="hr-line">
          <small>담당 표기 {number(staff.rows.filter(r=>r[4].length).length)}칸 · 이 화면에서만 사용</small>
          {preview.locked&&<button type="button" className="hr-primary" disabled={!current||!!busy}
            onClick={()=>onStaff(staff)}>{forYear?'연간표에서 담당 사용':'엑셀 담당으로 보강 추천'}</button>}
        </div>}
        {preview.assignments&&!staff&&<small>담당 표기가 없어 기본표와 대조합니다.</small>}
        <ReviewTable preview={preview}/>
        {!preview.locked&&<div className="hr-internal-confirm">
          <div>
            <label><input type="checkbox" disabled={!!busy} checked={checked} onChange={e=>check(e.target.checked)}/>
              {school}의 시간표와 전체 적용 범위를 확인했습니다.</label>
            <small>기간 내 빈칸까지 적용하고 나이스 조회 시 확정본을 유지합니다.{hasPlan?' 작성 중인 보강 검토안은 초기화됩니다.':''}</small>
          </div>
          <button type="button" className="hr-primary" disabled={!checked||!current||!!busy} onClick={()=>void send(true)}>내부 시간표 확정</button>
        </div>}
      </>}
  </section>
}

const limit=50
function ReviewTable({preview}:{preview:InternalReview}){
  const {changes,changed,difference}=preview
  const removed=changes.filter(r=>r[3]&&!r[4]).length
  const [group,groupBy]=useState(''), [filter,select]=useState(changed?'original':'api'), [index,skip]=useState(0)
  const groups=[...new Set(changes.map(r=>r[1]))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
  const filtered=changes.filter(([,cl,,before,after,api])=>(!group||cl===group)&&
    (filter==='all'||(filter==='original'?before!==after:filter==='removed'?before&&!after:api!==after)))
  const head=['날짜','학급','교시','현재 기준','엑셀','공개 API 기준본']
  if(!changes.length)return <p role="status">현재 시간표와 공개 기준본 모두 엑셀과 일치합니다.</p>
  return <>
    <div className="hr-line">
      <div className="hr-controls">
        <select aria-label="비교 종류" value={filter} onChange={e=>{select(e.target.value);skip(0)}}>
          <option value="original">현재와 차이 {number(changed)}</option>
          <option value="api">공개 API와 차이 {number(difference)}</option>
          {!!removed&&<option value="removed">빈칸으로 변경 {number(removed)}</option>}
          <option value="all">모든 차이 {number(changes.length)}</option>
        </select>
        <select aria-label="비교 학급" value={group} onChange={e=>{groupBy(e.target.value);skip(0)}}>
          <option value="">전체 학급</option>
          {groups.map(c=><option key={c}>{c}</option>)}
        </select>
        <small>{number(filtered.length)}칸</small>
      </div>
      <button type="button" disabled={!filtered.length} onClick={()=>download('내부시간표_차이',[head,...filtered])}>비교 CSV</button>
    </div>
    {!!removed&&<p className="hr-attention">확정 시 {number(removed)}칸이 비워집니다.</p>}
    {filtered.length?<div className="hr-scroll" tabIndex={0} aria-label="시간표 차이" key={[index,filter,group].join('/')}>
      <table><thead><tr>{head.map(v=><th key={v}>{v}</th>)}</tr></thead>
        <tbody>{filtered.slice(index,index+limit).map(([day,cl,p,before,after,api])=>
          <tr key={[day,cl,p].join('/')}><th scope="row">{when(day)}</th><td>{cl}</td><td>{p}교시</td>
            <td data-label={head[3]}>{before||'빈칸'}</td><td data-label={head[4]} className="hr-internal-new">{after||'빈칸'}</td>
            <td data-label={head[5]}>{api||'빈칸'}</td></tr>)}</tbody>
      </table>
    </div>:<p role="status">선택한 조건에 차이가 없습니다.</p>}
    {filtered.length>limit&&<div className="hr-controls">
      <button type="button" disabled={!index} onClick={()=>skip(index-limit)}>이전</button>
      <small>{index/limit+1} / {Math.ceil(filtered.length/limit)}</small>
      <button type="button" disabled={index+limit>=filtered.length} onClick={()=>skip(index+limit)}>다음</button>
    </div>}
  </>
}
