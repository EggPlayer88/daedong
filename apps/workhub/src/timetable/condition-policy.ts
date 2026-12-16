import { timetableLabels } from './display-labels'
/** 일괄 입력과 AI 제안은 같은 수업·시간의 기존 선호를 낮추지 않는다. */
export const strongerPreferenceWeight = (current: number | undefined, proposed: number) => Math.max(current ?? 0, proposed)

/** 같은 이름은 검색 전에 구분하고 실제 원본 ID로 조건을 관리한다. */
export function conditionTargetLabels(resources: readonly { id: string; label: string }[]): Map<string, string> {
  return timetableLabels(resources)
}
