# API 設計

画面とサーバーのやり取りをまとめる。動きの決まりは[機能の決まりごと](features.md)（F-xx）、表は [DB 設計](database.md)を参照。

| 経路 | 使うもの |
|---|---|
| REST（`/api`） | 保存する操作と、データの取得のすべて |
| WebSocket（`/ws`、STOMP） | サーバーからの知らせ、入力中 |

実装したあとは、REST の項目と型は、コードから作る API 仕様書（`docs/openapi.yaml`。前回と同じく springdoc で作り、CI で最新かを確かめる）を正とする。この文書には、一覧・決まり・WebSocket の形を残す。

## 1. REST の共通の決まり

| 項目 | 決まり |
|---|---|
| 形式 | JSON。キーはキャメルケース。アバターの送信だけ `multipart/form-data` |
| 日時 | ISO 8601 の UTC（`2026-12-18T01:02:03Z`）。表示の時間帯は画面で変える |
| ログイン | Cookie（HttpOnly・Secure・SameSite=Lax）。14日使わないと切れる（サーバーの側で数える。Cookie の期限は、ブラウザを閉じても消えないよう、ブラウザが認める最長の400日にする）。Secure は https で届いたリクエストに付く。AWS では振り分け役の後ろで http になるので、段階5 で転送ヘッダー（`X-Forwarded-Proto`）を読む設定にして、付くことを確かめる |
| CSRF 対策 | 変更する操作では、Cookie `XSRF-TOKEN` の値をヘッダー `X-XSRF-TOKEN` に入れる |
| ログインの要否 | 「公開」と書いたもののほかは、すべて必要 |
| 権限 | 見られる会話（[DB 設計 4章](database.md#4-見られる会話)）の条件を必ず通す |
| 続きの取得 | 投稿は `seq` の番号、ほかは応答の `nextCursor` を渡す |

### 1.1 エラー

`application/problem+json`（RFC 9457）で返す。画面は `code` で見分け、文は画面の側で用意する。

```json
{ "status": 400, "code": "VALIDATION_ERROR", "errors": [{ "field": "name", "code": "TOO_LONG" }], "requestId": "…" }
```

- `errors` は項目ごとに1件。理由の `code` は `REQUIRED`（入っていない）・`TOO_SHORT`・`TOO_LONG`（文字数）・`TOO_MANY_BYTES`（パスワードの72バイト）・`INVALID_FORMAT`（使えない文字）・`TOO_LARGE`（ファイルの大きさ）・`UNSUPPORTED_TYPE`（ファイルの形式）・`MISMATCH`（確認のための入力が合わない。ワークスペースの削除の名前）・`TOO_MANY`（件数。チャンネルへの招待の人数）。本文が JSON として読めないときは、`errors` のない `VALIDATION_ERROR`。URL の中の番号（`?before=` など）が数字でなければ、その名前の項目の `INVALID_FORMAT`
- `requestId` はリクエストごとの ID。サーバーのログ（JSON の `requestId`）にも同じ値が出るので、画面で起きた失敗をログから探せる
- Controller に届く前に断るとき（ログインなしの 401、CSRF の 403）も、同じ形で返す

| 状態 | code | 場合 |
|---|---|---|
| 400 | `VALIDATION_ERROR` | 入力が決まりの外 |
| 400 | `WRONG_PASSWORD` | 確認のための今のパスワードが違う（F-04） |
| 401 | `UNAUTHENTICATED` | ログインしていない、切れた |
| 401 | `BAD_CREDENTIALS` | ログインの失敗 |
| 403 | `FORBIDDEN` | 見えるが、権限がない |
| 403 | `CSRF` | CSRF の値が違う |
| 404 | `NOT_FOUND` | ない、または見えない。期限切れ・無効・でたらめな招待リンクも同じ |
| 409 | `USERNAME_TAKEN`・`CHANNEL_NAME_TAKEN` | 使われている名前 |
| 409 | `OWNER_MUST_TRANSFER` | オーナーのまま退出・退会しようとした |
| 409 | `GENERAL_CHANNEL` | `#general` にできない操作 |
| 409 | `DM_PARTNER_LEFT`・`THREAD_ROOT_DELETED` | もう書けない場所 |
| 409 | `CONFLICT` | 同時の操作とぶつかった（取り直してもらう）。別の会話の投稿で使った `clientPostId` を送った |
| 429 | `LOGIN_LOCKED` | ログインを止めている。パスワードの変更・退会でも返す。`Retry-After` に残りの秒数 |
| 503 | `UNAVAILABLE` | Redis が使えない（[非機能要件 5.1](non-functional.md#51-redis-の障害への対応)） |
| 503 | `OTHER_SESSIONS_REMAIN` | パスワードは変えたが、ほかのブラウザのログインを消せなかった。`UNAVAILABLE`（変える前の失敗）と分けるのは、画面が「変わった」と伝え、古いパスワードでの再送を防ぐため |

## 2. REST の一覧

`{w}` はワークスペース、`{c}` は会話（チャンネルか DM）、`{p}` は投稿、`{u}` は人の ID。

### 2.1 認証・自分

| 操作 | 内容 | 機能 |
|---|---|---|
| `POST /api/auth/signup`（公開） | 登録してログインする | F-01 |
| `POST /api/auth/login`（公開） | ログイン | F-02, F-05 |
| `POST /api/auth/logout` | このブラウザだけログアウト | F-02 |
| `GET /api/me` | 自分の情報 | F-03 |
| `PATCH /api/me` | 表示名・ステータスの変更 | F-03 |
| `PUT /api/me/avatar`・`DELETE /api/me/avatar` | アバターを送る・外す | F-03 |
| `PUT /api/me/password` | パスワードの変更。ほかのブラウザをログアウトする | F-04, F-05 |
| `GET /api/me/withdrawal` | 退会できるか。オーナーのワークスペースと、消えるチャンネルを返す | F-04 |
| `POST /api/me/withdrawal` | 退会（今のパスワードを送る） | F-04, F-05 |
| `GET /api/users/{u}/avatar` | アバターの画像へ転送する（本人と、同じワークスペースの人だけ） | F-03 |

今のパスワードの確認（パスワードの変更・退会）は、ログインと同じく、確かめる前に失敗の回数を数え、ログインの失敗と合わせて数える（[Redis の設計 4章](redis.md#4-ログイン試行の制限f-05)、AC-F05-5）。入っていないときだけは、確かめずに 400（`REQUIRED`）で断り、数えない。オーナーのワークスペースがあると、退会は 409 `OWNER_MUST_TRANSFER` で断る（AC-F04-4）。どのワークスペースかは、退会の前の確認（`GET /api/me/withdrawal`）で返す。

ログインしたら、セッションの ID を作り直す（ほかの人が用意した ID を使わせる攻撃を防ぐため）。前のログインの状態が残っていれば、ID を付け替えずに消してから新しく作る。付け替えだと、前のログインでつないだ WebSocket が古い ID のまま残り、あとでログアウトしても閉じられないため（前のログインの WebSocket は `4401` で閉じる）。

| 操作 | 送るもの | 返すもの |
|---|---|---|
| 登録 | `{"username", "password"}` | 201 と自分の情報。入力が決まりの外なら 400、使われているユーザーID なら 409 `USERNAME_TAKEN` |
| ログイン | `{"username", "password"}`（ユーザーID の大文字・小文字は問わない） | 200 と自分の情報。違えば 401 `BAD_CREDENTIALS`（どちらが違うか、登録があるかは教えない）。止めていれば 429 `LOGIN_LOCKED` と `Retry-After`（[Redis の設計 4章](redis.md#4-ログイン試行の制限f-05)）。失敗の回数を数えられなければ 503 `UNAVAILABLE` |
| ログアウト | なし | 204 |
| 自分の情報 | なし | `{"id", "username", "displayName", "statusText", "avatarUrl"}`。`avatarUrl` はアバターの URL（`/api/users/{u}/avatar?v=<版>`）で、なければ `null` |
| プロフィールの変更 | `{"displayName", "statusText"}`。送った項目だけを変える | 200 と自分の情報。決まりの外なら 400（項目ごとの理由）で、どちらも変えない |
| アバターを送る | `multipart/form-data` の項目 `file`（5MB まで） | 200 と自分の情報。中身で形式を確かめ、だめなら 400（項目 `file` の理由は `REQUIRED`・`TOO_LARGE`・`UNSUPPORTED_TYPE`）で変えない。S3 に置けなければ 503 `UNAVAILABLE` |
| アバターを外す | なし | 200 と自分の情報 |
| パスワードの変更 | `{"currentPassword", "newPassword"}` | 204。このブラウザは使い続けられ、ほかのブラウザのログインは消す（そのログインの WebSocket は `4401` で閉じる）。入力が決まりの外なら 400（新しいパスワードは登録と同じ決まり）。今のパスワードが違えば 400 `WRONG_PASSWORD`。止めていれば 429 `LOGIN_LOCKED`。失敗の回数を数えられなければ 503 `UNAVAILABLE`（変えていない）。ほかのログインを消せなければ 503 `OTHER_SESSIONS_REMAIN`（パスワードは変わっている） |
| 退会の前の確認 | なし | `{"ownedWorkspaces": [{"id", "name"}], "vanishingChannels": [{"conversationId", "name", "workspaceId", "workspaceName"}]}`。オーナーのワークスペース（作った順）と、自分だけが参加しているプライベートチャンネル（退会で消えるもの。ワークスペースの作った順、同じなら名前の順） |
| 退会 | `{"password"}`（今のパスワード） | 204。すべてのワークスペースとチャンネルから抜け、参加者がいなくなったプライベートチャンネルは消える（DM の参加の行は残すが、ワークスペースのメンバーでないので見られない）。オーナーのワークスペースがあれば 409 `OWNER_MUST_TRANSFER` で、何も変えない。すべてのブラウザのログインを消す。パスワードとプロフィールを消し、表示名はユーザーID に戻す（画面には「退会したユーザー」と出す）。アバターのファイルは消す予定表に入れる。失敗の返し方はパスワードの変更と同じ（`OTHER_SESSIONS_REMAIN` は返さない）。ログインやプロフィールのキャッシュを直せなくても、退会は DB で確定しているので 204 を返す（自分の情報は退会したかを DB で見るので、残ったログインでも 401 になる。ほかの人の画面の名前は、キャッシュの期限の10分まで退会前のまま出ることがある） |
| アバターを見る | なし | 302 で、15分だけ有効な S3 の URL へ転送する。`Cache-Control: private, max-age=600` で、ブラウザは転送先を10分使い回す。見られない人・ない人は 404 `NOT_FOUND` |

アバターは、差し替えるたびに置き場所（`avatars/{u}/<乱数>`）を変え、その乱数を版として URL に入れる。同じ URL のままだと、ブラウザが古い画像を使い続けるため。前のファイルは、DB を変えるのと同じトランザクションで S3 から消す予定表（[DB 設計 3章](database.md) `file_deletions`）に入れ、1分ごとの片付けで消す。

CSRF の値（Cookie `XSRF-TOKEN`）は、どの応答でも、まだ持っていなければ受け取れる。画面は、最初に開いたときの `GET /api/me` で受け取ってから、登録・ログインを送る。

運用のための API：`GET /api/health`（公開）は、動いていれば 200 と版の番号（`{"version": "<コミットの短い番号>"}`）を返す。DB と Redis の状態は含めない。リポジトリが公開なので、版の番号は見えてもよい。

### 2.2 ワークスペース

| 操作 | 内容 | 使える人 | 機能 |
|---|---|---|---|
| `GET /api/workspaces` | 参加しているもの。役割と `#general` を含む。未読の有無は、未読を作る段階4 の1本目で足す | 本人 | F-13 |
| `POST /api/workspaces` | 作る。`#general` も作る | 全員 | F-10, F-26 |
| `GET /api/workspaces/{w}/sidebar` | サイドバー（3.2） | メンバー | F-22, F-31, F-50, F-51, F-55 |
| `PATCH /api/workspaces/{w}` | 名前の変更 | オーナー | F-16 |
| `POST /api/workspaces/{w}/deletion` | 削除。確認のため名前を送り、サーバーでも比べる | オーナー | F-16 |
| `PUT /api/workspaces/{w}/owner` | 譲渡 | オーナー | F-16 |
| `GET /api/workspaces/{w}/members` | メンバーの全員と、オンライン状態。絞り込みは画面で行う | メンバー | F-14, F-60 |
| `DELETE /api/workspaces/{w}/members/me` | 退出 | メンバー | F-16 |
| `DELETE /api/workspaces/{w}/members/{u}` | キック | オーナー | F-15 |
| `GET`・`POST`・`DELETE /api/workspaces/{w}/invite` | 招待リンクを見る・発行し直す・無効にする | オーナー | F-11 |
| `GET /api/invites/{token}`（公開） | 名前とメンバーの数。ログインしていれば、参加済みかも返す | 全員 | F-12 |
| `POST /api/invites/{token}/acceptance` | 参加する | 全員 | F-12, F-26 |

| 操作 | 送るもの | 返すもの |
|---|---|---|
| 一覧 | なし | `[{"id", "name", "role", "generalChannelId"}]`。参加した順。`role` は `owner` か `member`。`generalChannelId` は `#general` の会話の ID（開いたことのないワークスペースでは、ここを開く） |
| 作る | `{"name"}`（1〜50文字。前後の空白は除く） | 201 と、一覧の1件と同じ形（`role` は `owner`）。決まりの外なら 400（項目 `name` の理由は `REQUIRED`・`TOO_LONG`・`INVALID_FORMAT`） |
| 名前の変更 | `{"name"}`（作るときと同じ決まり） | 200 と、一覧の1件と同じ形。決まりの外なら 400 |
| 削除 | `{"name"}`（今の名前。前後の空白は除いて比べる） | 204。チャンネル・招待リンク・メンバーも消える。名前が合わなければ 400（項目 `name` の理由は `MISMATCH`。入っていなければ `REQUIRED`） |
| 譲渡 | `{"userId"}`（メンバーの1人） | 204。元のオーナーはメンバーになる。相手がメンバーでなければ 404、`userId` がなければ 400（`REQUIRED`）。自分を選ぶと、何も変えずに 204 |
| 退出 | なし | 204。ワークスペースのチャンネルからも抜け、参加者がいなくなったプライベートチャンネルは消える。オーナーは 409 `OWNER_MUST_TRANSFER` |
| メンバー一覧 | なし | `[{"id", "username", "displayName", "statusText", "avatarUrl", "role"}]`。オーナーが先頭で、あとは表示名の順（日本語の辞書の順。英字はかなより前。大文字と小文字、ひらがなとカタカナは区別しない。同じなら ID の順）。`avatarUrl` は自分の情報（2.1）と同じ形。オンライン状態は段階4 の6本目で足す |
| キック | なし | 204。キックした人はワークスペースのチャンネルからも外れ（参加者がいなくなったプライベートチャンネルは消える）、今の招待リンクは無効になる。相手がメンバーでなければ 404、自分は 403 |
| 招待リンクを見る | なし | `{"token", "expiresAt"}`。発行していない・期限が切れた・無効にしたときは 204 |
| 招待リンクを発行し直す | なし | 200 と、見るときと同じ形。前のリンクは使えなくなる |
| 招待リンクを無効にする | なし | 204（リンクがなくても同じ） |
| 招待リンクを開く | なし | `{"workspaceId", "name", "memberCount", "joined"}`。`joined` は参加済みか。ログインしていなければ `null` |
| 参加する | なし | 200 と、一覧の1件と同じ形。参加済みなら、何もせずに同じ形を返す（`role` はそのときの役割） |

- オーナーの操作（名前の変更・削除・譲渡・キック・招待リンク）は、メンバーでない人には 404、メンバーだがオーナーでない人には 403 を返す（AC-F16-6）
- 招待のトークンは256ビットの乱数を、URL に使える Base64（43文字）で書いたものにする。総当たりで当てることは現実的にできないので、回数の制限は付けない
- 期限は発行の7日後の時刻で、その時刻からは使えない。期限切れ・無効・でたらめなリンクは、開くのも参加も同じ 404 にし、どのワークスペースのものかを教えない
- トークンはサーバーのログに残さない。サーバーはリクエストの URL をログに出さない。URL を出す仕組み（アクセスログなど）を足すときは、`/api/invites/***` と伏せる

### 2.3 チャンネル・DM

| 操作 | 内容 | 使える人 | 機能 |
|---|---|---|---|
| `GET /api/workspaces/{w}/channels` | パブリックの全部と、参加しているプライベート | メンバー | F-22 |
| `POST /api/workspaces/{w}/channels` | 作る | オーナー | F-20 |
| `GET /api/conversations/{c}` | 会話の情報。参加していないパブリックは、名前・説明・参加者の数だけ | メンバー（プライベートと DM は参加者） | F-22, F-31 |
| `PATCH /api/channels/{c}` | 名前・説明の変更 | オーナー | F-25 |
| `DELETE /api/channels/{c}` | 削除 | オーナー | F-21 |
| `PUT /api/channels/{c}/visibility` | 公開・非公開の切替 | 参加しているオーナー | F-24 |
| `POST /api/channels/{c}/join` | パブリックに参加する | メンバー | F-22 |
| `GET /api/channels/{c}/members` | 参加者の一覧 | 参加者 | F-27, F-37 |
| `POST /api/channels/{c}/members` | プライベートに招待する（`userIds`） | 参加者 | F-23 |
| `DELETE /api/channels/{c}/members/me` | 退出 | 参加者 | F-22 |
| `DELETE /api/channels/{c}/members/{u}` | 外す | 参加しているオーナー | F-27 |
| `PUT /api/channels/{c}/mute` | ミュートの切替 | 参加者 | F-55 |
| `POST /api/workspaces/{w}/dms` | 相手との DM を開く。なければ作る | メンバー | F-31 |

オーナーが編集・削除できるのは、パブリックと、参加しているプライベート。

| 操作 | 送るもの | 返すもの |
|---|---|---|
| 一覧 | なし | `[{"conversationId", "name", "description", "isPrivate", "isGeneral", "memberCount", "joined"}]`。`#general` が先頭で、あとは名前の順（メンバー一覧と同じ辞書の順。同じなら ID の順）。`joined` は見る人が参加しているか。絞り込みは画面で行う。メンバーでなければ 404 |
| 作る | `{"name", "description", "isPrivate"}`。名前は1〜50文字で、空白・`#`・`@`・見えない文字（ゼロ幅スペースなど。絵文字の組み立てに使うゼロ幅接合子は除く）は使えず、英字（A〜Z）は小文字にそろえる。説明は0〜250文字で、送らなければ空。どちらも前後の空白は除く。`isPrivate` を送らなければパブリック | 201 と一覧の1件と同じ形。作った人は参加者になる。決まりの外なら 400（項目 `name`・`description` の理由）。同じ名前（`general` を含む）があれば 409 `CHANNEL_NAME_TAKEN`。メンバーは 403、メンバーでなければ 404 |
| 参加する | なし | 204。既読の位置は、今の変更番号にする（過去の投稿は既読）。参加済みなら何もせず 204。参加していないプライベート・ない・メンバーでないワークスペースのものは 404 |
| 退出 | なし | 204。参加者がいなくなったプライベートチャンネルは消える（画面が先に警告する。AC-F22-4）。パブリックは0人でも残る。参加していなければ 404、`#general` は 409 `GENERAL_CHANNEL` |
| 名前・説明の変更 | `{"name", "description"}`。送った項目だけを変える。決まりは作るときと同じ | 200 と一覧の1件と同じ形。決まりの外なら 400、同じ名前があれば 409 `CHANNEL_NAME_TAKEN`。`#general` は説明だけを変えられ、名前を送ると 409 `GENERAL_CHANNEL` |
| 削除 | なし | 204。参加の行と投稿も消える（添付を消すのは、作る段階で足す）。`#general` は 409 `GENERAL_CHANNEL` |
| 公開・非公開の切替 | `{"isPrivate"}` | 204。参加者は変わらない。送らなければ 400（`REQUIRED`）。参加していないオーナーは 403。`#general` は 409 `GENERAL_CHANNEL` |
| 参加者の一覧 | なし | メンバー一覧（2.2）と同じ形と並び。`role` はワークスペースでの役割。参加していないパブリックは 403 |
| 招待 | `{"userIds": [<人の ID>]}`（1人以上） | 204。既読の位置は、今の変更番号にする。参加済みの人は何もしない（同時に同じ人を招待しても1件）。ワークスペースのメンバーでない人が1人でもいれば 404 で、だれも入れない。パブリックへの招待は 403。だれも選ばなければ 400（`REQUIRED`）。101人以上（同じ人は1人と数える）は 400（`TOO_MANY`） |
| 外す | なし | 204。自分は 403（退出を使う）。相手が参加していなければ 404。参加していないオーナーは 403。`#general` は 409 `GENERAL_CHANNEL` |

権限の確かめ方（編集・削除・切替・参加者の一覧・招待・外す）：参加していないプライベートは、オーナーにも見えないので 404。見えるが「使える人」でなければ 403。オーナーの操作は、ワークスペースの行を `FOR SHARE` でロックしてからオーナーかを確かめる（同時の譲渡と順番を決める）。

### 2.4 投稿

| 操作 | 内容 | 使える人 | 機能 |
|---|---|---|---|
| `GET /api/conversations/{c}/posts` | 本体の投稿50件。`before`・`after`・`around` に `seq` を渡す。なければ最新。会話の `lastSeq` も返す | 参加者 | F-30, F-39 |
| `GET /api/conversations/{c}/changes?since=` | その番号より後に変わった投稿。200件を超えたら `tooMany: true` だけを返し、画面は最新を取り直す | 参加者 | F-40 |
| `POST /api/conversations/{c}/posts` | 投稿・返信。`clientPostId`・`body`・`parentId`・`attachmentIds` | 参加者 | F-30, F-33, F-35, F-37 |
| `GET /api/posts/{p}` | 1件。`?post=` の URL を開くときに、場所を知るために使う | 参加者 | F-38, F-54 |
| `PATCH /api/posts/{p}` | 編集 | 書いた人 | F-32, F-37 |
| `DELETE /api/posts/{p}` | 削除 | 書いた人、チャンネルに参加しているオーナー | F-32, F-41 |
| `GET /api/posts/{p}/replies` | 返信50件。渡し方は本体と同じ | 参加者 | F-33, F-39 |
| `PUT`・`DELETE /api/posts/{p}/reactions/{emoji}` | リアクションを付ける・外す。何度送っても結果は同じ | 参加者 | F-36 |
| `GET /api/posts/{p}/readers` | 読んだ人の一覧 | 書いた人 | F-62 |

同じ `clientPostId` をもう一度送ると、新しく作らず、先にできた投稿を 200 で返す（初めては 201）。

| 操作 | 送るもの | 返すもの |
|---|---|---|
| 投稿する | `{"clientPostId", "body"}`。`clientPostId` は画面が投稿ごとに作る UUID。本文は1〜4,000文字で、空白・改行・見えない文字だけは不可。前後の空白は除かずに保存する。DB に保存できない文字（NUL、対になっていないサロゲート）は使えない | 201 と `{"post", "users"}`（3.1）。決まりの外なら 400（項目 `body`・`clientPostId` の理由）。会話がない・参加していなければ 404 |
| 一覧 | `before`・`after`・`around` のどれか1つ（2つ以上は 400）。`before` はその番号より前、`after` はより後、`around` はその番号までの25件と、より後の25件 | `{"posts", "users", "lastSeq", "hasBefore", "hasAfter"}`。`posts` は古い順。`hasBefore`・`hasAfter` は、返した投稿より前・後にまだあるか。会話がない・参加していなければ 404 |

- 参加していないパブリックも、403 ではなく 404 にする（AC-C-2。参加者の一覧とは違う）
- `lastSeq` は、投稿より**先に**読んだ値。後に読むと、間に入った投稿が一覧にないまま「反映済み」になり、画面が抜けに気づけないため
- `parentId` は段階3 の返信、`attachmentIds` は段階3 の添付で足す。それまでは送っても使わない

下書き（F-42）はブラウザの中、マークダウン（F-34）は画面の表示なので、API はない。本文は書かれたままの文字で返す。

### 2.5 添付

```mermaid
sequenceDiagram
  participant B as 画面
  participant A as API
  participant S as S3
  B->>A: POST /api/conversations/{c}/attachments（名前・形式・大きさ）
  A-->>B: 送る先の URL（15分だけ有効）
  B->>S: PUT（進み具合を出す）
  B->>A: POST /api/attachments/{id}/completion
  A->>S: 大きさと中身の先頭を確かめ、別の場所へ写す
  A-->>B: 使える
  B->>A: 投稿（attachmentIds）
```

| 操作 | 内容 | 使える人 | 機能 |
|---|---|---|---|
| `POST /api/conversations/{c}/attachments` | 送る先の URL を発行する | 参加者 | F-35 |
| `POST /api/attachments/{id}/completion` | 中身を確かめる。だめなら 400（`VALIDATION_ERROR`。項目の `code` は `UNSUPPORTED_TYPE` か `SIZE_MISMATCH`）で、ファイルも消す | 送った人 | F-35 |
| `DELETE /api/attachments/{id}` | 投稿する前に取り消す | 送った人 | F-35 |
| `GET /api/attachments/{id}/file` | 権限を確かめ、15分だけ有効な S3 の URL へ転送する（302） | 参加者（投稿する前は送った人だけ） | F-35 |

- **確かめたあとで、別の場所へ写す**。送る先の URL は期限まで何度でも使え、確かめたあとに中身を差し替えられるため
- 画面は、S3 の URL ではなく `/file` の URL を使う。期限を気にせず、開くたびに権限を確かめられる。転送先は、画面の中で10分だけ使い回す（URL は最長でも発行から15分で切れる）
- アバターは5MB までと小さいので、S3 と直接やり取りせず、API で受け取って確かめる

### 2.6 既読・通知・検索

| 操作 | 内容 | 機能 |
|---|---|---|
| `PUT /api/conversations/{c}/read` | 本体をここまで表示した（`seq`）。前には戻らない | F-50〜F-52, F-62 |
| `PUT /api/conversations/{c}/unread-from` | この投稿から未読にする（`postId`） | F-52 |
| `PUT /api/posts/{p}/thread-read` | スレッドをここまで表示した（`seq`） | F-53, F-62 |
| `GET /api/workspaces/{w}/activity` | メンションと返信を20件ずつ | F-51, F-53, F-54 |
| `PUT /api/activity/{p}/read` | 1件を既読にする（編集で足されたメンションなど） | F-51 |
| `GET /api/workspaces/{w}/search` | 検索。`q`・`from`（人）・`in`（会話）・`after`・`before`（日時）。合計の件数と20件 | F-38, F-43 |

- 既読は、画面が約1秒ごとにまとめて送る（N-20）
- 検索の日付は、画面が見ている人の時間帯で「始まりの日の0時」「終わりの日の翌日の0時」に変えて送る。サーバーは `after` 以上、`before` 未満で探す

## 3. 主なデータの形

### 3.1 投稿

```json
{
  "id": 120, "conversationId": 3, "parentId": null, "authorId": 7,
  "seq": 45, "changeSeq": 52,
  "body": "@tanaka_01 **確認**お願いします", "mentions": [{ "userId": 9, "username": "tanaka_01" }],
  "attachments": [{ "id": 5, "kind": "image", "fileName": "a.png", "byteSize": 1200, "width": 800, "height": 600 }],
  "reactions": [{ "emoji": "heart", "userIds": [9, 12] }],
  "replyCount": 2, "lastReplyAt": "2026-12-18T01:10:00Z",
  "createdAt": "2026-12-18T01:02:03Z", "editedAt": null, "deletedAt": null,
  "readCount": 4
}
```

- 人の名前は投稿に埋め込まず、応答の `users`（ID ごとの `{"displayName", "avatarUrl", "deleted"}`）にまとめる。表示名が変わったとき、1か所を直せば済む。`avatarUrl` は自分の情報（2.1）と同じ形。退会した人の `displayName` は「退会したユーザー」にして返す
- `mentions`・`attachments`・`reactions` は段階3、`readCount` は段階4 で足す
- `readCount` は、自分の投稿にだけ入れる。WebSocket で配る投稿には入れない
- リアクションは付けた人の ID で返す。数・自分が付けたか・名前の一覧を、画面で作れる
- 消えた投稿は `body` を `null`、付いていたものを空にして返す

### 3.2 サイドバー

```json
{
  "channels": [{ "conversationId": 3, "name": "企画", "isPrivate": false, "isGeneral": false, "isMuted": false, "hasUnread": true, "mentionCount": 1, "lastSeq": 52 }],
  "dms": [{ "conversationId": 8, "partnerId": 9, "unreadCount": 2, "lastPostAt": "2026-12-18T01:00:00Z", "lastSeq": 14 }],
  "activityUnreadCount": 3, "users": {}
}
```

数は100で打ち切る（画面は「99+」と出す）。`lastSeq` は、取りこぼしの確認（5.2）にも使う。

`channels` は参加しているチャンネルで、`#general` が先頭、あとは名前の順。段階1 では `channels` だけを返し、各チャンネルの `hasUnread`・`mentionCount` は未読とメンションを作る段階4、`dms`・`users` は DM を作る段階2 の8本目、`activityUnreadCount` は段階4 で足す。

## 4. WebSocket

### 4.1 つなぎ方

[技術スタック 2.1](tech-stack.md#21-websocket-の形式--stompsockjs-なし-本人宛ての受け口1つ) のとおり、**STOMP を使い、SockJS は使わない**。画面は `@stomp/stompjs` で `/ws` にブラウザの WebSocket で直接つなぐ。

1. **つなぐ（HTTP から WebSocket に切り替える）**：ログインの Cookie と、接続元（`Origin`）がこのアプリであることを確かめる。だめなら、つながる前に HTTP で断る（未ログインは 401、接続元が違えば 403）。ブラウザの画面からは理由が見えないので、つなげなかったら `GET /api/me` を呼び、401 なら S-01 へ移る
2. **`CONNECT` を送る**：ヘッダーに、REST と同じ CSRF の値（`X-XSRF-TOKEN`）と、心拍の間隔（`heart-beat: 10000,10000`）を入れる。CSRF の値は、つなぐたびに Cookie `XSRF-TOKEN` から読む。違えば `ERROR` を返して切る
3. **購読する**：`/user/queue/events` の1つだけ。参加しているすべてのワークスペースの知らせが、ここに届く

- 1つのタブに1本
- 許すのは、上の購読先と、4.2 の送り先だけ。ほかの購読・送信は `ERROR` を返して切る
- **心拍**：画面とサーバーが10秒ごとに送り合う。画面は、**20秒何も届かなければ**つなぎ直す。サーバーは、接続ごとに最後に何かが届いた時刻を覚え、**25秒何も届かなければ切る**（Spring の簡易ブローカーの心拍の確かめに任せず、5秒ごとに自分で確かめる）。この時刻は、オンライン状態の期限を延ばすかどうかにも使う（[Redis の設計 5章](redis.md#5-オンライン状態f-60)）。サーバーが黙って止まっても、20秒で気づき、30秒以内に戻るため（N-30）。裏のタブではブラウザがタイマーを遅らせるので、画面の心拍は `@stomp/stompjs` の Web Worker で動かす方式にする
- サーバーは、つながっている接続のログインを60秒ごとに Redis で確かめ直し、もう無ければ `4401` で閉じる。ログインが消えた通知が届かなかったとき（Redis の障害のあいだに消えた、など）も、配信を止めるため（N-41）。Redis が使えずに確かめられない回は、どの接続も閉じない。参加しているかは確かめ直さない。会話・ワークスペースの知らせは、配るたびに DB で今の参加者を確かめるため（[Redis の設計 7章](redis.md#7-サーバー間の知らせ)）
- ログインの状態が消えたら（ログアウト・パスワードの変更・退会・期限切れ）、そのログインでつないだ WebSocket を、サーバーから `4401` で閉じる（AC-F02-3）。Spring Session が Valkey の通知（消えた・期限切れ）から出す知らせを受けて閉じる。Spring Session の WebSocket の仕組みは、閉じる番号が 1008 に決まっていて `4401` にできないので使わない（4.5）

知らせは、STOMP の `MESSAGE` の本文に、すべて次の形の JSON で入れる。

```json
{ "type": "post.changed", "data": { } }
```

### 4.2 画面 → サーバー

| 送り先 | data | 決まり |
|---|---|---|
| `/app/typing` | `conversationId`・`rootPostId`（スレッドなら） | 3秒に1回まで。それより多いもの、参加していない場所のものは捨てる |

1件は1KB まで。知らない形のものは捨てる。接続の維持の確認は、STOMP の心拍で行うので送らない。

### 4.3 サーバー → 画面

| type | 中身 | 届ける相手 | 機能 |
|---|---|---|---|
| `ready` | 購読を受け付けた。このあと取りこぼしを確かめる | その接続だけ | F-40 |
| `resync` | サーバーが Redis につなぎ直した。取りこぼしを確かめる | そのサーバーにつながる接続すべて | F-40 |
| `post.changed` | `conversationId`・`changeSeq`（今回の変更番号）・変わった投稿・`users` | 参加者 | F-30〜F-33, F-35〜F-37, F-41 |
| `post.readCounts` | 投稿の ID と `readCount` の組 | **書いた人だけ** | F-62 |
| `activity.changed` | 会話のメンションの数、メンションと返信の数 | 数が変わった本人 | F-51, F-53, F-54 |
| `read.changed` | 会話（かスレッド）と、読んだ位置 | 本人の画面すべて（読んだ画面では位置が変わらない） | F-52 |
| `typing` | `conversationId`・`rootPostId`・`userId` | 本人を除く参加者 | F-61 |
| `presence.changed` | `userId`・`online` | 同じワークスペースの人 | F-60 |
| `user.changed` | 変わった人の情報 | 同じワークスペースの人 | F-03, F-04 |
| `workspace.changed` | 名前・オーナー | メンバー | F-16 |
| `workspace.membersChanged` | `workspaceId`（画面は取り直す） | メンバー | F-12, F-14, F-15 |
| `workspace.removed` | `workspaceId`・名前・理由（`kicked`・`left`・`deleted`） | 見られなくなった人 | F-15, F-16 |
| `workspace.channelsChanged` | `workspaceId` だけ（画面は一覧を取り直す） | メンバー | F-20〜F-22, F-24, F-25 |
| `conversation.changed` | 会話の情報、参加者の数、ミュート | 参加者（ミュートは本人だけ） | F-24, F-25, F-27, F-55 |
| `conversation.added` | 会話の情報 | 参加した・招待された人。DM は、最初の投稿のときに2人 | F-12, F-22, F-23, F-31 |
| `conversation.removed` | `conversationId`・名前・理由（`removed`・`left`・`deleted`） | 見られなくなった人 | F-21, F-22, F-27 |

- 本人宛ての受け口に送るので、同じ人が複数のタブを開いていれば、すべてに届く。`ready`・`resync` だけは、その接続に送る
- `ready` は購読した受け口を通って届くので、届いた時点で購読は済んでいる。5秒たっても届かなければ、つなぎ直す
- **投稿・編集・削除・リアクションは、すべて `post.changed` の1種類にまとめる**。変わったあとの投稿をそのまま送るので、画面は「`changeSeq` が大きければ置き換える」だけで済み、二重に届いても順番が入れ替わっても壊れない
- `workspace.channelsChanged` は、パブリックチャンネルが関わるときだけ送る（非公開への切替を含む）。プライベートの変化を、参加していない人に感づかせない
- 見られなくなった人には、`…removed` を送るのと同時に、サーバー側で配信先から外す
- `post.readCounts` は、会話ごとに1秒分をまとめ、新しい100件の投稿までを対象にする。それより古い投稿の数は、開き直したときに取る。2台から前後して届くことがあるので、画面は大きいほうを残す

### 4.4 切れたとき

| 届くもの | 場合 | 画面の動き |
|---|---|---|
| 終了コード `4401` | ログインが切れた・ログアウト・パスワードの変更・退会 | S-01 へ移る |
| 終了コード `1012` | サーバーの入れ替え | つなぎ直す |
| STOMP の `ERROR` | CSRF の値が違う、許していない購読先など | `GET /api/me` を呼び、401 なら S-01 へ移る。そうでなければ、記録を残してつなぎ直す。`GET /api/me` の応答で Cookie `XSRF-TOKEN` が新しくなるので、つなぎ直すときはその値を使う。3回続けて `ERROR` なら、つなぎ直しをやめ、再読み込みを促す案内を出す |
| そのほか | 心拍が届かない（サーバーが切ったときは `4408`）、通信の切断など | つなぎ直す |

つなぎ直すまでの時間は、1・2・4・8秒と延ばし（8秒で止める）、それぞれを、その時間の半分から全部までのあいだで乱数で決める（1秒なら0.5〜1秒）。全員が同時に戻って混み合うのを防ぎつつ、待ち時間がほぼ0秒になるのも避けるため。`@stomp/stompjs` の「倍々に延ばす」設定には乱数を掛ける機能がないので、つなぎ直しは画面のコード（`frontend/src/lib/realtime/connection.ts`）で行う。

- つなぎ始めて10秒で `CONNECTED` が来ないとき、購読して5秒で `ready` が来ないときも、つなぎ直す
- 自分でログアウト・退会をしている途中に `4401` が届いたら、「ログインが切れた」とは扱わない（操作の応答より先に閉じられることがあり、「もう一度ログインしてください」と出てしまうため）。操作が失敗したときに備えて、つなぎ直しは続ける
- `ERROR` の回数は、`ready` が届いたら数え直す

### 4.5 段階0 で確かめること

- Spring Boot 4.2 で、STOMP・Spring Security（`CONNECT` の CSRF の確かめ）・Spring Session の WebSocket の仕組みが一緒に動くこと。CSRF は、Cookie `XSRF-TOKEN` の値をそのままヘッダーに入れる形で通ること
- STOMP の心拍（改行だけのフレーム）が届いた時刻を、サーバーが接続ごとに取れること。取れなければ、画面から10秒ごとに `/app/heartbeat` へ送る形に変える
- 画面からの心拍が届かなくなってから、サーバーが25秒（確かめる間隔を含めて30秒以内）で切ること。画面が20秒で気づくこと
- 通信が突然切れたとき（画面を閉じずにネットワークを切る）、ほかの人の画面で60秒以内にオフラインになること
- `ready` が購読のあとに確実に届き、その接続だけに届くこと（同じ人のほかのタブに届かないこと）
- `ERROR` のあと、`GET /api/me` で新しくなった CSRF の値でつなぎ直せること
- 裏のタブで10分以上開いたままにしても、心拍が遅れて切られず、オンライン表示が切り替わり続けないこと
- 終わるときに、`1012` で閉じられること

**結果**（2026-12-19。Spring Boot 4.2・Spring Security 7.2・Spring Session 4.2。`backend/src/test/java/com/okimoto/chat/realtime/` の `StompEndpointTest`・`StompHeartbeatTest`・`StompShutdownTest`）

| 確かめたこと | 結果 |
|---|---|
| STOMP・Spring Security・Spring Session が一緒に動く | 動く。本人は、ログインの状態に入れた人の ID から決める（`SessionUserSecurityContextRepository`）。未ログインはつなぐ前に 401、接続元が違えば 403 |
| `CONNECT` の CSRF を、Cookie `XSRF-TOKEN` の値のまま入れる | 通る。既定の部品は値を毎回変える方式（XOR）で比べるので、`csrfChannelInterceptor` を値をそのまま比べる部品に置き換えた。違えば `ERROR` で切られる |
| 心拍が届いた時刻を、接続ごとに取れる | 取れる。STOMP の処理の手前（WebSocket の処理の部品を包んだところ）で、改行だけのフレームも数えられる。`/app/heartbeat` は要らない |
| 何も届かなくなったら切る | 切る。心拍だけを送り続けている接続は切られない（テストでは時間を縮めて確かめた） |
| `ready` が購読のあとに、その接続だけに届く | 届く。本人宛ての宛先を処理し終えたあとに送るので、購読の登録より先に届くことはない。同じ人のほかの接続には届かない |
| `ERROR` のあと、正しい CSRF の値でつなぎ直せる | つなぎ直せる（`GET /api/me` で新しい値を受け取る部分は段階1） |
| ログインの状態が消えたら `4401` | 消してから1秒以内に閉じる。期限切れでも閉じる。別のサーバーで消したときも、1秒以内に閉じる（`CrossServerDeliveryTest`） |
| 終わるときに `1012` | 閉じる。WebSocket の部品が止まる（1001）より前に届く、アプリが止まる知らせで閉じる。ただし Tomcat の WebSocket の部品（テストの STOMP の画面）は 1012 を誤りとして 1002 に置き換えるので、終了コードは JDK の WebSocket で確かめた。ブラウザは 1012 を受け付ける |

画面の側の項目は、画面の WebSocket の PR（[テスト計画 10.5](test-plan.md#105-段階2リアルタイム配信dm編集と削除f-30f-32f-39f-42) の3）で確かめる：画面が20秒で気づくこと、裏のタブで10分以上開いても心拍が遅れないこと。「60秒以内にオフライン」は、オンライン状態の PR（[10.7](test-plan.md#107-段階4通知既読オンライン状態入力中f-50f-62) の6）で確かめる。

## 5. 画面の側の手順

番号は2種類ある。取り違えないように使い分ける。

| 番号 | 意味 | 使い道 |
|---|---|---|
| 投稿の `seq` | 投稿が作られたときの番号。変わらない | 並び順、続きの取得（`before`・`after`・`around`）、既読の位置 |
| `changeSeq` | 最後に変わったときの番号 | 抜けの確認、新しいほうの見分け |

画面は、会話ごとに「ここまで反映した変更番号」（以下、**反映済みの番号**）を覚える。初めの値は、投稿の一覧と一緒に返る `lastSeq`。

### 5.1 届いた投稿の扱い

1. `post.changed` の `changeSeq` が、反映済みの番号の次なら、投稿を反映して番号を進める
2. 番号が飛んでいたら、届いたものを反映したうえで、`changes?since=<反映済みの番号>` を取る。番号は、取り終えてから、続いているところまで進める（取っている間に届いた変更も数える）。まだ飛んでいれば、進めたところからもう一度取る。途中で届いた変更は、差分のあとにもう一度重ねる（差分のほうが古いと、消えた投稿が戻るため）
3. 反映済みの番号以下なら、番号は変えず、投稿ごとの `changeSeq` を比べて新しいものだけを反映する。画面にない投稿は足さない（もう消えた投稿が戻らないように）

未読の表示は、ほかの人の新しい投稿なら画面で足す。編集・削除などで数が変わるときは、サイドバーを1秒に1回までで取り直す。メンションと返信の数は `activity.changed` の値を使う。

### 5.2 取りこぼしの確認

次のときに行う：`ready` か `resync` が届いた、60秒たった、タブが裏から表に戻った。

1. サイドバーを取る
2. 開いている会話の `lastSeq` が、反映済みの番号より大きければ `changes` を取る
3. 開いていない会話の投稿は、画面に残している分を捨て、次に開いたときに取り直す

**先につなぎ、`ready` のあとに取る**。順番が逆だと、取ってからつながるまでの変更が抜けるため。

200人が60秒ごとにサイドバーを取っても、1秒に約3回。1回の DB の時間は約2ms（[DB 設計 8章](database.md#8-試した結果)）なので、負荷は小さい。
