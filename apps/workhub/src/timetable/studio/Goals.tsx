import { useEffect, useRef, useState } from 'react'
import type { HoursReport, HoursItem } from './analysis'
import { fillSchoolGoals, schoolRow, type Curriculum } from './curriculum'
import { pasteGrid } from './grid'
import { download, goalRows, importGoals, keyOf, validGoal, type Values } from './register'

export function goalsKey(school:string, member:string, year:number) {
  return ['workhub.class-hours.v1',school,member,year].join(':')
}

export function readGoals(key:string, initial:Values, curriculum?:Curriculum) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw===null) return { values:fillSchoolGoals(initial,curriculum), error:'', followsSchool:true }
    const parsed = JSON.parse(raw)
    if (typeof parsed !== 'object' || !parsed || Array.isArray(parsed)) throw new Error()
    const values = {...initial}
    for (const [id,v] of Object.entries(parsed)) {
      if (!Object.hasOwn(initial,id) || !validGoal(v)) throw new Error()
      values[id] = v
    }
    return { values, error:'' }
  } catch {
    return { values:initial, error:'이 브라우저의 목표를 읽지 못했습니다. 목표 CSV를 확인해 주세요.' }
  }
}

type Props = {
  curriculum?:Curriculum; report:HoursReport; focus?:HoursItem; saveError?:string
  year:number; classes:string[]; subjects:string[]; initial:Values
  changeLock?:(v:boolean)=>void; onSave:(next:Values)=>void; onCancel:()=>void
}
export function Goals({curriculum,report,focus,saveError,year,classes,subjects,initial,changeLock,onSave,onCancel}:Props) {
  const [values,setValues] = useState(initial), [grade,pickGrade] = useState((focus?.className??classes[0]).split('-')[0])
  const [notice,say] = useState(''), [error,warn] = useState(''), [busy,setBusy] = useState(false)
  const stamp = useRef(0)
  const [past,undo]=useState<Values[]>([]), [future,redo]=useState<Values[]>([])
  const target=useRef<HTMLInputElement>(null)
  useEffect(()=>{target.current?.focus()},[])
  const planned=new Map(report.items.map(i=>[keyOf(i.className,i.subject),i.projected]))
  const total=Object.entries(values).filter(([,v])=>v!==''&&validGoal(v))
  const short=total.filter(([id,v])=>Number(v)>(planned.get(id)??0))
  function record(next:Values,message=''){
    if (Object.keys(next).some(k=>next[k]!==values[k])) {
      undo([...past.slice(-39),values]);redo([]);setValues(next)
    }
    say(message);warn('')
  }
  function restore(back:boolean) {
    const stack=back?past:future
    if (!stack.length) return
    if(back){redo([...future,values]);undo(stack.slice(0,-1))}
    else {undo([...past,values]);redo(stack.slice(0,-1))}
    setValues(stack[stack.length-1]);say('');warn('')
  }
  const columns = classes.filter(c=>c.startsWith(grade+'-'))
  const reference=curriculum?.rows.filter(row=>String(row.grade)===grade)??[]
  const activity=curriculum?.activityTotals?.[grade]
  const schoolTotal=reference.reduce((sum,r)=>sum+(r.annual??0),0)
  const school=fillSchoolGoals(values,curriculum)
  const blanks=Object.keys(values).filter(k=>values[k]!==school[k]).length
  const invalid = Object.values(values).some(v=>!validGoal(v))
  const dirty = Object.keys(values).some(k=>values[k]!==initial[k])
  const lock = useRef(changeLock)
  lock.current = changeLock
  useEffect(()=>{ lock.current?.(dirty || busy) },[dirty,busy])
  useEffect(()=>()=>{ stamp.current++;lock.current?.(false) },[])
  useEffect(()=>{
    if (!dirty) return
    function prevent(e:BeforeUnloadEvent) {e.preventDefault();e.returnValue = true}
    window.addEventListener('beforeunload',prevent)
    return ()=>window.removeEventListener('beforeunload',prevent)
  },[dirty])
  async function load(file:File) {
    const id = ++stamp.current
    setBusy(true);warn('');say('')
    try {
      if (file.size > 300000 || !/\.csv$/i.test(file.name)) throw new Error('목표 CSV 파일을 선택해 주세요.')
      const next = importGoals(await file.text(),year,values)
      if (stamp.current === id) {
        record(next,'목표 '+Object.values(next).filter(Boolean).length+'건 · 학년별로 확인 후 적용하세요.')
      }
    } catch(e) { if(stamp.current===id) warn(e instanceof Error ? e.message : '파일을 확인해 주세요.') }
    finally {if(stamp.current===id)setBusy(false)}
  }
  return <section className="hr-card" aria-label="연간 목표 편집">
    <header className="hr-line"><div><h3>연간 목표 시수</h3><small>개인 검토용 · 빈칸은 미정, 0은 미편성</small></div>
      <div className="hr-controls"><button type="button" disabled={busy || invalid} onClick={()=>download(year+'_연간목표',goalRows(year,values))}>목표 CSV 받기</button>
        <label className="hr-file">CSV 불러오기<input aria-label="목표 CSV 불러오기" type="file" accept=".csv" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)void load(file)
        }}/></label></div>
    </header>
    <div className="hr-controls">{[...new Set(classes.map(x=>x.split('-')[0]))].map(k=><button type="button" key={k} aria-pressed={grade===k} onClick={()=>pickGrade(k)}>{k}학년</button>)}
      <button type="button" disabled={busy||!past.length} onClick={()=>restore(true)}>실행 취소</button>
      <button type="button" disabled={busy||!future.length} onClick={()=>restore(false)}>다시 실행</button></div>
    {curriculum && <div className="hr-line hr-origin">
      <div><strong>{grade}학년 {curriculum.classTargets?.size?'원래 시수표 · ':''}교과·자유학기 {schoolTotal.toLocaleString('ko-KR')}시간</strong>
        {activity!=null && <small> + 창체·스포츠 {activity} = 학급당 {(schoolTotal+activity).toLocaleString('ko-KR')}시간</small>}
        <details><summary>시수 근거</summary>
          <p>{curriculum.source} · {curriculum.weeklySource}</p>
          <p>{curriculum.termWeeks?'연간 목표는 두 학기 주당 시수에 각각 '+curriculum.termWeeks+'주를 곱해 더합니다.':'연간 목표는 입학연도별 1·2학기 합계입니다.'} 창체·스포츠는 세부 활동별 시간 배당이 달라 총량만 표시합니다.</p>
        </details>
      </div>
      <button type="button" disabled={busy||!blanks} onClick={()=>record(school,'전 학년 빈칸 '+blanks+'개에 학교 기준을 채웠습니다.')}>
        학교 기준으로 빈칸 채우기{blanks?' ('+blanks+')':''}</button>
    </div>}
    <div className="hr-line">
      <span role="status">{notice||'엑셀에서 숫자를 복사해 시작 칸에 붙여넣으세요. 빈칸은 건너뜁니다.'}</span>
      <strong>목표 {total.length}건 · <span className={short.length?'hr-short':''}>부족 {short.length}건</span></strong>
    </div>
    {error&&<p role="alert">{error}</p>}
    <div className="hr-scroll hr-edit" tabIndex={0} aria-label="교과별 연간 목표">
      <table><thead><tr><th>교과</th>{curriculum?.termWeeks && <><th>1학기 주당</th><th>2학기 주당</th></>}{curriculum && <th>{curriculum.classTargets?.size?'원래 목표':'학교 목표'}</th>}{columns.map(c=><th key={c}>{c}</th>)}<th>첫 반 기준</th></tr></thead>
      <tbody>{subjects.map((subject,y)=>{
        const first = values[keyOf(columns[0],subject)]
        const row=reference.find(i=>i.subject===subject)
        return <tr key={subject}><th scope="row">{subject}</th>
          {curriculum?.termWeeks && <><td>{row?.firstWeekly??'—'}</td><td>{row?.weekly??'—'}</td></>}
          {curriculum && <td className="hr-ref">{row?.annual??'—'}{!curriculum.termWeeks&&<small>{row?.weekly!=null?'주 '+row.weekly+'시간':'—'}</small>}</td>}
          {columns.map((c,x)=>{const key=keyOf(c,subject)
            const n=planned.get(key)??0, row=schoolRow(curriculum,c,subject)
            const delta=values[key]&&validGoal(values[key])?n-Number(values[key]):null
            const focused=c===focus?.className&&subject===focus?.subject
            return <td key={c} data-different={row?.annual!=null && !!values[key] && values[key]!==String(row.annual)}><input ref={focused?target:undefined} aria-label={c+' '+subject+' 연간 목표'} disabled={busy} inputMode="numeric" value={values[key]} placeholder="—" maxLength={4}
            aria-invalid={!validGoal(values[key])} onPaste={e=>{
              e.preventDefault()
              try {
                const {next,count}=pasteGrid(values,subjects,columns,y,x,e.clipboardData.getData('text/plain'))
                record(next,count+'칸을 붙여넣었습니다.')
              } catch(e){say('');warn(e instanceof Error?e.message:'숫자 범위를 확인해 주세요.')}
            }}
            onChange={e=>record({...values,[key]:e.target.value})}/>
            {curriculum?.classTargets?.has(key)&&<small>공동 기준 {row?.annual}</small>}
            {row?.annual!=null && !!values[key] && values[key]!==String(row.annual) && <small>직접 설정</small>}
            <small className={delta!==null&&delta<0?'hr-short':''}>{delta!==null&&delta<0?-delta+' 부족':planned.has(key)?'편성 '+n:'미편성'}</small></td>})}
          <td><button type="button" aria-label={grade+'학년 '+subject+' 목표 복사'} disabled={!first||!validGoal(first)||busy} onClick={()=>{
            const copy={...values};for(const c of columns)copy[keyOf(c,subject)]=first;record(copy,subject+' '+first+'시간을 '+grade+'학년에 복사했습니다.')
          }}>학년 복사</button></td>
        </tr>
      })}</tbody></table>
    </div>
    {invalid&&<p role="alert">목표는 0~2,000 사이의 정수로 입력해 주세요.</p>}
    {saveError&&<p role="alert">{saveError}</p>}
    <footer className="hr-line"><small>이 계정의 현재 브라우저에만 저장됩니다. 다른 기기에서는 CSV를 불러오세요.</small>
      <div className="hr-controls"><button type="button" disabled={busy} onClick={onCancel}>{dirty?'수정 취소':'닫기'}</button>
      <button type="button" className="hr-primary" disabled={invalid||busy||!dirty} onClick={()=>onSave(values)}>목표 적용</button></div>
    </footer>
  </section>
}
