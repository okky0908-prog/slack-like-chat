#!/bin/bash
# ECS の API を、渡したイメージに入れ替え、終わるまで待つ（docs/infrastructure.md 3章）。GitHub Actions が使う。
#   infra/deploy/ecs.sh <イメージ>
# 起動に失敗して前の版に戻ったときは、失敗で終わる
set -euo pipefail
image=${1:?イメージを渡す}
cluster=slack-chat
service=api
interval=${INTERVAL:-10} # 確かめる間隔（秒）
tries=${TRIES:-180}      # 確かめる回数。10秒 × 180回 = 30分

# 一番新しいタスク定義（Terraform で環境変数などを変えていれば、それも入る）の、イメージだけを変える
definition=$(aws ecs describe-task-definition --task-definition slack-chat-api --query taskDefinition --output json | jq --arg image "$image" '
  del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities, .registeredAt, .registeredBy)
  | .containerDefinitions[0].image = $image')
arn=$(aws ecs register-task-definition --cli-input-json "$definition" --query taskDefinition.taskDefinitionArn --output text)
aws ecs update-service --cluster "$cluster" --service "$service" --task-definition "$arn" >/dev/null
echo "入れ替えを始めた：${arn##*/}"

for ((i = 0; i < tries; i++)); do
  # この版の入れ替えの状態。前の版に戻り終えると、一覧から消える
  state=$(aws ecs describe-services --cluster "$cluster" --services "$service" --query services --output json |
    jq -r --arg arn "$arn" '[.[0].deployments[] | select(.taskDefinition == $arn) | .rolloutState][0] // "GONE"')
  case "$state" in
    COMPLETED)
      echo "入れ替わった"
      exit
      ;;
    FAILED | GONE)
      echo "::error::新しい版が起動しなかったので、ECS が前の版に戻した。CloudWatch のログ（/ecs/slack-chat-api）を見る"
      exit 1
      ;;
  esac
  sleep "$interval"
done
echo "::error::時間内に入れ替わらなかった（状態：${state}）"
exit 1
