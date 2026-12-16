import type { HoursItem, HoursReport } from './analysis'
import { keyOf, validGoal, type Values } from './register'

export const metrics = {
  projected:'예상 합계', completed:'누계', remaining:'예정', first:'1학기 편성', second:'2학기 편성', target:'연간 목표', delta:'목표 대비'
} as const
export const labels = {short:'부족',surplus:'초과',met:'충족',unset:'미설정'}
export type Metric = keyof typeof metrics
export type Filters = {scope:string; subject:string; status:string; metric:Metric; list:boolean; overview?:boolean; current:string}
export const defaults:Filters = {scope:'',subject:'',status:'',metric:'projected',list:false,overview:true,current:''}

export function indexHours(report:HoursReport) {
  const first=new Map<string,number>(), firstPast=new Map<string,number>()
  for (const [date,semester,c,,,s] of report.rows) {
    if (semester!==1) continue
    const id=keyOf(c,s)
    first.set(id,(first.get(id)??0)+1)
    if (date<=report.cutoff) firstPast.set(id,(firstPast.get(id)??0)+1)
  }
  function value(i:HoursItem, metric:Metric):number|null {
    if (metric==='first'||metric==='second') {
      const term=first.get(keyOf(i.className,i.subject))??0
      return metric==='first'?term:i.projected-term
    }
    return i[metric]
  }
  return {value,firstPast}
}

export function sliceHours(report:HoursReport,classes:string[],f:Filters) {
  const columns=classes.filter(c=>!f.scope||c===f.scope||c.startsWith(f.scope+'-'))
  const items=report.items.filter(i=>columns.includes(i.className)&&(!f.subject||i.subject===f.subject)&&(!f.status||i.status===f.status))
  const byId=new Map(items.map(i=>[keyOf(i.className,i.subject),i]))
  const subjects=[...new Set(items.map(i=>i.subject))].sort((a,b)=>a.localeCompare(b,'ko'))
  return {columns,items,byId,subjects}
}

// 일부 목표가 비어 있는 합계를 학급 전체의 부족량으로 오인하지 않도록 구분한다.
export function sumCells(values:(number|null)[]) {
  return values.length&&values.every(v=>v!==null)?values.reduce<number>((n,v)=>n+(v??0),0):null
}

export function gradeGaps(items:HoursItem[],value:(item:HoursItem)=>number|null) {
  const grades=new Map<string,number[]>()
  for (const i of items) {
    const v=value(i)
    if (v===null) continue
    const g=i.className.split('-')[0]
    if (!grades.has(g)) grades.set(g,[])
    grades.get(g)!.push(v)
  }
  const gaps=Array.from(grades.values()).filter(v=>v.length>=2).map(v=>Math.max(...v)-Math.min(...v))
  return gaps.length?Math.max(...gaps):null
}

// 엑셀 범위를 현재 학년 안에서만 적용한다. 빈칸은 건너뛰며 오류가 한 칸이라도 있으면 원본을 유지한다.
export function pasteGrid(values:Values, subjects:string[],columns:string[],row:number,col:number,raw:string) {
  if (raw.length>30000) throw new Error('한 학년의 숫자만 복사해 주세요.')
  const rows=raw.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(line=>line.split('\t'))
  if (row<0||col<0||row+rows.length>subjects.length||rows.some(r=>col+r.length>columns.length))
    throw new Error('붙여넣을 범위가 현재 학년의 표를 벗어납니다. 시작 칸을 확인해 주세요.')
  const next={...values}
  let count=0
  rows.forEach((r,y)=>r.forEach((cell,x)=>{
    const value=cell.trim()
    if (!value) return
    const subject=subjects[row+y], c=columns[col+x]
    if (!validGoal(value)) throw new Error(c+' '+subject+'에 0~2,000 사이의 정수를 입력해 주세요.')
    next[keyOf(c,subject)]=value
    count++
  }))
  if (!count) throw new Error('복사한 범위에 숫자가 없습니다.')
  return {next,count}
}
