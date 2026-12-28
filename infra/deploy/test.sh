#!/bin/bash
# ecs.sh のテスト。AWS の代わりに、決めた答えを返す偽物の aws を使う
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"
cat >"$work/bin/aws" <<'AWS'
#!/bin/bash
case "$2" in
  describe-task-definition)
    echo '{"taskDefinitionArn":"old","revision":1,"status":"ACTIVE","family":"slack-chat-api","cpu":"512","containerDefinitions":[{"name":"api","image":"repo:old","environment":[{"name":"A","value":"1"}]}]}'
    ;;
  register-task-definition)
    echo "$4" >"$WORK/registered"
    echo "arn:aws:ecs:x:1:task-definition/slack-chat-api:2"
    ;;
  update-service) echo "$*" >"$WORK/updated" ;;
  describe-services)
    # 呼ばれるたびに、STATES の次の状態を返す（最後の状態は続く）
    n=$(cat "$WORK/calls" 2>/dev/null || echo 0)
    echo $((n + 1)) >"$WORK/calls"
    read -ra states <<<"$STATES"
    state=${states[$((n < ${#states[@]} ? n : ${#states[@]} - 1))]}
    old='{"taskDefinition":"old","rolloutState":"COMPLETED"}'
    new='{"taskDefinition":"arn:aws:ecs:x:1:task-definition/slack-chat-api:2","rolloutState":"'$state'"}'
    [ "$state" = GONE ] && echo "[{\"deployments\":[$old]}]" || echo "[{\"deployments\":[$new,$old]}]"
    ;;
esac
AWS
chmod +x "$work/bin/aws"
failed=0

try() { # 名前 ECS の状態の移り変わり 期待する終わり方 期待する文
  rm -f "$work/calls"
  local out code
  out=$(PATH="$work/bin:$PATH" WORK=$work STATES=$2 INTERVAL=0 TRIES=5 "$here/ecs.sh" repo:new 2>&1)
  code=$?
  if [ "$code" = "$3" ] && grep -q "$4" <<<"$out"; then
    echo "○ $1"
  else
    printf '× %s（終わり方 %s）\n%s\n' "$1" "$code" "$out"
    failed=1
  fi
}

try "入れ替われば成功" "IN_PROGRESS IN_PROGRESS COMPLETED" 0 "入れ替わった"
try "起動に失敗したら失敗" "IN_PROGRESS FAILED" 1 "前の版に戻した"
try "前の版に戻り終えていても失敗" "IN_PROGRESS GONE" 1 "前の版に戻した"
try "時間内に終わらなければ失敗" "IN_PROGRESS" 1 "時間内に入れ替わらなかった"

expected='{"family":"slack-chat-api","cpu":"512","containerDefinitions":[{"name":"api","image":"repo:new","environment":[{"name":"A","value":"1"}]}]}'
if [ "$(jq -c . "$work/registered")" = "$expected" ] && grep -q "slack-chat-api:2" "$work/updated"; then
  echo "○ イメージだけを変えた版を登録し、その版に入れ替える"
else
  echo "× 登録した中身：$(cat "$work/registered")"
  failed=1
fi
exit "$failed"
