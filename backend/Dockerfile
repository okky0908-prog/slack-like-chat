# サーバー（Spring Boot）のイメージ。手元の2台構成（compose.yaml）で使い、段階5 で ECS Fargate でも使う（docs/infrastructure.md）。
# jar は手元（AWS では GitHub Actions）でビルドしてから入れる（./gradlew bootJar）。コンテナの中ではビルドしない。
# jOOQ のコード生成に Docker が要り、コンテナの中からは使えないため（前回と同じ作り）。
# 起動を速くする AOT キャッシュと、OS のパッケージの更新は、段階5 で足す

# --- 1. jar を展開する（app.jar と lib/ のライブラリ）。元の jar はイメージに残さない ---
FROM amazoncorretto:25-al2023-headless AS extract
WORKDIR /extract
COPY build/libs/backend-0.0.1-SNAPSHOT.jar app.jar
RUN java -Djarmode=tools -jar app.jar extract --destination /extract/app

# --- 2. 動かす。root では動かさない ---
FROM amazoncorretto:25-al2023-headless
RUN dnf install -y shadow-utils && dnf clean all \
  && useradd --system --no-create-home --shell /sbin/nologin app \
  && mkdir /app && chown app /app
WORKDIR /app
USER app
COPY --from=extract --chown=app /extract/app/ /app/

EXPOSE 8080
# メモリはコンテナの上限の 75% までを Java が使う（残りは Java 自身・OS の分）
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "/app/app.jar"]
