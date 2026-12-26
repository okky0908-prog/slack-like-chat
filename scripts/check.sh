#!/bin/bash
# PR を出す前の確認をまとめて流す（CLAUDE.md 1章）。main から変えた側だけを、並行で流す。
# 両方に関わるファイル（compose.yaml・CI の設定など）を変えたときは、両方を流す。文書だけなら、どちらも流さない
#   scripts/check.sh            変えた側だけ
#   scripts/check.sh all        両方
#   scripts/check.sh frontend   画面だけ（backend ならサーバーだけ）
# 通ったものは1行、落ちたものは終わりの40行を出す。E2E は流さない（変えた画面に関わるものを別に流す）
set -u
cd "$(dirname "$0")/.." || exit 1

target=${1:-changed}
case "$target" in
  changed)
    base=$(git merge-base origin/main HEAD) || exit 1
    # まだ git に足していないファイルも数える
    files=$(git diff --name-only "$base"; git ls-files --others --exclude-standard)
    ;;
  all) files=$'backend/\nfrontend/' ;;
  backend | frontend) files="$target/" ;;
  *)
    echo "使い方：scripts/check.sh [all|backend|frontend]" >&2
    exit 2
    ;;
esac
# backend/・frontend/・db/・scripts/ と文書のほかは、どちらに響くか分からないので両方とみなす
if grep -vE '^((backend|frontend|db|scripts|docs|mockup)/|[^/]*\.md$|\.github/[^/]*\.md$|$)' <<<"$files" | grep -q .; then
  files=$'backend/\nfrontend/'
fi
changed() { grep -q "^$1/" <<<"$files"; }

logs=$(mktemp -d)
names=()
pids=()
run() { # 名前 フォルダー コマンド…
  local name=$1 dir=$2
  shift 2
  (cd "$dir" && "$@") >"$logs/${#names[@]}" 2>&1 &
  pids+=($!)
  names+=("$name")
}

run "AC の対応" . python3 scripts/ac_coverage.py
run "scripts のテスト" . python3 -m unittest discover -s scripts
# db/ のイメージは、サーバーのテストが使う
if changed backend || changed db; then
  run "サーバー（整形・テスト・カバレッジ）" backend ./gradlew build
fi
if changed frontend; then
  run "画面の整形" frontend npm run --silent format:check
  run "画面の Lint" frontend npm run --silent lint
  run "画面の型とビルド" frontend npm run --silent build
  run "画面のテスト" frontend npm run --silent test:coverage
fi

if ! changed backend && ! changed db && ! changed frontend; then
  echo "－ サーバーと画面は変えていないので、流していない"
fi

failed=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then
    echo "○ ${names[$i]} $(grep -E '^ *Tests ' "${logs}/${i}" | tr -s ' ')"
  else
    failed=1
    echo "× ${names[$i]}（全文：${logs}/${i}）"
    tail -40 "${logs}/${i}"
  fi
done
exit $failed
