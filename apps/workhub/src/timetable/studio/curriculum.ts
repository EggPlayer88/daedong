import { addDays, range, record } from '../../neis/contracts'
import type { Register, Values } from './register'

export type CurriculumRow = { grade: number; subject: string; annual: number | null; weekly: number | null; firstWeekly?: number }
export type Curriculum = {
  year: number; source: string; weeklySource: string; rows: CurriculumRow[]
  termWeeks?: number
  activityTotals?: Record<string,number>
  // 교육과정 원본은 그대로 두고 관리자가 확정한 학급별 주당 시수만 따로 둔다.
  classTargets?: ReadonlyMap<string,CurriculumRow>
}

export function schoolRow(c:Curriculum|undefined,group:string,subject:string) {
  return c?.classTargets?.get(group+'/'+subject) ?? c?.rows.find(row=>row.grade===Number(group.split('-')[0])&&row.subject===subject)
}

const label = (s:unknown):s is string => typeof s==='string' && s.trim()===s && s.length>0 && s.length<=200 && !/[\u0000-\u001f\u007f]/u.test(s)
const hours = (v:unknown,max:number):v is number => typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<=max
const onlyFields = (row:Record<string,unknown>, names:string[]) =>
  Object.keys(row).length===names.length && names.every(name=>Object.hasOwn(row,name))

// 과거 버전 응답이나 검증할 수 없는 부속 자료 때문에 시간표 열람이 중단되지 않게 한다.
export function readCurriculum(input:unknown, year:number, grades:Set<number>):Curriculum | undefined {
  if (!input) return
  try {
    const c=record(input)
    const fields=['year','source','weeklySource','rows']
    const hasTotals=Object.hasOwn(c,'activityTotals')
    if(hasTotals) fields.push('activityTotals')
    let weeks:number|undefined
    if(Object.hasOwn(c,'termWeeks')){
      if(!hours(c.termWeeks,26)||c.termWeeks===0)return
      weeks=c.termWeeks
      fields.push('termWeeks')
    }
    if(!onlyFields(c,fields))return
    if(c.year!==year || !label(c.source) || !label(c.weeklySource) || !Array.isArray(c.rows) || !c.rows.length || c.rows.length>500) return
    const seen=new Set<string>(), rows:CurriculumRow[]=[]
    const rowFields=['grade','subject','annual','weekly']
    if(weeks!==undefined)rowFields.push('firstWeekly')
    for(const item of c.rows){
      const row=record(item)
      if(!onlyFields(row,rowFields))return
      const {grade,subject,annual,weekly,firstWeekly}=row
      if(typeof grade!=='number'||!grades.has(grade)||!label(subject)||subject.includes('/')||
        (annual!==null&&!hours(annual,2000))||(weekly!==null&&!hours(weekly,50))||
        (annual===null&&weekly===null)||seen.has(grade+'/'+subject))return
      seen.add(grade+'/'+subject)
      if(weeks!==undefined){
        // 한 학기만 개설된 경우의 0과 미입력을 구분하고, 서버의 계산 결과까지 검산한다.
        if(!hours(firstWeekly,50)||weekly===null||annual!==firstWeekly*weeks+weekly*weeks)return
        rows.push({grade,subject,annual,weekly,firstWeekly})
      }else rows.push({grade,subject,annual,weekly})
    }
    const result:Curriculum={year,source:c.source,weeklySource:c.weeklySource,rows}
    if(weeks!==undefined)result.termWeeks=weeks
    if(hasTotals){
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
    const n=curriculum.classTargets?.get(key)?.annual??annual.get(key.replace(/-\d+\//,'/'))
    if(n!=null)next[key]=String(n)
  }
  return next
}

// 오늘 진행 중인 수업은 예정에 둔다. 학년도 시작 전에는 3월 1일 수업도 누계 0이 되게 한다.
export function currentRegister(register:Register, today:string):Register {
  const {from} = range('classes',today,register.year)
  const previous = addDays(today<=from ? from : today,-1)
  const cutoff = previous>register.coverageEnd ? register.coverageEnd : previous
  return {...register,cutoff}
}
