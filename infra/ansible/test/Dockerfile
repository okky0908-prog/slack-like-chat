# EC2 の代わり。Amazon Linux 2023 で systemd を動かし、中で Docker も動かせるようにする（ロールのテスト用）
FROM amazonlinux:2023
RUN dnf install -y systemd sudo python3 python3-dnf procps-ng tar && dnf clean all
# ロールが入れるものを、先にダウンロードだけしておく（入れるのはロール。毎回落とすと1分以上かかる）
RUN echo keepcache=True >>/etc/dnf/dnf.conf && dnf install -y --downloadonly docker postgresql17
# コンテナのネットワークは Docker が用意するので、systemd が用意するのを待たない（待つと、Docker の起動が2分止まる）
RUN systemctl mask systemd-networkd-wait-online.service
# 中の Docker の置き場。コンテナのファイルの仕組みには重ねられないので、別にする
VOLUME /var/lib/docker
CMD ["/sbin/init"]
