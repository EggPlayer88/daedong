import type { AnswerSegment, AssistantIntent } from '../assistant/contracts'

// 출처가 하나도 없는 규정 질문을 일반 대화와 구분하는 표시 전용 단서다.
export function isKnowledgeQuestion(intent: AssistantIntent, prompt: string) {
  return intent === 'school_advice' && /학교\s*자료|규정|학칙|제\s*\d+\s*조|시행일|시행\s*세칙|업무\s*(?:매뉴얼|편람|인수인계|분장)|교육청\s*지침|연간\s*계획/.test(prompt)
}

// 답변의 문구와 줄바꿈은 그대로 두고, 이미 적힌 항목명에만 강조를 더한다.
const section = /(^|\n)([ \t]*(?:결론|적용\s*조건|적용\s*대상|예외|근거\s*위치)[ \t]*[:：])/g
function answerText(text: string) {
  return text.split(section).map((piece, i) => i % 3 === 2 ? <strong key={i}>{piece}</strong> : piece)
}

// 안내는 첫 학교 자료 인용 옆에 한 번만 둔다. 인용에 시행일과 대상은 들어 있지 않다.
export function knowledgeEvidence(segments: AnswerSegment[]) {
  const first = segments.findIndex(segment => segment.citations.some(row => row.reference.kind === 'knowledge'))
  const sources = segments.flatMap(segment => segment.citations.filter(row => row.reference.kind === 'knowledge'))
  return { first, multiple: new Set(sources.map(row => JSON.stringify(row.reference))).size > 1 }
}

export function KnowledgeAnswer({ segment, first, multiple }: { segment: AnswerSegment; first: boolean; multiple: boolean }) {
  return <>
    <p className="assistant-text">{answerText(segment.text)}</p>
    {!segment.citations.length && <p className="assistant-hint assistant-no-source">확인 필요 · 인용 없음</p>}
    {first && <p className="assistant-hint"><strong>적용 조건 확인</strong> · 인용한 판이 시행 전이거나 만료됐을 수 있습니다. 원문에서 시행일과 적용 대상을 확인해 주세요.{multiple && ' 자료마다 내용이 다르면 해당 항목을 대조해 주세요.'}</p>}
  </>
}
