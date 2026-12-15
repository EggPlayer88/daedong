import { record } from '../../neis/contracts'
import type { Values } from './register'

export type CurriculumRow = { grade: number; subject: string; annual: number | null; weekly: number | null }
export type Curriculum = {
  year: number; source: string; weeklySource: string; rows: CurriculumRow[]
  activityTotals?: Record<string,number>
}

const label = (s:unknown):s is string => typeof s==='string' && s.trim()===s && s.length>0 && s.length<=200 && !/[\u0000-\u001f\u007f]/u.test(s)
const hours = (v:unknown,max:number):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=max

// 과거 버전 응답이나 검증할 수 없는 부속 자료 때문에 시간표 열람이 중단되지 않게 한다.
export function readCurriculum(input:unknown, year:number, grades:Set<number>):Curriculum | undefined {
  if (!input) return
  try {
    const c=record(input)
    if(c.year!==year || !label(c.source) || !label(c.weeklySource) || !Array.isArray(c.rows) || !c.rows.length || c.rows.length>500) return
    const seen=new Set<string>(), rows:CurriculumRow[]=[]
    for(const item of c.rows){
      const {grade,subject,annual,weekly}=record(item)
      if(typeof grade!=='number'||!grades.has(grade)||!label(subject)||subject.includes('/')||
        (annual!==null&&!hours(annual,2000))||(weekly!==null&&!hours(weekly,50))||
        (annual===null&&weekly===null)||seen.has(grade+'/'+subject))return
      seen.add(grade+'/'+subject)
      rows.push({grade,subject,annual,weekly})
    }
    const result:Curriculum={year,source:c.source,weeklySource:c.weeklySource,rows}
    if(c.activityTotals!==undefined){
      const activities=record(c.activityTotals)
      if(Object.keys(activities).length!==grades.size)return
      const totals:Record<string,number>={}
      for(const grade of grades){
        const n=activities[String(grade)]
        if(!hours(n,2000))return
        totals[grade]=n
      }
      result.activityTotals=totals
    }
    return result
  }catch{return}
}

export function fillSchoolGoals(values:Values, curriculum?:Curriculum) {
  const next={...values}
  if (!curriculum) return next
  const annual = new Map(curriculum.rows.map(row=>[row.grade+'/'+row.subject,row.annual]))
  for(const [key,value] of Object.entries(values)){
    if (value!=='') continue
    const n=annual.get(key.replace(/-\d+\//,'/'))
    if(n!=null)next[key]=String(n)
  }
  return next
}
