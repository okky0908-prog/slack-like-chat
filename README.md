# Slack風チャット

Slack の主要機能を参考にした、チャンネル型のチャットアプリ。スクールの上級課題として、**リアルタイム通信（WebSocket）・キャッシュ戦略（Redis）・冗長化構成・自動デプロイ**を取り入れて開発する。

詳細は[要件定義書](docs/requirements.md)を参照。

## 機能

| 色 | 区分 | GitHub のラベル |
|---|---|---|
| 🟢 | 課題で指定された機能 | `要件:指定` |
| 🔵 | 追加・必須（ないと指定の機能が成り立たない） | `要件:追加-必須` |
| 🟡 | 追加・推奨（技術要素を活かす・安全に使えるようにする） | `要件:追加-推奨` |

### 🟢 課題で指定された機能

- 認証・ユーザー：新規登録、ログイン・ログアウト、プロフィール設定
- ワークスペース：作成、ユーザーの招待、キック
- チャンネル：作成（パブリック・プライベート）、削除、プライベートチャンネルへの招待
- メッセージ：テキストチャット、DM、編集・削除、スレッド、マークダウン、画像・動画の添付、リアクション、メンション、検索
- 通知：未読メッセージ、メンション

### 追加した機能と採用理由

| ID | 区分 | 機能 | 採用理由 | Issue |
|---|---|---|---|---|
| F-12 | 🔵 | 招待の承諾 | 招待するだけでは参加が完了しないため | [#3](https://github.com/okky0908-prog/slack-like-chat/issues/3) |
| F-13 | 🔵 | ワークスペースの切替 | ワークスペースを複数作れるので、移動する手段が要るため | [#4](https://github.com/okky0908-prog/slack-like-chat/issues/4) |
| F-14 | 🔵 | メンバー一覧 | キック・DM・招待の相手を選ぶ画面が要るため | [#5](https://github.com/okky0908-prog/slack-like-chat/issues/5) |
| F-22 | 🔵 | チャンネルの一覧・参加・退出 | 「誰でも参加可能」には、探して参加する手段が要るため | [#6](https://github.com/okky0908-prog/slack-like-chat/issues/6) |
| F-39 | 🔵 | 過去の投稿の分割読み込み | 投稿が増えたときに、全件を読み込むと表示が遅くなるため | [#7](https://github.com/okky0908-prog/slack-like-chat/issues/7) |
| F-40 | 🔵 | 再接続時の取りこぼしの補完 | WebSocket は切れている間の投稿が届かず、冗長化構成ではサーバーの入れ替えでも切れるため | [#8](https://github.com/okky0908-prog/slack-like-chat/issues/8) |
| F-16 | 🔵 | ワークスペースの管理 | 作ったあとに管理する手段がなく、オーナーが退会できないため | [#15](https://github.com/okky0908-prog/slack-like-chat/issues/15) |
| F-24 | 🔵 | 公開・非公開の切替 | 作成時にしか選べず、あとから変えられないため | [#16](https://github.com/okky0908-prog/slack-like-chat/issues/16) |
| F-25 | 🔵 | チャンネルの編集 | 名前を付け間違えると、削除して作り直すしかないため | [#17](https://github.com/okky0908-prog/slack-like-chat/issues/17) |
| F-26 | 🔵 | 全員が入る `#general` | ワークスペースに参加した直後に、会話できる場所が要るため | [#18](https://github.com/okky0908-prog/slack-like-chat/issues/18) |
| F-27 | 🔵 | チャンネルのメンバー管理 | プライベートチャンネルに招待した人を外す手段がないため | [#19](https://github.com/okky0908-prog/slack-like-chat/issues/19) |
| F-52 | 🔵 | 既読の管理 | 未読を数えるには、どこまで読んだかの基準が要るため | [#20](https://github.com/okky0908-prog/slack-like-chat/issues/20) |
| F-53 | 🔵 | スレッドの返信通知 | スレッドの返信はチャンネルの一覧に出ず、気づけないため | [#21](https://github.com/okky0908-prog/slack-like-chat/issues/21) |
| F-54 | 🔵 | メンションと返信の一覧 | 通知された投稿を、あとから探して開く手段が要るため | [#22](https://github.com/okky0908-prog/slack-like-chat/issues/22) |
| F-04 | 🟡 | パスワード変更・退会 | メールを使わず再設定できないので、本人が管理する手段を用意するため | [#9](https://github.com/okky0908-prog/slack-like-chat/issues/9) |
| F-05 | 🟡 | ログイン試行の制限 | 総当たりを防ぐため。回数を Redis で数え、複数台でも正しく効かせる | [#10](https://github.com/okky0908-prog/slack-like-chat/issues/10) |
| F-60 | 🟡 | オンライン状態の表示 | チャットの使いやすさに加え、期限つきのデータを Redis で扱う例になるため | [#11](https://github.com/okky0908-prog/slack-like-chat/issues/11) |
| F-61 | 🟡 | 入力中の表示 | DB に保存しない、その場かぎりのリアルタイム通信の例になるため | [#12](https://github.com/okky0908-prog/slack-like-chat/issues/12) |
| F-41 | 🟡 | 他人の投稿の削除 | キックしても、不適切な投稿が残ってしまうため | [#23](https://github.com/okky0908-prog/slack-like-chat/issues/23) |
| F-42 | 🟡 | 下書きの自動保存 | チャンネルを切り替えたときに、書きかけの文が消えるのを防ぐため | [#24](https://github.com/okky0908-prog/slack-like-chat/issues/24) |
| F-43 | 🟡 | 検索の絞り込み | 投稿が増えると、キーワードだけでは探しにくいため | [#25](https://github.com/okky0908-prog/slack-like-chat/issues/25) |
| F-55 | 🟡 | チャンネルのミュート | 通知が多いと、大事なメンションが埋もれるため | [#26](https://github.com/okky0908-prog/slack-like-chat/issues/26) |
| F-62 | 🟡 | 相手の既読の表示 | 伝わったかを確かめられるようにするため。Slack にはないが、F-52 のデータを使って作れる | [#27](https://github.com/okky0908-prog/slack-like-chat/issues/27) |

## 技術スタック

React + TypeScript + Vite ／ Java + Spring Boot ／ PostgreSQL ／ Redis（互換の Valkey） ／ Amazon S3 ／ AWS + Terraform ／ GitHub Actions

比べた候補と選んだ理由は[技術スタック](docs/tech-stack.md)を参照。

## ドキュメント

| 文書 | 内容 |
|---|---|
| [要件定義書](docs/requirements.md) | 機能・権限・範囲・進め方 |
| [機能の決まりごと](docs/features.md) | 43機能の細かい決まりと受け入れ条件 |
| [画面](docs/screens.md) | 画面の一覧・部品・流れ・ユースケース |
| [DB](docs/database.md) | ER 図・表・制約・索引・同時操作の守り方 |
| [API](docs/api.md) | REST API と WebSocket の一覧・形・つなぎ直し方 |
| [Redis](docs/redis.md) | 置くもの・期限・キャッシュ・サーバー間の知らせ |
| [AWS の構成](docs/infrastructure.md) | 冗長化・自動デプロイ・費用・障害の試し方と復旧 |
| [技術スタック](docs/tech-stack.md) | 技術の比較と選んだ理由 |
| [非機能要件](docs/non-functional.md) | 性能・可用性・セキュリティなどの基準 |
| [モックアップの計画](docs/mockup-plan.md) | 作り方・見た目の決まり・本実装との違い。`mockup/` を `python3 -m http.server 8000` で開く |
| [テスト計画](docs/test-plan.md) | テストの層と観点・受け入れ条件との対応・キャッシュの効果の測り方・PR の順番と目安 |

## 手元での確認

Java 25 と Docker が要る。テストは、pg_bigm 入りの PostgreSQL（[db/Dockerfile](db/Dockerfile)）を使い捨てのコンテナで立ち上げて流す（初回はイメージを作るので数分かかる）。コンパイルにも Docker が要る。jOOQ のコードを、マイグレーションを当てた DB から作るため（マイグレーションと `db/` が変わらなければ、前回の結果を使い、コンテナは立ち上げない）。

CI（[.github/workflows/ci.yml](.github/workflows/ci.yml)）と同じ確認を、PR を出す前に流す。

```bash
(cd backend && ./gradlew build)             # 整形の確認・テスト・カバレッジの基準（計算 100%・Service 90%）
python3 -m unittest discover -s scripts     # AC を数えるスクリプトのテスト
scripts/ac_coverage.py                      # テストのない AC の一覧（F01 C のように機能を指定できる）
(cd backend && ./gradlew spotlessApply)     # 整形をかける
```

画面は Node.js 24 で、`frontend/` の下で流す。

```bash
npm ci
npm run format:check && npm run lint && npm run build && npm run test:coverage   # 整形・Lint・型とビルド・テスト（src/lib は分岐 90%）
npm run format                                                                    # 整形をかける
npm run test:e2e                                                                  # E2E（本物のブラウザ。下の説明）
```

E2E（Playwright）は、jar を作って手元の2台構成と画面の開発サーバーを起動し、終わったら止める（[frontend/playwright.config.ts](frontend/playwright.config.ts)）。2台構成がすでに動いていれば、それを使う。初回は `npx playwright install chromium` でブラウザを入れる。

- 8080 で `bootRun` の1台が動いていると、流す前の確かめで止まる（「別のサーバーにつながっていても届く」を確かめられないため）。止めてから流す
- 各画面のテストは、axe の違反がないことと、幅 320px で横スクロールが出ないことを、共通の関数（`frontend/e2e/support/checks.ts`）で確かめる

カバレッジのレポートは、サーバーが `backend/build/reports/jacoco/test/html/index.html`、画面が `frontend/coverage/index.html` にできる。

## アプリの起動

Docker・Java 25・Node.js 24 が要る。前回までの課題とポートが同じなので、先にそちらのコンテナとサーバーを止める（例：`cd ../筋トレ・運動記録アプリ（上級課題） && docker compose stop`）。

| ポート | 中身 |
|---|---|
| 5173 | 画面（Vite の開発サーバー）。`/api` と `/ws` を 8080 へ中継する |
| 8080 | サーバー1台（`bootRun`）か、2台の前に置く振り分け役（nginx）。同時には使えない |
| 5432・6379・4566 | PostgreSQL（pg_bigm 入り）・Valkey・LocalStack（S3 の代わり） |

LocalStack は、止めると中身（アバターなど）が消える。起動のたびにバケット `chat-local` を作り直す（`localstack/ready.d`）が、DB に残った置き場所の画像は見られなくなる（画面は表示名の1文字目を出す）。

### サーバー1台で開発する

```bash
docker compose up -d --wait                 # DB・Valkey・LocalStack（初回は DB のイメージを作るので数分かかる）
(cd backend && ./gradlew bootRun)           # サーバー（http://localhost:8080。起動のときに Flyway でテーブルを作る）
(cd frontend && npm run dev)                # 画面（http://localhost:5173）
```

### サーバー2台で動かす（AWS と同じ形。docs/infrastructure.md 8章）

```bash
(cd backend && ./gradlew bootJar)                          # jar を作る（イメージに入れる。コンテナの中ではビルドしない）
docker compose --profile servers up -d --wait --build      # 加えて、サーバー2台（api1・api2）と振り分け役（lb、8080）
(cd frontend && npm run dev)
```

- 振り分け役は、リクエストごとに（WebSocket はつなぎ始めごとに）2台へ交互に送る。どちらが答えたかは、応答のヘッダー `X-Upstream` で分かる（`curl -si localhost:8080/api/health | grep X-Upstream`）
- サーバーのログは JSON で出る。DB・Redis につながらないあいだは、10秒ごとに `dependency_down` が出る（`docker compose logs api1 | grep dependency_down`）
- 片方を止める：`docker compose stop api1`。止めるとき：`docker compose --profile servers stop`。DB を作り直すとき：`docker compose down -v`（データがすべて消える）

## 開発の状況

作業日は「コミットのある日」で数え、**止まる日（目安 × 1.5）に達したら一度止まって範囲か目安を決め直す**。工程3 以降の目安と PR の順番は、[テスト計画 10章](docs/test-plan.md#10-進め方)で PR の本数から出した。段階5 までの目安と止まる日は、段階0 の終わりに見直しの式で計算し直した値（はじめの目安はテスト計画 10.1）。

| 工程 | 内容 | 状況 | 目安 | 止まる日 | 実績 |
|---|---|---|---|---|---|
| 1 | 要件定義・運用ルール | 済み | 0.5日 | 1日 | 2日 |
| 2 | 設計 | 済み（PR 11本） | 4日 | 6日 | 3日 |
| 3 | モックアップ（PR 4本） | 済み | 2日 | 3日 | 1日 |
| 4 | 段階0：土台（PR 9本） | 済み（PR の順番は[テスト計画 10.3](docs/test-plan.md#103-段階0土台)） | 3.5日 | 5.5日 | 1日 |
| 5 | 段階1：認証・ワークスペース・チャンネル（PR 18本。5本目を2本に分けた） | 進行中（2026-12-19〜。PR の順番は[テスト計画 10.4](docs/test-plan.md#104-段階1認証ワークスペースチャンネルf-01f-27)） | 2日 | 3日 | |
| 6 | 段階2：リアルタイム配信・DM（PR 13本） | 未着手 | 2日 | 3日 | |
| 7 | 段階3：スレッド・添付・検索など（PR 12本） | 未着手 | 1.5日 | 2.5日 | |
| 8 | 段階4：通知・既読・オンライン状態・入力中（PR 12本） | 未着手 | 1.5日 | 2.5日 | |
| 9 | 段階5：AWS の冗長化・自動デプロイ（PR 7本） | 未着手 | 1日 | 1.5日 | |
| 10 | 最後の受け入れの確認（PR 3本） | 未着手 | 0.5日 | 1日 | |

工程1 は、2026-12-16 に上級課題の要件へ書き直したため、目安を超えた。

**工程2 の振り返り**（2026-12-18）

- 済み（11本）：予定の8本（技術スタックと非機能要件・機能の決まりごと・画面・DB・API・Redis・AWS の構成・テスト計画）と、予定になかった3本（Redis の障害への対応を決めた理由、PR の自動レビュー、授業を受けた WebSocket の STOMP への変更）
- 作業日は3日（2026-12-16〜18）。12-16 は工程1 を終えた日でもあるので、工程1 と工程2 の両方に数えた（全体の作業日は、12-14・16・17・18 の4日）。目安の4日より短い。予定外の3本は、文書の PR の合間に入れられた
- 自動レビューが、文書どうしの食い違い（オンラインの期限と心拍の途絶が合わず60秒を超える、など）を毎回見つけた。指摘は文書を開いて確かめてから直し、的外れだった1件（日付が未来に見える）は観点の文書に注記を足した
- DB と Redis は、仮の表とコンテナで試してから決めた（[DB 設計 8章](docs/database.md#8-試した結果)・[Redis の設計 10章](docs/redis.md#10-試した結果)）。実装の前に、同時の操作とメモリ不足の動きを確かめられた
- 残りの目安：工程3 以降の目安は、前回の実装の速さと PR の本数から今回出したばかりなので、見直しの式（[要件定義書 6.3](docs/requirements.md#63-進み方の決まり)）は工程3 の終わりから当てる。文書を書く速さは、実装の速さの手がかりにならないため（→ 工程3 の振り返りで、段階0 の終わりからに改めた）

**工程3 の振り返り**（2026-12-18）

- 済み（4本）：予定どおり、画面の枠とログイン、チャンネル・DM の画面、そのほかの画面とダイアログ、320px と状態の見直し。作業日は1日（12-18）で、目安の2日より短い
- 動かして初めて分かったことを、[モックアップの計画 5.3](docs/mockup-plan.md#53-本実装に持ち込むこと)にまとめた（日本語の変換中に描き直すと変換が切れる、届いた変化でフォーカスを失う、自分の退出で「外されました」が出る、など）。段階1〜4 のテストのケースに入れる
- 自動レビューは、4本とも1回目に指摘があった。うち2件は受け入れ条件との食い違い（編集でのメンションの通知 AC-F37-4、ログインの停止の時刻 F-05）で、モックの段階で直せた。直したあとのレビューは、どれも「指摘はありません」
- 確かめるとき、別のタブに前の版のコードが残っていると、データを互いに上書きし続けた。データの置き場所を版ごとに分けた
- 残りの目安：**据え置く**。工程3 の速さ（目安の0.5倍）で見直しの式を当てると残りは約半分になるが、モックアップはテストを書かない静的な JS で、TDD で作る本実装の速さの手がかりにならないため。式は、実装の実績が出る**段階0 の終わりから**当てる

**段階0 の振り返り**（2026-12-19）

- 済み（9本）：予定の8本と、7本目（手元の2台構成と Redis へのつなぎ直し）を2本に分けた1本。作業日は1日（12-19）で、目安の3.5日より短い
- 受け入れ条件：段階0 で確かめるのは AC-C-1 の一部（`/api/health` はログインなしで使える、ログインしていなければ WebSocket につなげない）。2本のテストを開いて、条件を確かめていることを照らし合わせた。残り（ほかの API はログインなしで使えない）は段階1 の1本目で確かめる
- 対応を数えるスクリプトが、コメントに書いた ID（「AC-F02-3 は段階2 で確かめる」）も「テストのある AC」に数えていた。段階の終わりで「テストのない AC」を見落とすので、コメントを除いて数えるように直した
- わざと壊す確認：9本とも、最初から通ったテストと済みの印を、誤りを入れて落ちることで確かめた（各 PR の「Red → Green の記録」）。CI はカバレッジの基準を下回らせて落ちることを確かめた（2本目）
- 動かして初めて分かったこと：Redis の購読の部品は、既定では知らせを1件ごとに別のスレッドで配り、届く順番の保証がない（1本のスレッドにした）。Redis が一時停止して応えないと、部品は切れたことに気づかない（自分あての確認で気づく見張りを足した）。nginx は既定では厳密に交互に振り分けない
- 自動レビューが、DB の確かめで接続の貸し出しを使うと、混んだときに誤って「止まった」と出ることを見つけた。テストで再現してから直した。前提が違っていた指摘（振り分けは接続ごと）は、手元で確かめて理由をコメントし、誤解のもとだった書き方を直した
- 読み替えたこと：9本目の済みの印「ログイン画面が開き、axe の違反がない」は、ログインの画面がまだないので、トップの仮の画面で確かめた。S-01 への置き換えは段階1 の3本目で行う
- 残りの目安：見直しの式を、ここから当てた（実績1日 ÷ 目安3.5日。工程1〜3 は実装の手がかりにならないので入れない）。段階1〜5 と最後の確認の目安は、合計 23.5日から 8.5日になった。段階0 は画面がほとんどなく、前回の反省②のとおり、画面の多い段階1 は遅くなるおそれがある。止まる日で気づけるので、式のとおりにする

## 開発の進め方

運用のルールは [CLAUDE.md](CLAUDE.md) にまとめている。`main` へ直接コミットせず、Issue → ブランチ → PR で進める。機能の追加・変更はテスト駆動（TDD）で行う。

### 自動レビュー

PR を作ったときと push したときに、GitHub Actions で Claude Code がレビューし、PR にコメントする（観点は [.github/claude-review.md](.github/claude-review.md)）。Claude のサブスクリプションの利用枠を使う。下書き、fork からの PR、bot の PR は対象外。

認証の登録（最初の1回と、1年の期限が切れる前）：

```bash
claude setup-token                          # ブラウザで許可すると、トークンが表示される
gh secret set CLAUDE_CODE_OAUTH_TOKEN       # 表示されたトークンを貼り付ける
```

トークンは GitHub の Secrets だけに置き、ファイルやコメントに書かない。
