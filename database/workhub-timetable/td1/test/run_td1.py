"""격리 PostgreSQL 17 전용. 운영 연결 정보 없이 TR3까지 설치하고 TE1·TD1을 검사한다."""
from pathlib import Path
import importlib.util
import os

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parents[2]
os.environ.setdefault("WORKHUB_DEPLOYMENT_TEST_PORT", "56645")


def baseline():
    spec = importlib.util.spec_from_file_location("td1_int22", ROOT / "database/workhub-current/int22/build_checks.py")
    chain = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(chain)
    return chain


def install_chain(chain):
    chain.T.tests()
    for folder, name in [(chain.HA, "HA1"), (chain.TA, "TA1")] + [
        (HERE.parent / name.lower(), name) for name in ("TM1", "TC1", "TE1")
    ]:
        chain.q(next(folder.glob(name + "-01_*.sql")).read_text("utf-8"))
    chain.run_checks("INT-25", next((HERE.parent / "te1").glob("INT-25_*.sql")).read_text("utf-8"))


def verify(chain, write=False):
    import build_integrated
    import dated_cases
    dated_cases.tests(chain.I, lambda: build_integrated.verify(chain, write=write))


def main():
    chain = baseline()

    def tests():
        install_chain(chain)
        verify(chain)

    chain.H.tests = tests
    chain.H.main()


if __name__ == "__main__":
    main()
