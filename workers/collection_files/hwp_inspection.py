"""기존 작업자 import 경로를 유지하는 공용 문서 검사 코어 연결."""
import sys
from apps.main.api.collections._inspection import hwp_inspection as _implementation

sys.modules[__name__] = _implementation
