import { hoursTotals, type HoursItem } from './analysis'
import { keyOf } from './register'
import type { Curriculum } from './curriculum'
import overview from './overview.css?inline'

type Props = {
  classes: string[]
  items: HoursItem[]
  curriculum?: Curriculum
  selected?: HoursItem
  onInspect: (item: HoursItem, el: HTMLButtonElement) => void
}

export const signed = (n:number|null) => n===null?'—':n>0?'+'+n:String(n)
export function formula(c:Curriculum|undefined, item:HoursItem) {
  const row=c?.rows.find(r=>String(r.grade)===item.className.split('-')[0] && r.subject===item.subject)
  if (!c?.termWeeks || row?.firstWeekly==null || row.weekly==null) return ''
  return '학교 목표 · 1학기 '+row.firstWeekly+' × '+c.termWeeks+' + 2학기 '+row.weekly+' × '+c.termWeeks+' = '+row.annual+'시간'
}

// 학급마다 같은 열을 유지해 화면이 좁아져도 네 값을 옆으로 넘기지 않고 읽는다.
export function HoursOverview({ classes,items,curriculum,selected,onInspect }:Props) {
  const grades=[...new Set(classes.map(c=>c.split('-')[0]))]
  const byClass=new Map(classes.map(c=>[c,items.filter(i=>i.className===c)]))
  return <div className="hr-overview">
    <style>{overview}</style>
    {grades.map(grade=>{
      const groups=classes.filter(c=>c.startsWith(grade+'-')&&byClass.get(c)?.length)
      if (!groups.length) return null
      const order=curriculum?.rows.filter(r=>String(r.grade)===grade).map(r=>r.subject)??[]
      const rank=(s:string)=>order.indexOf(s)<0?order.length:order.indexOf(s)
      return <section key={grade} className="hr-grade" aria-label={grade+'학년 시수 현황'}>
        {groups.map(group=>{
          const rows=byClass.get(group)!.sort((a,b)=>rank(a.subject)-rank(b.subject))
          const {missing,count}=hoursTotals(rows)
          const name=group.replace('-','학년 ')+'반'
          return <section key={group} className="hr-class">
            <div className="hr-class-title">
              <h3>{name}</h3>
              <span className={missing?'hr-short':count?'hr-met':'hr-muted'}>
                {missing?'부족 '+missing+'시간':count?'비교 교과 충족':'목표 미설정'}
              </span>
            </div>
            <table aria-label={name+' 교과별 누계와 목표'}>
              <thead><tr><th scope="col">교과</th><th scope="col">누계</th><th scope="col">학년 말</th>
                <th scope="col">목표</th><th scope="col" title="학년 말 예상 − 연간 목표">차이</th></tr></thead>
              <tbody>{rows.map(i=>{
                const label=group+' '+i.subject+' 누계 '+i.completed+'시간, 학년 말 예상 '+i.projected+'시간, '+
                  (i.target===null?'목표 미설정':'목표 '+i.target+'시간, 차이 '+signed(i.delta)+'시간')
                return <tr key={keyOf(group,i.subject)} data-status={i.status} data-active={i===selected}>
                  <th scope="row"><button type="button" aria-label={label+' 상세'} title={formula(curriculum,i)||label}
                    aria-expanded={i===selected} onClick={e=>onInspect(i,e.currentTarget)}>{i.subject}</button></th>
                  <td>{i.completed}</td><td><b>{i.projected}</b></td><td>{i.target??'—'}</td>
                  <td><span className={'hr-tag hr-'+i.status}>{signed(i.delta)}</span></td>
                </tr>
              })}</tbody>
            </table>
          </section>
        })}
      </section>
    })}
  </div>
}
