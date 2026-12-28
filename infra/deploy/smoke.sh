#!/bin/bash
# デプロイのあとの動作の確認（docs/infrastructure.md 3章）。画面・API・WebSocket に、使う人と同じ入口から届くかを見る。
#   infra/deploy/smoke.sh <画面の URL> <版の番号>
set -uo pipefail
url=${1:?画面の URL を渡す}
version=${2:?版の番号を渡す}
failed=0

expect() { # 名前 期待する値 実際の値
  if [ "$2" = "$3" ]; then
    echo "○ $1"
  else
    echo "::error::$1：$2 のはずが $3"
    failed=1
  fi
}
get() { curl -sS --max-time 10 --retry 3 --retry-all-errors "$@"; }
status() { curl -s -o /dev/null --max-time 10 -w '%{http_code}' "$@"; }

expect "画面が開く" 1 "$(get "$url/" | grep -c 'id="root"')"
# どのサーバーにつながっても、新しい版を返す
for i in 1 2 3 4 5 6; do
  expect "API の版（$i 回目）" "$version" "$(get "$url/api/health" | jq -r .version)"
done
expect "ログインしていなければ API は断る" 401 "$(status "$url/api/me")"
expect "ログインしていなければ WebSocket は断る" 401 "$(status --http1.1 "$url/ws" \
  -H "Origin: $url" -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: c21va2UtdGVzdC1rZXkhIQ==')"
exit "$failed"
