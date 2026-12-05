"""운영 DSN을 받지 않는 새 localhost PostgreSQL 17 합성 검증."""
from pathlib import Path
import os, sys, importlib.util
ROOT=Path(__file__).resolve().parents[4]
HERE=Path(__file__).resolve().parent
os.environ.setdefault('WORKHUB_DEPLOYMENT_TEST_PORT','55849')
spec=importlib.util.spec_from_file_location('xf1_nt1_base',ROOT/'database/workhub-notifications/nt1/build_checks.py')
B=importlib.util.module_from_spec(spec);spec.loader.exec_module(B)
sys.path.insert(0,str(HERE))
import xf1_cases as X
def tests():
 B.tests()
 X.configure(B.I)
 X.install_and_check()
 print('XF1 전체 PASS',B.H.PASS,'FAIL 0',flush=True)
B.H.tests=tests
if __name__=='__main__':B.H.main()
