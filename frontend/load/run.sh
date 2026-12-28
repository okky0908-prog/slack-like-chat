#!/bin/bash
# 負荷テスト（docs/test-plan.md 9章）を、手元の2台構成で流す。先に backend で ./gradlew bootJar をしておく。
#   load/run.sh up            作る（開発用とは別のコンテナと DB）。データも入れる
#   load/run.sh run [名前]     流す。結果は load/results/<名前>.txt。WARMUP・DURATION・VUS・POSTS_PER_SECOND で変えられる
#   PROFILE_CACHE=false load/run.sh up   プロフィールのキャッシュを切って、サーバーだけ作り直す
#   load/run.sh down          すべて消す（負荷テスト用のものだけ）
set -eu
cd "$(dirname "$0")"
compose() { docker compose -p chat-load -f ../../compose.yaml -f compose.yaml --project-directory ../.. "$@"; }
sql() { compose exec -T postgres psql -U chat -d chat -v ON_ERROR_STOP=1 -q "$@"; }

case "${1:-}" in
  up)
    compose --profile servers up -d --wait --build
    if [ "$(sql -tAc "SELECT count(*) FROM users WHERE username LIKE 'load%'")" -lt 500 ]; then
      # 前にデータの投入だけ失敗したときは、登録が残っているので飛ばす
      if [ "$(sql -tAc "SELECT count(*) FROM users WHERE username = 'load0001'")" -eq 0 ]; then
        jar=$(mktemp)
        curl -sf -c "$jar" http://localhost:8080/api/health >/dev/null
        curl -sf -b "$jar" -H "X-XSRF-TOKEN: $(awk '$6 == "XSRF-TOKEN" {print $7}' "$jar")" -H 'Content-Type: application/json' \
          -d '{"username":"load0001","password":"correct horse"}' http://localhost:8080/api/auth/signup >/dev/null
        rm "$jar"
      fi
      sql <seed.sql
    fi
    ;;
  run)
    mkdir -p results
    out=results/${2:-latest}.txt
    sql -c "SELECT pg_stat_statements_reset()" >/dev/null
    compose --profile load run --rm k6 >"$out" 2>&1 || echo "基準に届かなかったか、途中で失敗した（${out}）"
    {
      echo
      echo "DB の問い合わせ（合計時間の長い順）"
      sql -c "SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time::numeric, 2) AS mean_ms, rows,
                left(regexp_replace(query, '\s+', ' ', 'g'), 150) AS query
              FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 15"
      echo "DB の問い合わせの合計と、プロフィールを読む問い合わせ"
      sql -c "SELECT count(*) AS kinds, sum(calls) AS calls, round(sum(total_exec_time)) AS total_ms FROM pg_stat_statements"
      sql -c "SELECT calls, rows, round(total_exec_time) AS total_ms FROM pg_stat_statements
              WHERE query ~ 'avatar_key' AND query ~ '^select' AND query ~ 'where .*users.*id.* in' ORDER BY calls DESC LIMIT 3"
    } >>"$out"
    echo "$out"
    ;;
  down) compose --profile servers --profile load down -v ;;
  *)
    sed -n '2,7p' run.sh
    exit 2
    ;;
esac
