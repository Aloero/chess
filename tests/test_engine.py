import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
ENGINE = ROOT / "chess"


def run_engine(commands: str) -> str:
    proc = subprocess.run(
        [str(ENGINE)],
        input=commands,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=ROOT,
        check=True,
    )
    return proc.stdout


class EngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not ENGINE.exists():
            raise unittest.SkipTest("engine binary not built; run `make` first")

    def test_perft_depth2(self):
        out = run_engine("position startpos\nperft 2\nquit\n")
        self.assertIn("nodes 400", out)

    def test_bestmove_format(self):
        out = run_engine("position startpos\nlegal\nquit\n")
        self.assertIn("legal", out)


if __name__ == "__main__":
    unittest.main()
