import { Action, SectionHeading, StatusTag, type Tone } from '../../../apps/workhub/src/design/Primitives'
import { Glyph } from '../../../apps/workhub/src/design/Symbol'

const colors = [['brand','주요 동작'],['ink','제목'],['body','본문'],['muted','보조 정보'],['success','완료'],['warning','대기'],['danger','긴급·오류'],['violet','보조 분류']]
export function Guide({ settings, home }: {settings:()=>void; home:()=>void}) {
  return <div className="guide">
    <header><h1>디자인 기준</h1><Action onClick={settings}><Glyph name="settings"/>화면 설정</Action></header>
    <section className="dd-panel">
      <SectionHeading>색상과 상태</SectionHeading>
      <div className="palette">{colors.map(([key,name])=><div key={key}><i style={{background:'var(--dd-'+key+')'}}/>{name}<small>--dd-{key}</small></div>)}</div>
      <div className="action-row">{([['info','다음 수업'],['success','제출'],['warning','미제출'],['danger','오늘 마감'],['neutral','완료']] as [Tone,string][]).map(([tone,name])=><StatusTag key={tone} tone={tone}>{name}</StatusTag>)}</div>
    </section>
    <section className="dd-panel">
      <SectionHeading>글자와 간격</SectionHeading>
      <div className="type-scale">
        <div><strong>오늘의 업무</strong>화면 제목 · 30</div>
        <div><strong>오늘 수업</strong>영역 제목 · 20</div>
        <div><strong>교과 협의회</strong>본문 · 16</div>
        <div><strong>본관 회의실</strong>보조 정보 · 14</div>
      </div>
      <small>기본 크기 기준 · 카드 안쪽 24px · 카드 간격 20px · 버튼 높이 44px 이상</small>
    </section>
    <section className="dd-panel">
      <SectionHeading>동작과 이동</SectionHeading>
      <div className="action-row">
        <Action kind="solid" onClick={home}>홈 보기 <Glyph name="next"/></Action><Action onClick={settings}>화면 설정</Action>
        <Action kind="plain" onClick={home}>돌아가기</Action><Action disabled>전송</Action>
      </div>
      <small>한 영역의 주요 동작은 하나만 강조합니다. 전송·공개·승인은 마지막에 직접 확인합니다.</small>
    </section>
  </div>
}
