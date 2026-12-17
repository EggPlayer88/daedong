import { addDays } from '../../neis/contracts'
import { termFor, validDate } from './desk'
import type { HoursReport, HoursRow } from './analysis'

const days = '일월화수목금토'
const weekday = (date:string) => new Date(date+'T00:00:00Z').getUTCDay()
const pad = (n:number) => String(n).padStart(2,'0')
const offset: Record<string,number> = { 그제:-2, 그저께:-2, 어제:-1, 오늘:0, 내일:1, 모레:2, 글피:3 }
const dates = /(?:(\d{4})\s*(?:년|[./-])\s*|(?=\d{1,2}\s*[./월]))(\d{1,2})\s*(?:월|[./-])\s*(\d{1,2})(?:\s*일(?!요일))?|(그저께|그제|어제|오늘|내일|모레|글피)|(?:(지난|다음|이번)\s*주\s*)?([월화수목금토일])요일|(\d{1,2})\s*일(?!정|요일)/g

// 숫자 사이의 '-'는 학급과 ISO 날짜에 모두 쓰인다. 날짜와 교시부터 분리한다.
export function readAgentSlots(text:string, today:string, report:HoursReport, rows:HoursRow[]) {
  const term = termFor(report.year)
  const datesFound:string[] = [], groups:string[] = [], periods:number[] = []
  let error = ''
  const explicitYear = text.match(/(\d{4})학년도/)?.[1]
  if (explicitYear && Number(explicitYear)!==report.year) error = '조회할 학년도를 확인해 주세요.'
  const masked = text.replace(dates, (_,y,m,d,relative,week,day,partial,index) => {
    let date = ''
    if (relative) date = addDays(today,offset[relative])
    else if (day) {
      // 날짜 뒤에 붙인 요일은 새 날짜로 해석하지 않는다.
      const last = datesFound.at(-1)
      if (!week && last && /(?:일|오늘|내일|모레|\d)\s*\(?\s*$/.test(text.slice(0,index))) {
        if (weekday(last)!==days.indexOf(day)) error = '날짜와 요일이 일치하지 않아요.'
        return ' '
      }
      const target = (days.indexOf(day)+6)%7, current = (weekday(today)+6)%7
      const step = week==='지난' ? -7 : week==='다음' ? 7 : !week && target<current ? 7 : 0
      date = addDays(today,target-current+step)
    } else {
      const month = m ? Number(m) : Number((datesFound.at(-1)??today).slice(5,7))
      const year = y ? Number(y) : report.year + Number(month<3)
      date = year+'-'+pad(month)+'-'+pad(Number(d??partial))
    }
    if (!validDate(date,term)) error = report.year+'학년도 날짜를 확인해 주세요.'
    else datesFound.push(date)
    return ' '
  }).replace(/(\d+)\s*(?:학년\s*(\d+)\s*반|[-–]\s*(\d+)\s*반?)/g,(_,grade,num,n) => {
    const group = Number(grade)+'-'+Number(num??n)
    if (!report.items.some(item=>item.className===group)) error = '현재 시간표에 없는 학급이에요. 학년과 반을 확인해 주세요.'
    if (!groups.includes(group)) groups.push(group)
    return ' '
  })
  const withoutPeriods = masked.replace(/(?:(\d+)\s*(?:[,·와과랑]|하고)\s*)?(\d+)\s*교시/g,(_,first,slot) => {
    if (first) periods.push(Number(first))
    periods.push(Number(slot))
    return ' '
  })
  const maxPeriod=rows.reduce((n,r)=>Math.max(n,r[3]),1)
  if (periods.some(p=>p<1 || p>maxPeriod)) error = '교시는 1~'+maxPeriod+' 사이로 입력해 주세요.'
  return { dates: datesFound, groups, periods, maxPeriod, error, rest: withoutPeriods }
}

// 알려진 과목명만 인정한다. '중국어'를 '국어'로 잘못 배정하지 않는다.
export function namedSubjects(text:string, report:HoursReport): string[] {
  const clean = (s:string)=>s.normalize('NFC').replace(/[·ㆍ\s]/g,'')
  const subjects = Array.from(new Set(report.items.map(i=>i.subject))).sort((a,b)=>b.length-a.length)
  const found: {name:string;offset:number}[] = []
  let rest = text.replace(/[·ㆍ]/g,'').replace(/(시간표|교과|수업|시수)\s*정보/g,'$1')
  for (const name of subjects) {
    const label = clean(name)
    if (!label) continue
    const pattern = new RegExp(Array.from(label,c=>c.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')).join('\\s*'),'gu')
    rest = rest.replace(pattern,(raw,index)=>{
      const left=rest.slice(0,index), right=rest.slice(index+raw.length)
      if (/[가-힣A-Za-z]$/u.test(left) && !/(?:을|를|에서|교시|랑|와|과|하고|대신|보강|과목|교과|학년|반)$/.test(left)) return raw
      if (/^[가-힣A-Za-z]/u.test(right) && !/^(?:으로|로|대신|에서|을|를|랑|와|과|하고|수업|보강|시수|시간표|교환|변경|수정|바꿔|바꾸)/.test(right)) return raw
      found.push({name,offset:index})
      return ' '.repeat(raw.length)
    })
  }
  return found.sort((a,b)=>a.offset-b.offset).map(f=>f.name)
}
