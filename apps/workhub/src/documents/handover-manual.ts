// 문서 본문용 시작 항목이다. 담당 변경·수락이나 학교 규정을 대신 기록하지 않는다.
export const HANDOVER_MANUAL_SECTIONS = [
  '업무 개요',
  '연간 일정',
  '처리 순서',
  '참고 문서',
  '미결 사항',
  '담당·연락',
] as const

export const HANDOVER_MANUAL_BODY = HANDOVER_MANUAL_SECTIONS.join('\n\n\n') + '\n\n'

export function isHandoverManualBody(body: string): boolean {
  const headings = new Set(body.split(/\r?\n/).map(line => line.trim()))
  return HANDOVER_MANUAL_SECTIONS.every(section => headings.has(section))
}

export const HANDOVER_MANUAL_AI_GUIDANCE = '인수인계 매뉴얼 초안입니다. 입력에 확인된 내용만 정리하고, 이름·연락처·일정·규정·처리 결과를 추정하지 마세요. 비어 있는 항목은 빈칸으로 남기고, 담당 변경·인계·수락이 완료됐다고 쓰지 마세요.'
