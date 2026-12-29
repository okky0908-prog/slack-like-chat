# 技術スタック

[要件定義書](requirements.md) 5章の詳細。満たす基準は[非機能要件](non-functional.md)を参照。

## 1. 選び方

1. この課題の目的（WebSocket・Redis・冗長化・自動デプロイ）を、仕組みが分かる形で実装できる
2. [非機能要件](non-functional.md)を満たせる
3. 1 と 2 に差がなければ、前回の課題で動作を確かめたものを使い、新しい技術に時間を回す

## 2. リアルタイム通信

### 2.1 WebSocket の形式 → STOMP（SockJS なし）+ 本人宛ての受け口1つ

| 候補 | 良い点 | 気になる点 |
|---|---|---|
| **STOMP（Spring の簡易ブローカー）、本人宛ての受け口だけ**（採用） | 接続の維持の確認（心拍）・つなぎ直し・画面からの送り先の振り分けが付く。Spring Security と Spring Session の WebSocket の仕組みが使える。授業で示された形 | 簡易ブローカーは1台の中でしか配らないので、2台への配信は 2.3 で作る |
| Spring の `WebSocketHandler` + JSON | 仕組みをすべて自分で作るので、中身が分かる | 心拍・つなぎ直し・送り先の振り分け・権限の確認を自分で作る |
| STOMP + SockJS | 授業で示された形。WebSocket を使えない環境でも、普通の HTTP でつながる | 対象のブラウザと CloudFront はすべて WebSocket を使える。普通の HTTP での予備の方式は、2台構成では同じ1台に届け続ける設定が要る。`sockjs-client` は2022年の版が最後 |
| STOMP + RabbitMQ | 複数台への配信を任せられる | RabbitMQ の冗長化と運用が増える |
| Socket.IO | 再接続などが付く | 公式のサーバーは Node.js 用で、Spring Boot と合わない |

授業で示された STOMP + SockJS と比べて、STOMP は取り入れ、SockJS は使わないことにした（2026-12-18）。

- **画面が購読できるのは、本人宛ての受け口（`/user/queue/events`）の1つだけ**にする。会話ごとの購読先を選ばせると、キックや非公開への切替のたびに購読を外す処理が要るため。誰に送るかは、いままでどおりサーバーが決める
- 2台への配信は、STOMP の外部ブローカーを使わず、2.3 の Redis Pub/Sub で行う。各サーバーは、自分につながっている人にだけ送る
- 画面は `@stomp/stompjs` を使い、ブラウザの WebSocket で直接つなぐ

### 2.2 操作の送り方 → REST と WebSocket を分ける

| 経路 | 使うもの |
|---|---|
| REST | 投稿・編集・削除・リアクション・既読の更新・設定など、保存する操作すべて |
| WebSocket（画面 → サーバー） | 入力中（接続の維持の確認は STOMP の心拍） |
| WebSocket（サーバー → 画面） | 保存された変更、既読、オンライン状態、入力中 |

保存する操作を REST にそろえると、入力チェック・権限の確認・エラーの返し方が1か所で済む。

### 2.3 複数台への配信 → Redis Pub/Sub + 変更番号

```mermaid
sequenceDiagram
  participant A as 送る人
  participant S1 as サーバー1
  participant DB as PostgreSQL
  participant R as Redis
  participant S2 as サーバー2
  participant B as 受け取る人
  A->>S1: 投稿（REST）
  S1->>DB: 保存し、変更番号を付ける
  S1-->>A: 成功
  S1->>R: 確定後に知らせる（Pub/Sub）
  R->>S2: 届ける
  S2->>B: WebSocket で送る
  Note over B: 番号が飛んでいたら REST で差分を取る
```

| 候補 | 評価 |
|---|---|
| **Redis Pub/Sub + DB から補う**（採用） | 単純で速い。届かなかったものは残らないので、下の仕組みで補う |
| Redis Streams | 履歴が残るが、どこまで読んだかの管理がサーバーごとに要る。正本は DB にあるので二重になる |
| RabbitMQ・Kafka | 確実だが、この規模には管理するものが増えすぎる |
| PostgreSQL の LISTEN/NOTIFY | Redis なしで作れるが、配信の負荷が DB にかかる。Redis を学ぶ目的にも合わない |

**取りこぼしを補う仕組み**（F-40）

- チャンネル・DM ごとに**変更番号**を持つ。投稿だけでなく、編集・削除・リアクションでも1つ進め、変わった投稿にその番号を残す
- 画面は、番号が飛んでいたら「この番号より後の変更」を REST で取る
- つなぎ直したときと、サーバーが Redis につなぎ直したときも取り直す
- 最後の1件を取りこぼすと番号の飛びに気づけないので、画面は60秒ごとに差分を取って確かめる
- 二重の投稿を防ぐため、画面が投稿ごとに付けた ID を DB の一意制約で確かめる

既読・入力中・オンライン状態は変更番号を付けない。既読はつなぎ直したときに取り直し、入力中とオンライン状態は時間で消える。

## 3. Redis

### 3.1 製品 → ElastiCache for Valkey

| 候補 | 評価 |
|---|---|
| **Valkey**（採用） | Redis から分かれた互換の製品。ElastiCache で新しい版を使え、ノード型は Redis より20%安い |
| Redis OSS | 課題の指定と名前が一致する。ただし ElastiCache で使えるのは 7.1 まで |

- 使う命令は、両方で動くものに限る。問題があれば Redis OSS 7.1 に切り替えられる
- 接続は Spring Data Redis + Lettuce。段階0 で、接続・Pub/Sub・待機系への切替後の再接続を最初に確かめる
- この課題の文書で「Redis」と書くときは、Valkey を含む

### 3.2 使い道

| 使い道 | 中身 | 消えたときの影響 |
|---|---|---|
| ログインの状態 | セッション | ログインし直し |
| サーバー間の配信 | Pub/Sub | 変更番号で補う |
| オンライン状態 | 期限つきのキー | 次の確認で戻る |
| ログインの失敗回数 | 期限つきの数 | 回数が0に戻る |
| キャッシュ | プロフィールなど、よく読み、あまり変わらないもの | DB から読み直す |

**権限の判定はキャッシュしない**。消し漏れると、キックした人に見えてしまうため。キャッシュの対象・期限・消し方は [Redis の設計](redis.md)を参照。

## 4. ログイン → Redis のセッション + Cookie

| 候補 | 評価 |
|---|---|
| **Spring Session（Redis）+ Cookie**（採用） | キック・退会・パスワード変更をすぐ反映できる。WebSocket の接続でも同じ Cookie が使える。2台のどちらにつながっても同じ |
| JWT（前回） | Redis がなくても確かめられるが、発行後にすぐ無効にするには、無効の一覧をどこかに持つ必要がある |
| DB のセッション | Redis が止まっても使えるが、すべての操作で DB を読む |

- 引き換えに、**Redis が主系・待機系とも止まると、ログインが要る操作はできなくなる**。起きやすさと影響を比べて受け入れた（[非機能要件 5.1](non-functional.md#51-redis-の障害への対応)）
- Cookie は HttpOnly・Secure・SameSite を付ける。Cookie は自動で送られるので、REST には CSRF 対策、WebSocket には接続元（Origin）の確認と、STOMP の `CONNECT` での CSRF の確かめを入れる
- パスワードのハッシュ（BCrypt）は前回と同じ

## 5. DB と検索 → PostgreSQL 17 + pg_bigm + jOOQ

| 論点 | 採用 | 理由 |
|---|---|---|
| DB | PostgreSQL 17 | 前回、手元と RDS の両方で動作を確かめた。18 も RDS で使えるが、この課題で必要な機能はない |
| 日本語の検索 | pg_bigm | 2文字の語でも索引が効く。pg_trgm は3文字単位、OpenSearch は費用が高い |
| DB アクセス | jOOQ | 「この人が見られる投稿」の条件を1つの部品にして、一覧・検索・添付で使い回せる。SQL の間違いをコンパイルで見つけられる |
| スキーマの管理 | Flyway | 前回と同じ |

## 6. 添付ファイル → S3 の署名付き URL

| 候補 | 評価 |
|---|---|
| **S3 と直接やり取りする**（採用） | 大きな動画でも API サーバーに負荷がかからない |
| API サーバーを通す | 権限の確認は単純だが、動画の送受信でほかの処理が遅れる |
| CloudFront の署名付き Cookie | キャッシュが効くが、鍵の管理が増える |

- 権限を確かめてから、期限つきの URL を発行する
- 送り終えたら、サーバーが実物の大きさと形式を確かめてから投稿に付ける
- 動画の形式の変換はしない。ブラウザが再生できる形式だけを受け付ける

## 7. 画面

| 論点 | 採用 | 理由 |
|---|---|---|
| フレームワーク | React + Vite の SPA | 全画面がログイン必須で、サーバー側の描画を活かせない |
| サーバーのデータ | TanStack Query | REST で取ったデータに、WebSocket で届いた変更を足せる |
| マークダウンの表示 | react-markdown + remark-gfm + remark-breaks（改行） | HTML の文字列を埋め込まずに React の部品へ変えるので、危険な HTML が実行されにくい |
| 入力欄 | 標準のテキスト欄 | マークダウンを文字で入力する。高機能エディタは、日本語入力との相性の確認と容量が増える |
| 長い一覧 | TanStack Virtual を段階2 で試す | 上に継ぎ足す一覧は位置がずれやすい。表示中の件数が少なく、遅くならなければ入れない |
| フォーム | React Hook Form + Zod | 前回と同じ |
| 見た目 | CSS Modules | 前回と同じ |

## 8. AWS と自動デプロイ

| 論点 | 採用 | 理由 |
|---|---|---|
| 置き場所 | **AWS**（Render と比べた。8.1） | 同じくらいの冗長化をそろえると、AWS のほうが安く、冗長化の中身も強い |
| API の実行環境 | ECS Fargate、2つの AZ に最小2台 | EKS はこの規模には重く、EC2 はサーバーの管理が増える |
| 台数の増減 | ECS のオートスケーリング（CPU 70% を目標に、2〜4台） | 混んだときだけ増やし、費用は増えた間だけかかる。くわしくは [AWS の構成 2.1](infrastructure.md#21-台数の増減) |
| DB の読み取りの分散 | 置かない（主系と待機系だけ） | 投稿の直後に複製から読むと古い値が返るおそれがある。今の量では、一覧・未読は約1〜2ms、検索は2文字以上で約1〜30ms・1文字で約60ms で返る（[DB 設計 8章](database.md#8-試した結果)） |
| DB | RDS のマルチ AZ | 待機系へ自動で切り替わる |
| Redis | ElastiCache の主系と待機系（2つの AZ） | 同上 |
| 入口 | CloudFront → 非公開の ALB | CloudFront の VPC オリジンが 2026年5月に WebSocket へ対応したので、前回の構成を使える |
| 構築 | Terraform（手で実行） | 費用のかかる変更は、内容を見てから行う |
| サーバーの中身 | Ansible（負荷テスト用の EC2 だけ） | 動いているサーバーに何度でも流せる。API は Fargate なので対象にしない（[AWS の構成 10章](infrastructure.md#10-負荷テスト用のサーバーterraform-と-ansible)） |
| デプロイ | GitHub Actions（`main` へのマージ後、自動） | CI と同じ場所で管理できる。AWS の鍵は保存せず、OIDC で一時的な権限を受け取る |
| 入れ替え方 | ECS の順次入れ替え + 失敗時の自動の巻き戻し | ブルーグリーンは切替が速いが、構成が複雑になる |

- AWS を消している間は、デプロイを飛ばして CI だけを動かす
- 新旧の版が同時に動く時間があるので、DB の変更は古い版でも動く形にする

### 8.1 Render と比べた結果

課題では、Render と AWS のどちらで作ってもよいとされている。費用対効果で比べ、AWS を選んだ（2026-12-18。Render の料金と機能は、公式の料金表と文書で確かめた）。

| 観点 | AWS（採用） | Render |
|---|---|---|
| 1日あたりの費用（同じくらいの冗長化） | 約5.7ドル（[AWS の構成 4章](infrastructure.md#4-費用)。選んだときの見積もりは、API が半分の大きさで約4.5ドル） | 約5.5ドル（Pro プラン25ドル、API 1CPU・2GB を2台、DB の主系と待機系、Redis 256MB の月額を日割り） |
| 振り分け・入れ替え・自動デプロイ | ALB・ECS・GitHub Actions を自分で組む | 最初から付いている。手間が少ない |
| オートスケーリング | どの指標でも使える | CPU・メモリの使用率。Pro プランが必要 |
| DB の待機系 | 書き込みを待機系に写してから完了にするので、切り替わっても失わない | 複製が少し遅れるので、直前の数秒の書き込みを失うことがある |
| Redis の待機系 | あり | 文書に見当たらない（1台） |
| 日本語の検索 | pg_bigm を使える | pg_bigm を使えない（pg_trgm など） |
| 添付の置き場 | S3 | なし。ディスクを付けると2台にできない |
| 地域 | 東京 | 日本に一番近いのはシンガポール |

- Render で減るのは、作る手間の約0.5〜1日。その代わりに、費用が増え、DB と Redis の冗長化が弱くなり、検索を作り直すことになる。課題の目的（冗長化構成）からみて、割に合わない
- Render の振り分けも、WebSocket をどの1台にでもつなぐ方式なので、この設計はそのまま動く。将来 Render に移すときに変えるのは、検索・Redis の設定・添付の置き場の3つ

## 9. 始めるバージョン

前回の課題が最後に使っていた版から始める。新しく使うものは、導入する PR で、公開から2週間以上たった安定版を選び、この表に書く。画面の依存は、前回の lock ファイルの版を `package.json` に固定して書く（`^` を付けない）。`^` を付けると、公開から2週間たっていない版が入ることがあるため。

| 分類 | 技術 | 版 |
|---|---|---|
| サーバー | Java ／ Spring Boot | 25 ／ 4.2.1（4.2.0 が使う Tomcat 11.0.27 に、重大な脆弱性 CVE-2026-118028 があったため上げた） |
| 画面 | React ／ TypeScript ／ Vite | 19 ／ 7 ／ 8 |
| 画面 | React Router ／ TanStack Query | 8.5.3 ／ 5.108.6（前回の lock と同じ） |
| 画面 | React Hook Form ／ Zod | 7 ／ 4 |
| 実行環境 | Node.js | 24 |
| DB | PostgreSQL ／ pg_bigm | 17 ／ 1.2-20250903 |
| テスト | Vitest ／ Playwright ／ @axe-core/playwright | 5 ／ 1.65.2 ／ 4.14.1（前回の lock と同じ。axe の部品が頼る `playwright-core` は版の幅が広く、最新が入るので、`overrides` で Playwright と同じ 1.65.2 にそろえる。そろわないと、型が合わない） |
| S3 | AWS SDK for Java ／ 手元とテストは LocalStack | 2.61.4 ／ 4.14.0（テストは Testcontainers の LocalStack の部品。版は Spring Boot が管理する） |
| 手元の振り分け役 | nginx | 1.30.8（安定版。2026-12-09 公開の 1.30.9 は、まだ2週間たっていない。1.30.9 は安全上の修正を含むが、手元だけで使い外に公開しないので、2週間たつのを待つ。段階0 のあとで上げる） |
| サーバーのイメージの土台 | Amazon Corretto | 25（`amazoncorretto:25-al2023-headless`。前回と同じ） |
| Redis | Valkey ／ Spring Session | 9.1.4（ElastiCache が対応している 9.1 の、公開から2週間たった修正版） ／ 4.2.0（Spring Boot が版を管理する） |
| 画面の WebSocket | `@stomp/stompjs` | 7.5.0 |
| 画面のマークダウン | react-markdown ／ remark-gfm ／ remark-breaks | 10.1.0 ／ 4.0.1 ／ 4.0.0 |
| サーバーのマークダウン | commonmark-java（メンションの取り出し） | 0.33.0 |

## 10. 参考

- [ElastiCache の対応バージョン](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/WhatIs.deployment.html)・[Valkey の料金](https://aws.amazon.com/blogs/database/reduce-your-amazon-elasticache-costs-by-up-to-60-with-valkey-and-cudos/)・[Lettuce と Valkey](https://valkey.io/blog/spring-data-valkey/)
- [CloudFront の VPC オリジンと WebSocket](https://aws.amazon.com/about-aws/whats-new/2026/05/amazon-cloudfront-websockets-vpc-origins/)
- [Spring の STOMP と外部ブローカー](https://docs.spring.io/spring-framework/reference/web/websocket/stomp/handle-broker-relay.html)・[SockJS の予備の方式](https://docs.spring.io/spring-framework/reference/7.0/web/websocket/fallback.html)・[Spring Session と WebSocket](https://docs.spring.io/spring-session/reference/4.1/guides/boot-websocket.html)
- [Render の料金](https://render.com/pricing)・[Render の台数の増減](https://render.com/docs/scaling)・[Render の DB の待機系](https://render.com/docs/postgresql-high-availability)・[Render の DB の拡張機能](https://render.com/docs/postgresql-extensions)
- [ECS のオートスケーリング](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-autoscaling-targettracking.html)
- [RDS の拡張機能](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html)・[ECS のデプロイ設定](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_DeploymentConfiguration.html)
