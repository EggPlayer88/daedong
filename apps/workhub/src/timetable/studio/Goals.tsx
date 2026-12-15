import { useEffect, useRef, useState } from 'react'
import type { HoursReport, HoursItem } from './analysis'
import { pasteGrid } from './grid'
import { download, goalRows, importGoals, keyOf, validGoal, type Values } from './register'

export function goalsKey(school:string, member:string, year:number) {
  return ['workhub.class-hours.v1',school,member,year].join(':')
}

export function readGoals(key:string, initial:Values) {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return { values:initial, error:'' }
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
  report:HoursReport; focus?:HoursItem; saveError?:string
  year:number; classes:string[]; subjects:string[]; initial:Values
  changeLock?:(v:boolean)=>void; onSave:(next:Values)=>void; onCancel:()=>void
}
export function Goals({report,focus,saveError,year,classes,subjects,initial,changeLock,onSave,onCancel}:Props) {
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
    <header className="hr-line"><div><h3>연간 목표 시수</h3><small>학교 편제표 기준 · 빈칸은 미정, 0은 미편성</small></div>
      <div className="hr-controls"><button type="button" disabled={busy || invalid} onClick={()=>download(year+'_연간목표',goalRows(year,values))}>목표 CSV 받기</button>
        <label className="hr-file">CSV 불러오기<input aria-label="목표 CSV 불러오기" type="file" accept=".csv" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)void load(file)
        }}/></label></div>
    </header>
    <div className="hr-controls">{[...new Set(classes.map(x=>x.split('-')[0]))].map(k=><button type="button" key={k} aria-pressed={grade===k} onClick={()=>pickGrade(k)}>{k}학년</button>)}
      <button type="button" disabled={busy||!past.length} onClick={()=>restore(true)}>실행 취소</button>
      <button type="button" disabled={busy||!future.length} onClick={()=>restore(false)}>다시 실행</button></div>
    <div className="hr-line">
      <span role="status">{notice||'엑셀에서 숫자를 복사해 시작 칸에 붙여넣으세요. 빈칸은 건너뜁니다.'}</span>
      <strong>목표 {total.length}건 · <span className={short.length?'hr-short':''}>부족 {short.length}건</span></strong>
    </div>
    {error&&<p role="alert">{error}</p>}
    <div className="hr-scroll hr-edit" tabIndex={0} aria-label="교과별 연간 목표">
      <table><thead><tr><th>교과</th>{columns.map(c=><th key={c}>{c}</th>)}<th>첫 반 기준</th></tr></thead>
      <tbody>{subjects.map((subject,y)=>{
        const first = values[keyOf(columns[0],subject)]
        return <tr key={subject}><th scope="row">{subject}</th>
          {columns.map((c,x)=>{const key=keyOf(c,subject)
            const n=planned.get(key)??0
            const delta=values[key]&&validGoal(values[key])?n-Number(values[key]):null
            const focused=c===focus?.className&&subject===focus?.subject
            return <td key={c}><input ref={focused?target:undefined} aria-label={c+' '+subject+' 연간 목표'} disabled={busy} inputMode="numeric" value={values[key]} placeholder="—" maxLength={4}
            aria-invalid={!validGoal(values[key])} onPaste={e=>{
              e.preventDefault()
              try {
                const {next,count}=pasteGrid(values,subjects,columns,y,x,e.clipboardData.getData('text/plain'))
                record(next,count+'칸을 붙여넣었습니다.')
              } catch(e){say('');warn(e instanceof Error?e.message:'숫자 범위를 확인해 주세요.')}
            }}
            onChange={e=>record({...values,[key]:e.target.value})}/>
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
