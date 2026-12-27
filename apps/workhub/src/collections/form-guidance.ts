import type { Field } from './quick-form'

// 입력 위치의 종류만 저장한다. 이름이나 답변을 안내 문구로 복사하지 않는다.
const guides = {
  training: {
    title: '추천 명단을 채울 수 있어요',
    note: '한 사람당 한 행입니다. 서명한 동의서는 따로 받아야 합니다.',
    teacher: '본인의 추천 정보를 입력하세요. 서명한 동의서는 별도로 제출하세요.',
  },
  book: {
    title: '도서 신청 내역을 모을 수 있어요',
    note: '한 사람당 한 권입니다. 취합 후 신청자와 결재자의 날인, 작성일을 원본에서 확인하세요.',
    teacher: '신청할 도서 한 권을 적어 주세요. 서명과 결재는 별도입니다.',
  },
  contest: {
    title: '참가 학생 명단을 채울 수 있어요',
    note: '제출 한 건에 학생 한 명입니다. 취합 후 학교명과 종목별 인원·순서를 확인하세요.',
    teacher: '참가 학생 한 명의 정보와 지도교사 정보를 구분해 입력하세요.',
  },
  entry: {
    title: '기존 행 아래에 참가 정보를 모을 수 있어요',
    note: '제출 한 건에 참가자 한 명입니다. 취합 후 기존 예시와 순번을 확인하세요.',
    teacher: '참가자 한 명을 입력하세요. 여러 명이 함께 출품할 때는 담당자에게 알려 주세요.',
  },
  opinion: {
    title: '의견 표만 채울 수 있어요',
    note: '표 밖의 제목·날짜·작성자 정보는 그대로 둡니다. 전체 서류가 필요하면 파일로 받으세요.',
    teacher: '의견 표에 들어갈 내용만 입력하세요. 주소와 연락처는 적지 마세요.',
  },
  bylaw: {
    title: '날인 전 의견서를 만들 수 있어요',
    note: '소속·성명과 의견 표만 채웁니다. 날짜와 날인은 원본에서 직접 마무리하세요.',
    teacher: '소속과 의견을 입력하세요. 날짜와 날인은 별도입니다.',
  },
  checks: {
    title: '화면에서 바로 점검할 수 있어요',
    note: '선택한 칸만 표시합니다. 최종 제출 전 ‘아니오’ 항목은 원본 안내에 따라 다시 검토하세요.',
    teacher: '직접 확인한 항목마다 예 또는 아니오를 누르세요. 선택 항목은 해당할 때만 답하세요.',
  },
}
export function formGuide(fields?: Field[]) {
  const code = fields?.[0]?.id.split('_')[0]
  if (!code || !Object.hasOwn(guides,code) || !fields?.every(f => f.id.startsWith(code+'_'))) return
  return { code, ...guides[code as keyof typeof guides] }
}
