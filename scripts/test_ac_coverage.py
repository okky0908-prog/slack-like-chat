"""scripts/ac_coverage.py のテスト（python3 -m unittest discover -s scripts）"""

import contextlib
import io
import tempfile
import unittest
from pathlib import Path

import ac_coverage

FEATURES = """\
# 機能の決まりごと

| ID | 条件 |
|---|---|
| AC-C-1 | ログインしていない人は使えない |
| AC-C-2 | 参加していない会話は同じ応答 |

### F-01 新規登録

| ID | 条件 |
|---|---|
| AC-F01-1 | 登録できる |
| AC-F01-2 | 同じメールは登録できない |
| AC-F02-1 | ログインできる |

本文の中の AC-F01-1 は数えない。
"""


class AcCoverageTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.write("docs/features.md", FEATURES)

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, path, text):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text, encoding="utf-8")

    def run_main(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = ac_coverage.main(["--root", str(self.root), *args])
        return code, out.getvalue()

    def test_表の行のIDだけを_書かれた順に読む(self):
        ids = ac_coverage.read_ac_ids(self.root / "docs/features.md")

        self.assertEqual(ids, ["AC-C-1", "AC-C-2", "AC-F01-1", "AC-F01-2", "AC-F02-1"])

    def test_Javaの下線の形と_TypeScriptのハイフンの形の両方を数える(self):
        self.write(
            "backend/src/test/java/a/HealthTest.java",
            "void AC_C_1_ログインなしで使える() {}\nvoid AC_F01_1_AC_F01_2_登録() {}\n",
        )
        self.write("frontend/src/login.test.tsx", "it('AC-F02-1 ログインできる', () => {})\n")

        found = ac_coverage.find_test_ids(self.root)

        self.assertEqual(set(found), {"AC-C-1", "AC-F01-1", "AC-F01-2", "AC-F02-1"})

    def test_コメントの中のIDは数えない(self):
        # 「AC-F02-3 は段階2 で確かめる」のような覚え書きを、テストのある AC に数えないため
        self.write(
            "backend/src/test/java/a/StompTest.java",
            "/** AC_C_2 の一部 */\n"
            "/*\n * AC_F01_2 は段階2 で確かめる\n */\n"
            "void AC_C_1_x() {} // AC-F02-1 は段階2\n"
            "  // AC-F01-1 はあとで\n",
        )
        # 文字列の中の `//` と `/*` は、コメントの始まりではない
        self.write(
            "frontend/e2e/a.spec.ts",
            "const files = glob('/src/*.ts')\n"
            "test('AC-F02-1 http://localhost/ を開く', () => {})\n",
        )

        found = ac_coverage.find_test_ids(self.root)

        self.assertEqual(found, {"AC-C-1": ["backend/src/test/java/a/StompTest.java:5"],
                                 "AC-F02-1": ["frontend/e2e/a.spec.ts:2"]})

    def test_テストのファイルでないものと_node_modulesは数えない(self):
        self.write("backend/src/main/java/a/Main.java", "// AC_C_1\n")
        self.write("frontend/src/login.tsx", "// AC-C-1\n")
        self.write("frontend/node_modules/x/a.test.ts", "// AC-C-1\n")

        self.assertEqual(ac_coverage.find_test_ids(self.root), {})

    def test_テストのないACを一覧にし_落とさない(self):
        self.write("backend/src/test/java/a/HealthTest.java", "void AC_C_1_x() {}\n")

        code, out = self.run_main()

        self.assertEqual(code, 0)
        self.assertIn("テストのある AC：1 / 5", out)
        self.assertIn("AC-F01-2", out)
        self.assertNotIn("- AC-C-1", out)

    def test_機能を指定すると_その機能のACだけを数える(self):
        self.write("backend/src/test/java/a/HealthTest.java", "void AC_F01_1_x() {}\n")

        code, out = self.run_main("F01")

        self.assertEqual(code, 0)
        self.assertIn("テストのある AC：1 / 2", out)
        self.assertNotIn("AC-F02-1", out)

    def test_featuresにないIDがテストにあれば_場所を出して落とす(self):
        self.write("frontend/src/a.test.ts", "it('AC-F01-9 書き間違い', () => {})\n")

        code, out = self.run_main()

        self.assertEqual(code, 1)
        self.assertIn("AC-F01-9", out)
        self.assertIn("frontend/src/a.test.ts:1", out)


if __name__ == "__main__":
    unittest.main()
