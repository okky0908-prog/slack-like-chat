#!/bin/bash
# ロールのテスト。AWS を使わず、EC2 と同じ OS のコンテナに Ansible を流して確かめる。
# 1. 流せる  2. もう一度流すと、何も変わらない  3. データを入れて、小さい負荷テストを流せる
# 負荷テスト用の手元の環境（chat-load）を使う。先に backend で ./gradlew bootJar をしておく。終わったら、作ったものを消す
set -euo pipefail
cd "$(dirname "$0")/../../.."
target=chat-ansible-target
compose() { docker compose -p chat-load -f compose.yaml -f frontend/load/compose.yaml "$@"; }
cleanup() {
  docker rm -fv "$target" >/dev/null 2>&1 || true
  compose --profile servers --profile load down -v >/dev/null 2>&1 || true
}
trap cleanup EXIT
step() { echo "== $(date +%T) $1"; }

step 準備

# 互いに関わらない準備は、並行で進める
compose --profile servers up -d --wait --build & up=$!
docker build -q -t slack-chat-ansible infra/ansible & image=$!
docker build -q -t slack-chat-ansible-target infra/ansible/test
wait $image
wait $up
docker run -d --name "$target" --privileged --cgroupns=private --tmpfs /run --network chat-load_default slack-chat-ansible-target
until docker exec "$target" systemctl is-system-running 2>/dev/null | grep -qE "running|degraded"; do sleep 1; done

play() {
  docker run --rm -v "$PWD:/repo:ro" -v /var/run/docker.sock:/var/run/docker.sock -e ANSIBLE_CALLBACKS_ENABLED=ansible.posix.profile_tasks slack-chat-ansible sh -c '
    pip install -q --root-user-action=ignore docker 2>/dev/null
    printf "[load]\n%s\n" "$1" >/tmp/hosts
    ansible-playbook -i /tmp/hosts playbook.yml -e "$2"' sh "$target" \
    '{"ansible_connection": "community.docker.docker_api", "load_app_url": "http://lb:8080", "load_db_host": "postgres", "load_db_password": "chat"}'
}
step "1回目"
play
step "2回目（何も変わらない）"
play | tee /dev/stderr | grep -qE "changed=0 .*failed=0" || { echo "2回目に変わったものがある"; exit 1; }

step データ
docker exec "$target" /opt/load/load.sh seed
docker exec "$target" /opt/load/load.sh seed | grep "もう入っている"
step 負荷テスト
docker exec -e ORIGIN=http://localhost:5173 -e VUS=20 -e POSTS_PER_SECOND=2 -e WARMUP=10 -e DURATION=20 "$target" /opt/load/load.sh run test
docker exec "$target" grep -q "checks_succeeded...: 100.00%" /opt/load/results/test.txt
step 障害を測る道具
docker exec -e ORIGIN=http://localhost:5173 -e DURATION=5 "$target" /opt/load/load.sh probe
step 終わり
echo "○ Ansible のロール"
