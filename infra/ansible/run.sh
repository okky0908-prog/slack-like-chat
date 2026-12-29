#!/bin/bash
# Ansible を Docker の中で動かし、負荷テスト用の EC2 の中身を整える（docs/infrastructure.md 10章）。
# 先に terraform apply -var load_test=true で EC2 を作っておく。
#   infra/ansible/run.sh                  整える（何度流しても同じ結果になる）
#   infra/ansible/run.sh --check          変わるところを見るだけ
#   infra/ansible/run.sh exec "コマンド"    EC2 の /opt/load でコマンドを流す
set -euo pipefail
cd "$(dirname "$0")/../.."
output() { terraform -chdir=infra output -raw "$1"; }

docker build -q -t slack-chat-ansible infra/ansible >/dev/null
ansible() {
  docker run --rm -v "$PWD:/repo:ro" -v "$HOME/.aws:/root/.aws:ro" -e AWS_PROFILE="${AWS_PROFILE:-default}" slack-chat-ansible "$@"
}

if [ "${1:-}" = exec ]; then
  # 長い処理（負荷テストなど）は、つないだままだと途中で切れる。EC2 の裏で動かし（-B は上限の秒数）、5秒ごとに終わったかを見る（-P）
  ansible ansible load --become -B 3600 -P 5 -m ansible.builtin.shell -a "cd /opt/load && ${2:?流すコマンドを書く}"
  exit
fi
url=$(output app_url)
db=$(output db_host)
password=$(output db_password_parameter)
ansible ansible-playbook playbook.yml -e load_app_url="$url" -e load_db_host="$db" -e load_db_password_parameter="$password" "$@"
