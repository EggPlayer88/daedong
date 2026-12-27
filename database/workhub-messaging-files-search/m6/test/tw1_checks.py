"""시간표 TW1과 메신저가 함께 설치된 경우에만 쓸 읽기 전용 점검표를 따로 만든다."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
TW1 = ROOT / 'database/workhub-timetable/tw1'
PLAN = 'workhub_private.t2_publish_plan('
# TW1-00 및 TW1-02가 지정하는 단 하나의 계획 함수 원문만 대조한다.
BEFORE = '9590c3611beb2d233fe3c22241d31d66'
AFTER = '12dea2fa8d762b76756427f14528dd95'


def timetable(step):
    path, = TW1.glob('TW1-' + step + '_*.sql')
    return path.read_text(encoding='utf8')


def render(source):
    before, install, after = [timetable(step) for step in ('00', '01', '02')]
    for sql, expected in ((before, BEFORE), (install, BEFORE), (install, AFTER), (after, AFTER)):
        if PLAN not in sql or sql.count("'" + expected + "'") != 1:
            raise ValueError('TW1 점검본이 달라졌습니다. 합성 DB에서 새 조합을 확인하세요.')
    # 실DB를 읽어 기댓값을 만들지 않는다. 다른 함수나 기존 승인본도 변경하지 않는다.
    old = '["body","' + BEFORE + '"]'
    new = '["body","' + AFTER + '"]'
    if source.count(PLAN) != 1 or source.count(old) != 1 or source.count(BEFORE) != 1 or AFTER in source:
        raise ValueError('선행 통합 점검표의 계획 함수 기준을 확인하세요.')
    return '-- TW1-01 적용 후 전용. 원본 18행과 TW1-02를 모두 대조한다.\n' + source.replace(old, new)


def export():
    files = {}
    for name in ('INT-26', 'MR1-02c', 'M6-02c', 'M6F-02c'):
        source, = (ROOT / 'database').glob('*/*/' + name + '_*.sql')
        files[name] = render(source.read_text(encoding='utf8'))
    folder = ROOT / 'dist/workhub-messaging-tw1'
    folder.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        path = folder / (name + '_with_TW1.sql')
        if not path.exists():
            with path.open('x', encoding='utf8', newline='\n') as stream:
                stream.write(text)
        if path.read_text(encoding='utf8') != text:
            raise ValueError('기존 사본은 덮어쓰지 않습니다. ' + str(path))
        print(path)


if __name__ == '__main__':
    export()
