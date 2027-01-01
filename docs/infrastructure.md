# AWS の構成・自動デプロイ・費用

前回の課題の構成（CloudFront → 非公開の ALB → ECS Fargate）を土台に、**冗長化**と**自動デプロイ**を足す。基準は[非機能要件](non-functional.md)、候補の比較は[技術スタック 8章](tech-stack.md#8-aws-と自動デプロイ)を参照。

## 1. 構成

```mermaid
flowchart LR
  U[ブラウザ] -->|HTTPS・WSS| CF[CloudFront]
  U -->|添付の送信・表示<br>署名付き URL| SF[(S3 添付)]
  CF -->|画面| SW[(S3 画面)]
  CF -->|"/api/*・/ws<br>VPC オリジン"| ALB[ALB 非公開]
  subgraph AZ-a
    A1[API 1]
    D1[(RDS 主系)]
    R1[(Redis 主系)]
  end
  subgraph AZ-c
    A2[API 2]
    D2[(RDS 待機系)]
    R2[(Redis 待機系)]
  end
  ALB --> A1 & A2
  A1 & A2 --> D1
  A1 & A2 --> R1
  D1 -.複製.-> D2
  R1 -.複製.-> R2
  A1 & A2 --> SF
  GH[GitHub Actions] -->|OIDC| ECR[ECR] -.-> A1 & A2
  GH --> SW
```

AZ の組は例。東京では、VPC オリジンを使えない `apne1-az3` を避けて2つ選ぶ。

| 要素 | 内容 |
|---|---|
| 入口 | CloudFront。独自ドメインは取らず、`cloudfront.net` の証明書を使う。`/api/*` と `/ws` はキャッシュせず、ヘッダーと Cookie をそのまま送る |
| ALB | 非公開。CloudFront からの接続だけを受ける。無通信で切る時間は60秒（STOMP の心拍は10秒ごとなので切れない） |
| API | ECS Fargate、ARM64、1 vCPU・2GB（0.5 vCPU・1GB では200人の負荷に足りなかった。[テスト計画 9.1](test-plan.md#91-負荷テストk6)）。2つの AZ に分け、**最小2台・最大4台を自動で増減する**（2.1） |
| DB | RDS PostgreSQL 17、`db.t4g.micro`、20GB、マルチ AZ。自動バックアップ7日。読み取り専用の複製は置かない（2.2） |
| Redis | ElastiCache for Valkey、`cache.t4g.micro` の主系と待機系。設定は [Redis の設計 8章](redis.md#8-設定) |
| 添付 | 非公開の S3。`uploads/`（確かめる前）・`files/`・`avatars/` に分ける。`uploads/` は1日で自動で消す |
| 秘密の値 | SSM パラメータストア。起動のときに ECS が渡す |
| 構築 | Terraform（手で実行）。state は手元に置き、Git に入れない |
| 負荷テスト用 | EC2 `t4g.small` 1台。測る間だけ作る。中身は Ansible で整える（10章） |

### 1.1 ネットワーク

専用の VPC を作る（消すときに、ほかのものを巻き込まないため）。

| サブネット（各 AZ に1つ） | 置くもの | インターネットへの経路 |
|---|---|---|
| 公開 | API | あり |
| 非公開 | ALB・RDS・Redis | なし |

API は ECR・SSM・S3 につなぐため、公開サブネットに置いて公開 IP を付ける。非公開にすると NAT ゲートウェイが要り、1つで1日約1.5ドル増えるため。**外からの接続は、セキュリティグループで ALB からのものだけに絞る**。段階5 で作ったあと、外から API の公開 IP の 8080 に届かないことを確かめる。

| 受ける側 | 許す相手 |
|---|---|
| ALB（80） | CloudFront |
| API（8080） | ALB |
| RDS（5432）・Redis（6379） | API |

### 1.2 画面に付けるヘッダー

CloudFront で付ける。CSP は `'self'` を基本にし、添付のために S3 の添付のバケットだけを `img-src`・`media-src`・`connect-src`（送信）に足す。`blob:` は、送る前のプレビュー（`img-src`・`media-src`）と、WebSocket の心拍を送る Web Worker（`worker-src`）に許す。2026-12-28 に、同じ CSP を付けた本番用のビルドで E2E（添付・アバター・マークダウン・会話・オンライン状態の15件）を流し、違反がないことを確かめた。`Referrer-Policy` は `same-origin` にし、招待の URL がほかのサイトに伝わらないようにする。S3 の CORS は、このアプリの URL からの `PUT` だけを許す。

## 2. 2台で動かすための決まり

| 項目 | 決まり |
|---|---|
| 状態 | サーバーの中に残さない。ログインは Redis、ファイルは S3。どちらにつながっても同じに動くので、つなぐ先は固定しない |
| ヘルスチェック | `GET /api/health`。**DB と Redis の状態は含めない**。含めると、Redis が止まったときに2台とも外され、案内も出せなくなるため。5秒ごと、2回続けて失敗したら外す |
| 定期の処理 | 期限切れの添付・S3 から消すファイルは、行を `FOR UPDATE SKIP LOCKED` で取り、2台が同じものを処理しないようにする |
| 終わり方 | 止める合図を受けたら、新しい接続を断り、WebSocket を `1012` で閉じ、途中の処理を終えてから止まる（30秒以内） |
| 切替への備え | Java の DNS の記憶を5秒にする。DB の接続を待つのは5秒までにする。切れた接続は捨ててつなぎ直す |

### 2.1 台数の増減

ECS のサービスのオートスケーリング（目標の値に合わせて台数を変える方式）を使う。

| 項目 | 決まり | 理由 |
|---|---|---|
| 台数 | 最小2台・最大4台 | 最小2台で、1台止まっても使える。最大は費用の上限から決めた（4台のときは、公開 IP を含めて1日約2.6ドル増） |
| 目安にする値 | サービス全体の CPU の平均 70% | 配信の負荷（知らせを受けて送り分ける処理）は CPU に出る。メモリは JVM が先に確保するので、目安にならない |
| 増やす | 70% を超えたら増やす。次に増やすまで60秒あける | 混み始めにすぐ応える |
| 減らす | 下回った状態が続いたら減らす（どれだけ続いたら減らすかは ECS が決める。段階5 で、減るまでの時間を記録する）。次に減らすまで300秒あける | 増減を繰り返さないため |
| 減らすときの接続 | 止める台は、ALB から外して10秒待ち、WebSocket を `1012` で閉じてから止まる（2章の終わり方と同じ） | 画面は今の設計どおりつなぎ直し、取りこぼしを取る（F-40） |
| 増やしたときの接続 | つながっている接続は移らない。新しい接続だけが、ALB で新しい台にも振り分けられる | WebSocket は長くつながるため。偏り方は、段階5 の負荷テストで測る |
| デプロイとの関係 | Terraform は台数を変えない（`ignore_changes`）。入れ替えは、そのときの台数の150% まで増やして行う | オートスケーリングが決めた台数を、Terraform が戻さないため |

### 2.2 DB の読み取り専用の複製を置かない理由

- 複製は主系より少し遅れる。投稿の直後に一覧を複製から読むと、投稿が出ないことがある。変更番号（`last_seq`）を主系で進める設計なので、読み取りを分けると番号の確かめが複雑になる
- 今の量では、一番重い検索でも DB の中で約1〜30ms（1文字の検索は約60ms。[DB 設計 8章](database.md#8-試した結果)）で、分ける必要がない
- 段階5 の負荷テストで DB の CPU が80%（5章の警告）を超えたら、検索だけを複製に移すことを検討する。複製の料金は、主系と同じ大きさの分がかかる

## 3. 自動デプロイ

### 3.1 CI/CD の全体像

- **CI**（継続的インテグレーション）：変更のたびに、ビルドとテストを自動で行い、壊れていないかを確かめる
- **CD**（継続的デプロイ）：CI を通った変更を、公開の環境へ自動で届ける。人が手順を間違えることも、手元の古いコードを出すこともなくなる

| 段階 | きっかけ（トリガー） | 動くもの | 人がすること |
|---|---|---|---|
| 1 作る | Terraform を手で実行 | AWS の外側（ネットワーク・ECS・DB など。9章） | 内容と料金を見て `apply` する |
| 2 整える | Ansible を手で実行 | EC2 の中身（負荷テスト用だけ。10章） | — |
| 3 確かめる（CI） | PR の作成と、そのブランチへの push | ビルド・テスト・E2E・自動レビュー | 結果を見て、PR をマージする |
| 4 届ける（CD） | `main` へのマージ | もう一度 CI → 下のデプロイ | — |

1と2は、費用がかかり、消す操作も含むので、わざと手で実行する。ふだんの開発は3と4だけで、**マージすれば公開の環境が変わる**。ワークフローは `.github/workflows/ci.yml`。

### 3.2 デプロイの流れ

`main` へのマージで、CI のあとに続けて動く。AWS を作った直後の初めての1回は、GitHub の Actions の画面から手で流す（`workflow_dispatch`）。

```mermaid
flowchart TD
  M[main へマージ] --> T[CI：ビルド・テスト]
  T -->|失敗| X[止まる]
  T -->|成功| Q{"AWS を動かしているか<br>AWS_DEPLOY_ENABLED"}
  Q -->|いいえ| E[飛ばして終わり]
  Q -->|はい| I[イメージを作り、脆弱性を調べて ECR へ]
  I --> S[ECS を1台ずつ入れ替え]
  S -->|起動に失敗| B[自動で前の版に戻す。デプロイは失敗]
  S -->|成功| F[画面を S3 へ送る]
  F --> K[動作の確認]
```

| 項目 | 決まり |
|---|---|
| 動かすか | GitHub の変数 `AWS_DEPLOY_ENABLED` が `true` のときだけ |
| 認証 | OIDC で一時的な権限を受け取る。鍵は保存しない。**`main` からのデプロイ（environment `production`）だけ**が使える |
| 権限 | ECR への送信、このサービスの入れ替え、画面のバケットへの書き込みだけ。Terraform の実行や DB の操作はできない |
| 入れ替え | 新しい版が正常になってから古い版を止める（最小100%・最大150%。2台のときは一度に増えるのが1台なので1台ずつ、3〜4台のときは2台ずつ入れ替わる。2.1）。ALB から外して10秒待ってから止める |
| 失敗 | ECS のサーキットブレーカーで前の版に戻す。終わったあとに**動いている版の番号を確かめ**、戻っていたらデプロイを失敗にする |
| 動作の確認 | CloudFront を通して、画面が開く、`/api/health` が新しい版を返す、`/api/me` と `/ws` が未ログインとして断る（401）ことを確かめる。ログインからの確認は、段階5 で手で行う |
| 起動の猶予 | 180秒。時間のかかる DB の変更は、この間に終わることを先に確かめる |
| Terraform との分担 | 動かす版は自動デプロイが決める。Terraform は ECS のサービスの版と台数を変えない（`ignore_changes`）。前の版に戻してしまうのを防ぐため |
| 同時の実行 | 1つずつ。途中では止めない。待っている間に次のマージがあれば、最新のものだけを流す |
| 脆弱性 | 直し方のある重大なもの（CRITICAL）が見つかったら、AWS に触る前に止める（Trivy） |
| イメージ | ECS と同じ ARM64 の実行環境で作る。土台は毎回最新を取る。起動を速くする AOT キャッシュを入れる（0.5 CPU で約24秒 → 約13秒。2026-12-28 に手元で2回ずつ） |

- 自動デプロイは、**一番新しいタスク定義**を元に、イメージだけを変える。試しに手で登録したタスク定義の設定も、次のデプロイに引き継がれる（2026-12-29 に、試し用の Java の設定が公開環境に残った）。試し終えたら、元の設定で登録し直す
- **DB の変更は、古い版でも動く形にする**。入れ替え中は新旧が同時に動き、失敗すると古い版に戻るため。列を消す・名前を変えるときは、使わなくする PR と、消す PR を分ける
- DB の変更は、API の起動時に Flyway で行う。2台が同時に起動しても、Flyway が順番に行う
- 画面は API のあとに送る。開いたままの古い画面のために、前の版の JS・CSS は消さない。`index.html` は CloudFront でもブラウザでもキャッシュせず、JS・CSS（名前に中身の印が付く）だけを長くキャッシュするので、キャッシュを消す作業は要らない
- 自動レビューのワークフローには、AWS の権限を渡さない

### 3.3 環境変数とシークレットの管理

| 置き場所 | 入れるもの | 理由 |
|---|---|---|
| SSM パラメータストア（暗号化） | DB と Redis のパスワード | 起動のときに ECS だけが読む。GitHub には渡さない |
| ECS のタスク定義 | 秘密でない設定（8.1） | Terraform が作る |
| GitHub のシークレット（environment `production`） | `AWS_DEPLOY_ROLE_ARN`・`WEB_BUCKET` | 鍵ではないが、AWS のアカウントの番号が入る。リポジトリが公開で、ログも誰でも見られるので、伏せ字になるシークレットに置く |
| GitHub の変数 | `AWS_DEPLOY_ENABLED`（リポジトリ）、`APP_URL`（environment `production`） | 見えてもよい |

**AWS の鍵は、どこにも保存しない**。デプロイのたびに、GitHub が「このリポジトリの environment `production` の実行だ」と証明する札（OIDC）を出し、AWS がそれを確かめて60分だけの権限を渡す。鍵がないので、漏れることも、取り替える手間もない。権限は `infra/deploy.tf`。

このリポジトリは 2026-07-15 より後に作ったので、GitHub が名乗る名前に番号が付く（`repo:okky0908-prog@252522759/slack-like-chat@1495538687:…`）。番号のない古い書き方では、AWS に断られる。

### 3.4 更新されたことの確かめ方

1. 画面で見て分かる小さな変更を、PR にしてマージする
2. Actions の「AWS へデプロイ」が成功することを見る。終わりに、画面・API の版・ログインなしで断ること（401）を自動で確かめている（`infra/deploy/smoke.sh`）
3. 公開の URL で画面が変わり、`/api/health` の版がマージのコミットと同じことを見る
4. 起動に失敗する版を配置し、前の版に戻って、デプロイが失敗になることを見る（6章）

**結果**（2026-12-29）

| マージした PR | 直したもの | 公開環境の版（`/api/health`） |
|---|---|---|
| #182 | 配信の処理の無駄（画面の見た目は変わらない） | マージから約13分で `c28da89` → `cbf8345` |
| #184 | Redis の全停止のとき、「ただいま利用できません」を出す | `cbf8345` → `bd465d5`。Redis を止めると、直す前は返らなかった 503 が返るようになった |

起動しない版の配置（手順4）も、前の版に戻って失敗になることを確かめた（6章）。公開環境への E2E は、`frontend` で `BASE_URL=https://<CloudFront の名前> npx playwright test -c playwright.aws.config.ts` を流す。61件すべてが通った（はじめの1回は、テストの側が手元の S3 だけを想定していた2件が落ち、直して流し直した）。サーバーを止めるテストは、手元のコンテナを使うので除いている。

ECS の入れ替えの判定（`infra/deploy/ecs.sh`）は、成功・失敗・戻り終えたあと・時間切れの4通りを、AWS の代わりの偽物で CI のたびに確かめている。

## 4. 費用

東京リージョン、2026-12-18（負荷テスト用の EC2 は 2026-12-28）に AWS の料金表で確かめた値。無料利用枠と消費税は含めない。

| 要素 | 1時間 | 1日 |
|---|---|---|
| Fargate 2台（1 vCPU・2GB） | 0.099ドル | 2.37ドル |
| RDS（マルチ AZ） | 0.050ドル | 1.20ドル |
| RDS の容量 20GB | | 0.18ドル |
| ElastiCache 2台 | 0.040ドル | 0.96ドル |
| ALB | 0.024ドル | 0.58ドル |
| 公開 IP 2つ | 0.010ドル | 0.24ドル |
| 通信・ログ・S3・ALB の使った量の分など（見込み） | | 0.2ドル |
| **合計** | | **約5.7ドル** |
| 負荷テスト用の EC2（使う間だけ。10章） | 0.028ドル | 0.7ドル |

冗長化しない場合は1日約3.3ドルなので、冗長化の分は約2.4ドル。API が増えている間は、1台につき1時間約0.054ドル（Fargate 約0.049ドルと公開 IP 0.005ドル。1日にすると約1.3ドル）が足される。2026-12-29 の昼までは API が 0.5 vCPU・1GB で、1日約4.5ドルだった。

### 4.1 上限と使い方

- **上限は合計30ドル**（約5日分）。AWS Budgets で、15ドル・24ドルを超えたとき、30ドルを超えそうなときにメールで知らせる。30ドルに達したら、いったん消して相談する
- 請求の反映は遅れ、Budgets は月ごとに数える。知らせだけに頼らず、動かした時間から出した費用を README に記録する
- 動かすのは段階5 だけ。作る・確かめる・記録する・消すまでを、続けて行う。1日の終わりに、次の日に使わないなら消す
- RDS と ElastiCache を作るには時間がかかるので、障害の試しと負荷テストは同じ日にまとめる

### 4.2 消し方

1. `AWS_DEPLOY_ENABLED` を `false` にする
2. 測った結果・画面の記録を保存する
3. `terraform destroy` を行う（S3 と ECR は、中身が残っていても消せる設定にしておく）
4. 残りがないかを確かめる：RDS のスナップショット、ElastiCache のバックアップ、ECR のイメージ、S3、CloudWatch のログ、公開 IP、負荷テスト用の EC2。手元の利用者に付けた IAM のポリシーも外す
5. 次の日に、請求の画面で費用が止まったことを確かめる

### 4.3 結果

- 2026-12-28 20:48 に作り、12-30 8:05 に `terraform destroy` で98件をすべて消した。動かしていたのは約35時間
- 費用は、動かした時間から出して**約8.4ドル**（上限30ドル）。請求の画面では、この AWS アカウントの12月の合計が 11.889ドル（12-31 に確認。12-30 10:30 の時点では 10.85ドル。ほかの教材の分も含み、このアプリの分だけには分けられなかった。増えた分の内訳は見ていない。請求の確認は、これで終わりとした）
- 消したあと、ECS・EC2・ディスク・ALB・RDS・ElastiCache・CloudFront・ECR・ログ・警告・公開 IP・スナップショットが残っていないことと、S3 の3つのバケットがないことを確かめた。使える17リージョンすべてで、EC2・ディスク・公開 IP・NAT・RDS・ALB が0件。タスク定義の古い版は残るが、費用はかからない

## 5. 監視

| 見るもの | 警告 |
|---|---|
| API のエラー（5xx）の割合 | 5分間で1% を超えた（リクエストが100件以上のとき） |
| 正常な API の数 | 2台を下回った |
| API の台数 | オートスケーリングが決めた台数が4台になった（オートスケーリングが EventBridge に出す知らせ `scaledToMax` を使う）。入れ替え中に一時的に5〜6台になるのは数えない（上限を見直すため） |
| API から Redis・DB につながらない | 1分を超えて続いた（API のログから数え、1分の枠で2つ続いたとき。N-52） |
| Redis のメモリ | 70% を超えた（N-36） |
| DB の CPU・空き容量・接続数 | 80% を超えた・割り当ての25%（5GB）未満・80% を超えた |
| WebSocket の接続数、配信にかかった時間 | 記録だけ（N-52） |

- 警告は SNS からメールで受け取る。ログは JSON で出し、14日残す
- **Redis・DB につながらないこと**は、各サーバーが10秒ごとに確かめて（DB は新しい接続を1本作って使えるか、Redis は `PING`）、つながらないあいだは確かめるたびに `dependency_down` のログを出す。項目 `dependency` に `db` か `redis` が入る。戻ったら `dependency_up` を1回出す。確かめる間隔は10秒に打ち切りまでの2秒が足されて約12秒になるので、つながらないあいだは1分に4〜5回出る。CloudWatch Logs のメトリクスフィルター（`{ $.message = "dependency_down*" }` を `dependency` ごとに数える）で、1分に4回以上が2つの枠で続いたら警告にする（2台分を合わせて数えるので、1つの枠だけでは30秒ほどで鳴る）。1回の確かめは2秒で打ち切る。DB は、処理が使う接続の貸し出し（HikariCP）から借りず、確かめるたびに新しい接続を1本作って閉じる。貸し出しから借りると、処理が混んで空きがないときに、DB が動いていても `dependency_down` が出るため（テストで確かめた）。確かめの接続は `DB_*` から作る URL をそのまま使うので、段階5 で RDS に TLS を付けるときは、設定を URL（`sslmode` など）に入れる（Hikari の設定だけに入れると、確かめの接続だけ TLS なしになる）
- **WebSocket の接続の数と、配信にかかった時間**は、各サーバーが1分ごとに `realtime_stats` のログに出す（項目は `connections`・`deliveries`・`delivery_p50_ms`・`delivery_p95_ms`・`delivery_max_ms`）。時間は、保存が確定して知らせを出した時刻から、WebSocket に書き終えた時刻まで（投稿のほか、入力中などの知らせも含む）。出したサーバーと書いたサーバーの時計の差なので、時計のずれの分だけ誤差がある。CloudWatch では、接続の数の合計（全体）と平均（1台あたり）、配信の95%の値をグラフで見られる

## 6. 障害の試し方（段階5）

1秒ごとに投稿し、届いたかを記録する道具（`frontend/load/probe.ts`）を動かしたまま、1つずつ行う。画面と同じように、失敗した投稿は同じ `clientPostId` で送り直し、切れたらつなぎ直して取りこぼしを補う。**止まっていた時間、失われた投稿（0件）、二重の投稿（0件）**を記録し、README に載せる。

```bash
infra/ansible/run.sh exec "DURATION=600 ./load.sh probe"   # 負荷テスト用の EC2 から（10章）。流している間に、別の端末で下の操作をする
```

| 試すこと | 方法 | 基準 |
|---|---|---|
| API が1台止まる | ECS のタスクを1つ止める（`aws ecs stop-task --cluster slack-chat --task <番号>`） | 30秒以内に復帰（N-30） |
| デプロイ | 見て分かる変更をマージする | 止まらない、つなぎ直しは10秒以内（N-31） |
| デプロイの失敗 | 起動に失敗する版を配置する（`infra/deploy/ecs.sh <ECR の URL>:no-such-version`） | 自動で前の版に戻る（N-32） |
| DB の切替 | 「フェイルオーバーを伴う再起動」を行う（`aws rds reboot-db-instance --db-instance-identifier slack-chat --force-failover`） | 5分以内（N-33） |
| Redis の切替 | `test-failover` を行う（`aws elasticache test-failover --replication-group-id slack-chat --node-group-id 0001`） | 5分以内（N-34） |
| Redis の全停止 | セキュリティグループで API からの接続の許可を外し（`terraform destroy -target=aws_vpc_security_group_egress_rule.api_to_redis -var load_test=true`）、続けて Redis の切替を起こす。許可を外すだけでは、つながっている接続は切れない。戻すときは、同じ `-target` で `apply` する | 投稿を失わない、案内が出る（N-35） |
| Redis のメモリ不足 | 警告の基準を一時的に、今の使用率より低い値にして `apply` し、届いたら戻す（Redis には API からしか届かず、試し用のデータを外から入れられないため） | 警告が届く（N-36） |
| 台数の増減 | 負荷をかけて CPU を70% より上げ、そのあと負荷を止める | 増えて、負荷を止めると2台に戻る。減るときに切られた画面がつなぎ直し、投稿を失わない（N-37） |

**手元で試した結果**（2026-12-28。2台構成で、道具を流しながら止めた）

| 試したこと | 投稿が待たされた最も長い時間 | つなぎ直し | 失われた・二重の投稿 |
|---|---|---|---|
| サーバーを1台ずつ、続けて2台とも急に止めて戻す | 2.0秒 | 4.2秒 | 0件・0件 |
| Redis を8秒止める | 8.6秒 | なし（つながったまま） | 0件・0件 |

道具の側も、投稿の本文を途中で書き換えて、「失われた1件・二重1件」と数えて失敗で終わることを確かめた。

**AWS で試した結果**（2026-12-29。N-30〜N-34 の道具は1秒に1件の投稿。どの試しでも、失われた投稿と二重の投稿は0件）

| 試したこと | 投稿が待たされた最も長い時間 | つなぎ直し | 結果 |
|---|---|---|---|
| API を1台ずつ、続けて2台とも止める（N-30） | 0.7秒（失敗0件） | 1.2秒 | 合格。止めてから、代わりの1台が使えるまで50〜65秒 |
| PR のマージからの自動デプロイ（N-31） | 0.9秒（780件で失敗0件） | なし | 合格。マージから約13分で新しい版になった |
| 起動しない版を配置する（N-32） | 0.2秒（はじめの7分） | なし | 合格。約14分で失敗と判定し、前の版に戻った。その間も前の版が動き続ける |
| DB の切替（N-33） | 33.0秒 | なし | 合格 |
| Redis の切替（N-34） | 36.7秒 | なし | 合格 |
| Redis の全停止を約4分（N-35） | 254.9秒（止めていた間と、戻ってからの約12秒） | なし | 合格。操作は約2秒で 503 になり、画面に案内が出る。約2分半で警告になった。相手に届かなかった投稿も0件 |
| Redis のメモリの警告（N-36） | | | 合格。基準を下げてから約70秒で警告になり、メールが届いた |
| 台数の自動増減（N-37） | 減るとき 0.2秒（1,300件で失敗0件） | なし（道具の接続先は止まる台ではなかった） | 合格。負荷をかけて約6分で2台から3台に増え、負荷を止めて約15分で2台に戻った |

## 7. 復旧の手順

### 7.1 Redis がすべて止まった

データの復元は要らない。空の Redis につながれば、全員がログインし直すだけで元に戻る。

1. 警告と、画面の「ただいま利用できません」を確かめる
2. ElastiCache の状態を見る。切替の途中（`modifying` など）なら、5分待つ
3. 戻らなければ作り直す：`terraform apply -replace=<ElastiCache の資源名>`
4. 接続先が変わっていたら、API を入れ替える（ECS の「新しいデプロイの強制」）。変わっていなければ、自動でつながる
5. ログイン・投稿・別の画面への配信を確かめる

資源名は `aws_elasticache_replication_group.this`。2026-12-29 の試し（6章）では、作り直しまでは行わず、通信を切って戻した。通信が戻ると、何もしなくても約12秒で使えるようになった。

### 7.2 デプロイした版に問題が見つかった

起動はできたが動きがおかしいとき（自動では戻らないとき）に行う。

1. GitHub で、その PR を取り消す PR を作ってマージする（通常の道で前の版に戻る）
2. 急ぐときは、ECS のサービスを1つ前のタスク定義に戻し、そのあと 1 を行う

### 7.3 DB のデータを壊した

自動バックアップから、壊す前の時刻を指定して別の DB として復元し、接続先を切り替える。

## 8. 手元との対応

| AWS | 手元（Docker） |
|---|---|
| CloudFront・ALB | 振り分け役の nginx（`lb/nginx.conf`、8080）。リクエストごとに（WebSocket はつなぎ始めごとに）2台へ交互に送り、WebSocket もそのまま通す。無通信で切る時間は ALB と同じ60秒。止めたサーバーは外し、戻したら振り分け先に入れ直す（8.2） |
| ECS 2台 | API を2つ起動（`api1`・`api2`。同じイメージ `backend/Dockerfile`。外にはポートを出さない） |
| RDS・ElastiCache | PostgreSQL + pg_bigm・Valkey（どちらも1台） |
| S3 | LocalStack（4566） |
| SSM | `.env` |

手元では、2台での配信・片方を止めたときのつなぎ直し・Redis の停止までを確かめる。待機系への切替は AWS でだけ確かめる。起動の手順は README の「アプリの起動」、構成は `compose.yaml`。

### 8.1 サーバーに渡す設定

サーバー（`backend/src/main/resources/application.yml`）は、次の環境変数を読む。省くと、手元の既定の値になる。**AWS では、すべてを ECS のタスク定義で渡す**（秘密の値は SSM から）。

| 環境変数 | 中身 | 手元の既定 | AWS |
|---|---|---|---|
| `APP_VERSION` | `GET /api/health` が返す版の番号 | `dev` | コミットの短い番号（イメージを作るときに入れる） |
| `APP_ORIGIN` | WebSocket につないでよい接続元（画面の URL）。**渡し忘れると、画面からの WebSocket がすべて 403 になる** | `http://localhost:5173` | CloudFront の URL（`https://….cloudfront.net`） |
| `DB_HOST`・`POSTGRES_PORT`・`POSTGRES_DB`・`POSTGRES_USER`・`POSTGRES_PASSWORD` | DB の接続先 | `localhost`・`5432`・`chat`・`chat`・`chat` | RDS。パスワードは SSM |
| `REDIS_HOST`・`REDIS_PORT`・`REDIS_PASSWORD`・`REDIS_SSL` | Valkey の接続先 | `localhost`・`6379`・なし・`false` | ElastiCache の主系の接続先。認証の値は SSM、`REDIS_SSL` は `true` |
| `COOKIE_SECURE` | ログインと CSRF の Cookie に Secure を付けるか。**渡し忘れると、付かない** | `false` | `true` |
| `S3_BUCKET`・`AWS_REGION` | ファイルの置き場（アバター・添付）のバケットとリージョン | `chat-local`・`ap-northeast-1` | Terraform で作るバケット・`ap-northeast-1` |
| `S3_ENDPOINT` | サーバーがつなぐ S3 の宛先。渡すと LocalStack とみなし、決まった鍵とパス形式の URL を使う。**AWS で渡すと、本物の S3 につながらない** | なし。手元の `bootRun` は `build.gradle.kts` が `http://localhost:4566` を、2台構成は `compose.yaml` が `http://localstack:4566` を渡す | 渡さない（SDK の既定の宛先と、ECS のタスクの権限を使う。渡し忘れても LocalStack を向かないよう、既定を空にした） |
| `S3_PUBLIC_ENDPOINT` | ブラウザに渡す署名付き URL の宛先。空なら `S3_ENDPOINT` と同じ | なし（手元の2台構成は `http://localhost:4566`） | 空 |
| `LOGGING_STRUCTURED_FORMAT_CONSOLE` | ログの形。`ecs` で JSON にする（5章） | なし（1行の文字。`bootRun` とテスト）。手元の2台構成は `ecs` | `ecs` |
| `PROFILE_CACHE` | プロフィールのキャッシュを使うか。`false` は、効果を測るときだけ（[テスト計画 9.2](test-plan.md#92-キャッシュの効果redis-の設計-6章)） | `true` | 渡さない（測るときだけ `false`） |

設定を足す PR では、この表も直す。

### 8.2 手元の2台構成で確かめた結果

2026-12-19 に、`docker compose --profile servers up` で確かめた。

| 確かめたこと | 結果 |
|---|---|
| 振り分け役を通すと、2台に交互につながる | `GET /api/health` も、WebSocket のつなぎ始め（101）も、1台ずつ交互になる。nginx の処理のプロセスが複数あると、プロセスごとに順番を数えるので交互にならない（1つにした） |
| 振り分け役を通して、STOMP がつながる | 2台とも、CONNECT・購読・`ready` まで届く |
| 片方のサーバーを止める | 止めた直後の1回は、つなげずに、すぐもう片方へ送られて成功する。そのあとは、もう片方だけが答える。戻すと、また交互になる。既定のままでは、止めたサーバーへの接続を60秒待ってしまい、起動し直してアドレスが変わると古いアドレスに送り続けるおそれがあるので、名前を5秒ごとに引き直し（`resolve`）、つなぐのを待つ時間を2秒にした |
| Redis・DB を25秒止める | 2台とも、約12秒ごとに `dependency_down` を出し（JSON の項目 `dependency` に `redis`・`db`）、戻すと `dependency_up` を1回出す |

## 9. 構築の手順

Terraform は「AWS に何を作るか」を書いたファイル（`infra/`）で、`plan` が作る・変えるものの一覧を出し、`apply` が実際に作る。**`apply` から料金がかかる**ので、行う前にユーザーに確認する。

### 9.1 はじめに1回だけ

1. IAM で、`infra/iam-policy-1.json`・`iam-policy-2.json` の2つのポリシーを作り、手元の AWS CLI の利用者に付ける（1つに入る大きさに上限があるので、2つに分けた）。このアプリの名前（`slack-chat`）が付いたものを中心に絞ってあり、使い終わったら外す
2. `infra/terraform.tfvars.example` を写して `terraform.tfvars` を作り、パスワードとメールアドレスを入れる。このファイルと、作ったものの記録（`terraform.tfstate`）には秘密の値が入るので、Git に入れない

### 9.2 作る

API のイメージがないと ECS が起動に失敗するので、イメージの置き場を先に作る。

```bash
terraform -chdir=infra init
terraform -chdir=infra apply -target=aws_ecr_repository.api   # イメージの置き場だけ
(cd backend && ./gradlew bootJar)
repo=$(terraform -chdir=infra output -raw ecr_repository_url)
aws ecr get-login-password | docker login --username AWS --password-stdin "${repo%%/*}"
docker build --platform linux/arm64 -t "$repo:initial" backend && docker push "$repo:initial"
terraform -chdir=infra plan                                   # 作るものの一覧を見る
terraform -chdir=infra apply                                  # RDS と ElastiCache に時間がかかる
(cd frontend && npm ci && npm run build)
aws s3 sync frontend/dist "s3://$(terraform -chdir=infra output -raw web_bucket)"
terraform -chdir=infra output app_url                         # 画面の URL
```

届いた「AWS Notification - Subscription Confirmation」のメールでリンクを押すと、警告が届くようになる。2回目からの版は、自動デプロイ（3章）が入れ替える。消し方は 4.2。

### 9.3 自動デプロイをつなぐ

GitHub の側に、デプロイ用の環境を作る。**`main` からしか使えないようにしてから**、値を入れる。

```bash
repo=repos/okky0908-prog/slack-like-chat
gh api -X PUT "$repo/environments/production" --input - <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
gh api -X POST "$repo/environments/production/deployment-branch-policies" -f name=main
gh secret set AWS_DEPLOY_ROLE_ARN --env production --body "$(terraform -chdir=infra output -raw deploy_role_arn)"
gh secret set WEB_BUCKET --env production --body "$(terraform -chdir=infra output -raw web_bucket)"
gh variable set APP_URL --env production --body "$(terraform -chdir=infra output -raw app_url)"
gh variable set AWS_DEPLOY_ENABLED --body true   # ここから、マージのたびにデプロイされる
gh workflow run ci.yml --ref main                # 初めての1回
```

## 10. 負荷テスト用のサーバー（Terraform と Ansible）

PC から負荷をかけると、PC の混み具合や家の回線で結果が変わる（[テスト計画 9.1](test-plan.md#91-負荷テストk6)）。そこで、同じ東京リージョンに負荷をかける専用の EC2 を1台、測る間だけ作る。費用は1時間約0.028ドル（`t4g.small` 0.0216ドル、公開 IP 0.005ドル、ディスク 10GB 約0.001ドル）。

### 10.1 役割の分担

| | Terraform | Ansible |
|---|---|---|
| 受け持ち | 外側：サーバー・ネットワーク・権限を**作る・消す** | 内側：できたサーバーの**中身を整える** |
| ここでは | EC2・セキュリティグループ・IAM ロール・S3（`infra/load.tf`） | Docker・psql・k6・負荷テストの台本（`infra/ansible/`） |
| 何を覚えているか | 作ったものの記録（state）を持ち、書いた内容との差を直す | 記録は持たず、流すたびにサーバーの今の状態を見て、足りないものだけを直す |

- Terraform だけでも、起動のときに流す台本（user data）で中身を入れられる。ただし流れるのは最初の1回だけで、台本を直すたびにサーバーを作り直すことになる。Ansible なら、動いているサーバーに何度でも流せる
- **API のサーバーは Ansible の対象にしない**。Fargate は OS を AWS が管理するので、入って整えるサーバーがない。中身は Docker のイメージとして作り、自動デプロイが入れ替える（3章）

### 10.2 Ansible の言葉

| 言葉 | 意味 | このリポジトリでは |
|---|---|---|
| インベントリ | 対象のサーバーの一覧 | `inventory.aws_ec2.yml`。IP アドレスを書かず、Terraform が付けたタグ（`Project`・`Role`）で AWS から探す。作り直しても書き換えなくてよい |
| プレイブック | どのサーバーに何をするかの手順書 | `playbook.yml` |
| ロール | 手順・ひな形・初期値をひとまとめにした部品 | `roles/load_runner/` |
| エージェントレス | 対象のサーバーに、Ansible 専用の常駐ソフトを入れなくてよいこと。つないで、Python で動く小さな処理を送り、終わったら消す | SSH の代わりに AWS の Session Manager でつなぐ。SSH の口も鍵も要らない（Session Manager のための AWS のソフトは、Amazon Linux に最初から入っている） |
| 冪等（べきとう） | 何度流しても同じ結果になること | 2回目は「変更0件」になることを、テストで確かめる |

### 10.3 流し方

Ansible は Docker の中で動かすので、PC には入れない。

1. `infra/iam-policy-load.json` のポリシーを、9.1 と同じ利用者に付ける（使い終わったら外す）
2. 9.2 でアプリを作ったあとに、次を流す

```bash
terraform -chdir=infra apply -var load_test=true   # 外側：EC2 を作る（ここから料金がかかる）
infra/ansible/run.sh                               # 内側：中身を整える
infra/ansible/run.sh exec "./load.sh seed"         # 500人・投稿10万件のデータを入れる
infra/ansible/run.sh exec "./load.sh run first"    # 流して、結果を出す（約2分）
infra/ansible/run.sh exec "./load.sh probe"        # 障害の試し（6章）。既定は5分
terraform -chdir=infra apply                       # EC2 だけを消す（load_test の既定は false）
```

つなぐ人数や時間は、`exec "VUS=400 DURATION=300 ./load.sh run scale"` のように変えられる。

手元のテストは `infra/ansible/test/test.sh`。EC2 と同じ Amazon Linux 2023 のコンテナにロールを2回流し、2回目の変更が0件であることと、小さい負荷テストが通ることを確かめる（AWS は使わない。Session Manager でつなぐところは、AWS に作ったときに確かめる）。
