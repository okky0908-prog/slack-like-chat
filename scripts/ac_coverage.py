#!/usr/bin/env python3
"""受け入れ条件（AC）とテストの対応を数える（docs/test-plan.md 6章）。

docs/features.md の表にある AC の ID と、テストのファイルに書かれた ID を突き合わせ、
テストのない AC を一覧にする。

- テストの名前には ID を入れる。Java は `-` を使えないので `AC_F01_1`、TypeScript は `AC-F01-1` と書く。両方を数える
- テストのない AC があっても落とさない（作っている途中の AC があるため）
- features.md にない ID がテストにあれば、書き間違いなので落とす（終了コード 1）
- コメント（`//` と `/* */`）の中の ID は数えない。「段階2 で確かめる」のような覚え書きを、テストのある AC に数えないため

使い方：
    scripts/ac_coverage.py            # すべての AC
    scripts/ac_coverage.py F01 F02 C  # 指定した機能の AC だけ（段階の終わりの確かめに使う）
"""

import argparse
import re
import sys
from collections import defaultdict
from pathlib import Path

# features.md の表の行の先頭の ID（本文の中で触れた ID は数えない）
FEATURE_ROW = re.compile(r"^\|\s*(AC-(?:C|F\d+)-\d+)\s*\|")
# テストの中の ID。区切りはハイフンか下線。前後が英数字に続いていれば ID とみなさない
TEST_ID = re.compile(r"(?<![A-Za-z0-9])AC[-_](C|F\d+)[-_](\d+)(?![0-9])")

TEST_DIRS = ["backend/src/test", "frontend/src", "frontend/e2e", "e2e"]
TEST_FILE = re.compile(r"(Test\.java|\.(test|spec)\.(ts|tsx))$")
QUOTES = "'\"`"


def strip_comments(lines: list[str]) -> list[str]:
    """コメント（`//` と `/* */`）を除いた行。行の数は変えない

    文字列（'・"・`）の中の `//` と `/*` は、コメントの始まりとみなさない（`'https://…'`・`'src/*.ts'`）。
    テストの名前は文字列なので、その中の ID は残る
    """
    result = []
    in_block = False
    for line in lines:
        code = []
        quote = None
        i = 0
        while i < len(line):
            pair = line[i : i + 2]
            if in_block:
                if pair == "*/":
                    in_block = False
                    i += 2
                else:
                    i += 1
            elif quote:
                code.append(line[i])
                if line[i] == "\\":
                    code.append(line[i + 1 : i + 2])
                    i += 2
                    continue
                if line[i] == quote:
                    quote = None
                i += 1
            elif pair == "//":
                break
            elif pair == "/*":
                in_block = True
                i += 2
            else:
                if line[i] in QUOTES:
                    quote = line[i]
                code.append(line[i])
                i += 1
        result.append("".join(code))
    return result


def read_ac_ids(features: Path) -> list[str]:
    ids = []
    for line in features.read_text(encoding="utf-8").splitlines():
        match = FEATURE_ROW.match(line)
        if match:
            ids.append(match.group(1))
    return ids


def find_test_ids(root: Path) -> dict[str, list[str]]:
    """テストに書かれた ID と、書かれた場所（ファイル:行）"""
    found = defaultdict(list)
    for test_dir in TEST_DIRS:
        base = root / test_dir
        if not base.is_dir():
            continue
        for file in sorted(base.rglob("*")):
            if "node_modules" in file.parts or not file.is_file() or not TEST_FILE.search(file.name):
                continue
            text = file.read_text(encoding="utf-8")
            for number, line in enumerate(strip_comments(text.splitlines()), start=1):
                for match in TEST_ID.finditer(line):
                    ac_id = f"AC-{match.group(1)}-{match.group(2)}"
                    found[ac_id].append(f"{file.relative_to(root)}:{number}")
    return dict(found)


def feature_of(ac_id: str) -> str:
    return ac_id.split("-")[1]


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="受け入れ条件（AC）とテストの対応を数える")
    parser.add_argument("features", nargs="*", help="数える機能（F01・C など）。省くとすべて")
    parser.add_argument("--root", default=Path(__file__).resolve().parent.parent, type=Path)
    args = parser.parse_args(argv)

    all_ids = read_ac_ids(args.root / "docs/features.md")
    found = find_test_ids(args.root)

    targets = [i for i in all_ids if not args.features or feature_of(i) in args.features]
    missing = [i for i in targets if i not in found]

    scope = "、".join(args.features) if args.features else "すべて"
    print(f"対象：{scope}")
    print(f"テストのある AC：{len(targets) - len(missing)} / {len(targets)}")
    if missing:
        print("\nテストのない AC：")
        by_feature = defaultdict(list)
        for ac_id in missing:
            by_feature[feature_of(ac_id)].append(ac_id)
        for feature, ids in by_feature.items():
            print(f"- {feature}：" + "、".join(ids))

    unknown = {i: places for i, places in found.items() if i not in all_ids}
    if unknown:
        print("\nfeatures.md にない ID（書き間違い）：")
        for ac_id, places in sorted(unknown.items()):
            print(f"- {ac_id}：" + "、".join(places))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
