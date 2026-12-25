import type { AnswerSegment, AssistantIntent } from '../assistant/contracts'

// 출처가 하나도 없는 규정 질문을 일반 대화와 구분하는 표시 전용 단서다.
export function isKnowledgeQuestion(intent: AssistantIntent, prompt: string) {
  return intent === 'school_advice' && /학교\s*자료|규정|학칙|제\s*\d+\s*조|시행일|시행\s*세칙/.test(prompt)
}

// 답변의 문구와 줄바꿈은 그대로 두고, 이미 적힌 항목명에만 강조를 더한다.
const section = /(^|\n)([ \t]*(?:결론|적용\s*조건|적용\s*대상|예외|근거\s*위치)[ \t]*[:：])/g
function answerText(text: string) {
  return text.split(section).map((piece, i) => i % 3 === 2 ? <strong key={i}>{piece}</strong> : piece)
}

export function KnowledgeAnswer({ segment, first }: { segment: AnswerSegment; first: boolean }) {
  const sources = segment.citations.filter(row => row.reference.kind === 'knowledge')
  const documents = new Set(sources.map(row => JSON.stringify(row.reference)))
  const explicit = /(?:^|\n)[ \t]*적용\s*(?:조건|대상)[ \t]*[:：]/.test(segment.text)
  return <>
    {first && sources.length > 0 && !/^\s*(?:결론|적용\s*(?:조건|대상)|예외|근거)/.test(segment.text) && <strong>결론</strong>}
    <p className="assistant-text">{answerText(segment.text)}</p>
    {!sources.length
      ? <p className="assistant-hint assistant-no-source"><strong>확인 필요</strong> · 이 문단에 학교 자료 인용이 없어 학교 규정으로 확정할 수 없습니다.</p>
      : documents.size > 1
        ? <p className="assistant-hint"><strong>적용 조건 확인</strong> · 이 문단의 원문별 시행일과 대상을 대조해 주세요. 내용이 다르면 해당 항목은 확인이 필요합니다.</p>
        : !explicit && <p className="assistant-hint"><strong>적용 조건</strong> · 원문에서 해당 판의 적용 기간과 대상을 확인해 주세요.</p>}
  </>
}
