"""수합 검사와 학교 자료 추출에 공통으로 쓰는 XLSX 자식 프로세스 환경."""
import os
from importlib.util import find_spec
from pathlib import Path


def xlsx_parser_env():
    allowed = {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ', 'PYTHONUTF8', 'PYTHONIOENCODING'}
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    # 배포 런타임이 찾은 lxml 설치 경로만 복원한다. 부모의 PYTHONPATH와 서버 키는 제외한다.
    package = find_spec('lxml')
    if package and package.origin and package.submodule_search_locations:
        root = str(Path(package.origin).resolve().parent.parent)
        if os.pathsep not in root:
            env['PYTHONPATH'] = root
    return env
