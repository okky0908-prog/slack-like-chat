# Ansible を動かすイメージ。PC に Ansible を入れずに済むようにする（infra/ansible/run.sh が作る）
FROM python:3.13-slim

# Session Manager で EC2 につなぐための、AWS の道具
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && case "$(dpkg --print-architecture)" in arm64) dir=ubuntu_arm64 ;; *) dir=ubuntu_64bit ;; esac \
  && curl -fsSL -o /tmp/plugin.deb "https://s3.amazonaws.com/session-manager-downloads/plugin/latest/$dir/session-manager-plugin.deb" \
  && dpkg -i /tmp/plugin.deb \
  && rm -rf /tmp/plugin.deb /var/lib/apt/lists/*

# AWS 用の部品（amazon.aws）も入っている版
RUN pip install --no-cache-dir ansible==15.1.0 boto3==1.45.8

WORKDIR /repo/infra/ansible
