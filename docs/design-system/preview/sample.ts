// 모든 수치와 인물은 화면 비교를 위해 만든 예시이며, 운영 앱의 자료나 정책을 읽지 않는다.
export const title = '1학기 현장체험학습 계획서'
export const due = '4월 15일 (수) 16:00'
export const people = ['이서연', '김지호', '최하윤', '박도현', '윤수빈', '오서준', '장가은', '한지민', '정유진']
  .map((name, i) => ({ name, group: (Math.floor(i / 3) + 1) + '학년 ' + (i % 3 + 1) + '반', file: ['hwpx', 'xlsx', '', 'hwpx', 'hwpx', '', 'xlsx', '', 'hwpx'][i],
    time: ['09:21', '09:14', '', '08:55', '08:47', '', '08:32', '', '08:15'][i] }))
export const pending = people.filter(p => !p.file)
export const received = people.filter(p => p.file)
export const reminder = '선생님, 안녕하세요. 오늘 오후 4시까지 1학기 현장체험학습 계획서를 자료 수합에 제출해 주세요. 감사합니다.'
export const lessons = [
  ['1교시', '2학년 1반', '수학', '2-1 교실', '종료'],
  ['2교시', '2학년 3반', '수학', '2-3 교실', '다음 수업'],
  ['4교시', '1학년 2반', '수학', '1-2 교실', '예정'],
  ['6교시', '2학년 2반', '동아리', '수학실', '예정'],
]
export const events = [
  ['12:40', '학생자치회 회의', '학생회실', 'info'],
  ['15:30', '2학년 교과 협의회', '본관 회의실', 'success'],
  ['16:20', '학부모 상담', '상담실', 'assistant'],
]
export const tasks = [
  { title: '수행평가 채점 마무리', when: '오늘', done: false },
  { title: '수학여행 안전교육 자료 확인', when: '오늘', done: false },
  { title: '연구 수업 지도안 정리', when: '내일', done: false },
  { title: '학급 출결 확인', when: '', done: true },
]
export type OpenInfo = (heading: string, lines: string[]) => void
