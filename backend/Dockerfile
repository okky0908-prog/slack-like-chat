# サーバー（Spring Boot）のイメージ。手元の2台構成（compose.yaml）で使い、段階5 で ECS Fargate でも使う（docs/infrastructure.md）。
# jar は手元（AWS では GitHub Actions）でビルドしてから入れる（./gradlew bootJar）。コンテナの中ではビルドしない。
# jOOQ のコード生成に Docker が要り、コンテナの中からは使えないため（前回と同じ作り）。
# 起動を速くするため、AOT キャッシュ（Java 25）を使う（イメージを作るときに一度試しに起動し、読み込んだクラスの情報を保存しておく仕組み）

# --- 1. jar を展開する（app.jar と lib/ のライブラリ）。元の jar はイメージに残さない ---
FROM amazoncorretto:25-al2023-headless AS extract
WORKDIR /extract
COPY build/libs/backend-0.0.1-SNAPSHOT.jar app.jar
RUN java -Djarmode=tools -jar app.jar extract --destination /extract/app

# --- 2. 動かす。root では動かさない ---
FROM amazoncorretto:25-al2023-headless
# 土台のイメージに、修正版の出た OS のパッケージがまだ入っていないことがあるので、最新にする
RUN dnf upgrade -y --releasever=latest && dnf install -y --releasever=latest shadow-utils && dnf clean all \
  && useradd --system --no-create-home --shell /sbin/nologin app \
  && mkdir /app && chown app /app
WORKDIR /app
USER app
COPY --from=extract --chown=app /extract/app/ /app/

# --- 3. 試しに起動して、AOT キャッシュを作る。DB も Redis もないので、部品を作り終えたところで終わる（onRefresh）---
# GC とメモリの指定は、下の ENTRYPOINT と同じにする（違うと、キャッシュの一部が使われない）
RUN java -XX:+UseSerialGC -XX:MaxRAMPercentage=75 -XX:AOTCacheOutput=/app/app.aot \
  -Dspring.context.exit=onRefresh -Dspring.flyway.enabled=false -jar /app/app.jar

# GET /api/health が返す版。自動デプロイが、コミットの短い番号を渡す
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

EXPOSE 8080
# メモリはコンテナの上限の 75% までを Java が使う（残りは Java 自身・OS の分）。
# GC は、0.5 vCPU・1GB で Java が自分で選ぶ Serial GC を明示する（キャッシュを作ったときとそろえるため）。
# キャッシュが使えないときは、ふつうに起動する
ENTRYPOINT ["java", "-XX:+UseSerialGC", "-XX:MaxRAMPercentage=75", "-XX:AOTCache=/app/app.aot", "-jar", "/app/app.jar"]
