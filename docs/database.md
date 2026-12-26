# DB 設計

PostgreSQL 17。満たす決まりは[機能の決まりごと](features.md)（F-xx）、基準は[非機能要件](non-functional.md)を参照。ログインの状態・オンライン状態・入力中・ログインの失敗回数は DB に置かず、Redis に置く（[Redis の設計](redis.md)）。

## 1. 方針

| # | 決めたこと | 理由 |
|---|---|---|
| 1 | チャンネルと DM を、**会話**（`conversations`）という1つの形にまとめる | 投稿・既読・添付・検索・権限の確認を、1つの作りで済ませる |
| 2 | 投稿を見られるかは、**見られる会話**（4章）の条件だけで決める | 一覧・検索・通知・添付で、確認の漏れや食い違いを防ぐ |
| 3 | 会話ごとに**変更番号**を持ち、並び順・既読の位置・取りこぼしの確認のすべてに使う | サーバーが2台あると時計がずれるので、時刻では順番を決められない |
| 4 | 守れる決まりは、制約で DB に守らせる | 同時に操作されても壊れない |
| 5 | 投稿は、消しても行を残し、中身だけを消す | 切断中だった人に、消えたことを差分で伝える（F-40） |

## 2. ER 図

主な項目だけを示す。

```mermaid
erDiagram
  users ||--o{ workspace_members : "参加する"
  workspaces ||--|{ workspace_members : ""
  workspaces ||--o| workspace_invites : "招待リンク"
  workspaces ||--|{ conversations : ""
  conversations ||--o| channels : "チャンネルなら"
  conversations ||--o| dms : "DM なら"
  conversations ||--o{ conversation_members : ""
  users ||--o{ conversation_members : "参加・既読"
  conversations ||--o{ posts : ""
  users ||--o{ posts : "書く"
  posts ||--o{ posts : "返信"
  posts ||--o{ thread_members : "スレッドの既読"
  posts ||--o{ post_mentions : ""
  posts ||--o{ activity_items : "メンションと返信"
  posts ||--o{ reactions : ""
  posts |o--o{ attachments : ""

  workspaces { bigint id PK
    bigint owner_id FK }
  conversations { bigint id PK
    varchar kind "channel か dm"
    bigint last_seq "変更番号" }
  conversation_members { bigint conversation_id PK
    bigint user_id PK
    bigint joined_seq
    bigint read_seq
    bigint max_read_seq }
  posts { bigint id PK
    bigint conversation_id FK
    bigint parent_id FK
    bigint seq "並び順"
    bigint change_seq "最後に変わった番号" }
```

## 3. 表の定義

- 日時は `timestamptz`。特に書かないかぎり NULL は認めない
- `id` は自動で振る `bigint`。`created_at` はすべての主な表に持つ（表では省く）
- 文字数は `char_length`（コードポイントの数）で確かめる
- 親を消すと、子も一緒に消す（`ON DELETE CASCADE`）。ただし `users` は消さない

### users

| 列 | 型 | 決まり |
|---|---|---|
| username | varchar(20) | 一意。半角英小文字・数字・`_` で4〜20文字 |
| password_hash | varchar(100) | 退会すると NULL |
| display_name | varchar(30) | 1文字以上 |
| status_text | varchar(100) | 初めは空文字 |
| avatar_key | varchar(200) | NULL 可、一意。S3 の置き場所 |
| deleted_at | timestamptz | NULL 可。退会した日時 |

退会しても行を残し、パスワード・プロフィールを消す。行が残るので、同じユーザーID は使えない。「退会したユーザー」の文字は、保存せずに画面へ返すときに付ける。

### workspaces・workspace_members・workspace_invites

| 表 | 列 | 決まり |
|---|---|---|
| workspaces | name varchar(50) | 1文字以上 |
| | owner_id | （id, owner_id）→ `workspace_members`。確かめるのは確定のとき |
| workspace_members | workspace_id, user_id | 主キー |
| workspace_invites | workspace_id | 主キー（有効なリンクは1つだけ） |
| | token varchar(64) | 一意。256ビットの乱数 |
| | expires_at | 発行から7日 |

- **オーナーは `workspaces.owner_id` だけに持つ**。列が1つなので2人にならず、外部キーがあるので、メンバーでない人や0人にもならない（AC-F16-5）
- 招待のトークンは、オーナーがあとから見てコピーできるように、そのまま保存する。ハッシュにすると、見直すたびに発行し直すことになる。DB の中身が漏れると有効なリンクを使われるが、7日で切れ、無効にもでき、参加できるのは `#general` だけなので受け入れる

### conversations・channels・dms

| 表 | 列 | 決まり |
|---|---|---|
| conversations | workspace_id, kind | kind は `channel` か `dm` |
| | last_seq bigint | 今の変更番号。0 から始まる |
| | last_post_at | NULL 可。本体の最後の投稿の日時。DM の並べ替えに使い、NULL なら DM の一覧に出さない |
| channels | conversation_id | 主キー |
| | workspace_id, name varchar(50) | 2つの組で一意。空白・`#`・`@`・英大文字を含まない |
| | description varchar(250) | 初めは空文字 |
| | is_private, is_general | `is_general` なら、名前は `general`、公開。ワークスペースに1つだけ |
| dms | conversation_id | 主キー |
| | workspace_id, user_low_id, user_high_id | 3つの組で一意。`user_low_id < user_high_id` |

`channels` と `dms` は、ワークスペースと種類も含めた外部キーで `conversations` につなぐ。DM をチャンネルとして登録したり、別のワークスペースに付けたりできない。

### conversation_members（参加と既読）

| 列 | 意味 |
|---|---|
| conversation_id, user_id | 主キー |
| joined_seq | 参加したときの変更番号。これより後の投稿だけを「既読 N」の対象にする |
| read_seq | ここまで読んだ。未読の数に使う。「ここから未読にする」で戻る |
| max_read_seq | 一番進んだ既読の位置。「既読 N」に使い、戻らない |
| is_muted | ミュート |

- 参加したときは、3つの位置をすべて `last_seq` にする（過去の投稿は既読になり、「既読 N」にも数えない）
- 退出・キックなどでチャンネルの行を消す。DM の行は、相手や自分がワークスペースから抜けても残す（戻ったときに、また見られるようにするため）

### posts

| 列 | 型 | 決まり |
|---|---|---|
| conversation_id | bigint | |
| parent_id | bigint | NULL 可。返信なら元の投稿。同じ会話の投稿だけ |
| author_id | bigint | |
| client_post_id | uuid | （author_id, client_post_id）で一意。送り直しても1件になる。別の会話で使っていれば 409 `CONFLICT` |
| body | text | 4,000文字まで。消えた投稿だけ NULL |
| seq | bigint | （conversation_id, seq）で一意。並び順。変わらない |
| change_seq | bigint | 最後に変わったときの変更番号 |
| reply_count, last_reply_at | int, timestamptz | 消えていない返信の数と、最後の日時（NULL 可） |
| edited_at, deleted_at | timestamptz | NULL 可 |

- 返信への返信、元の投稿が消えたスレッドへの返信は、元の投稿の行をロックしてアプリで断る
- 消すときは、本文を NULL にし、メンション・リアクション・添付・通知の行を消す
- 本体に出すのは「消えていない」か「消えたが返信がある」もの

### thread_members（スレッドの既読と通知の対象）

| 列 | 意味 |
|---|---|
| root_post_id, user_id | 主キー |
| follow_from_seq | NULL 可。始めた人は元の投稿の番号、返信した人は初めての返信の番号。これより後の返信を知らせる |
| read_seq | スレッドをここまで読んだ。戻らない |

読んだだけの人にも行を作る（`follow_from_seq` は NULL）。返信の「既読 N」に使うため。

### post_mentions・activity_items

| 表 | 列 | 決まり |
|---|---|---|
| post_mentions | post_id, user_id | 主キー。投稿の中で、メンションとして出す相手 |
| activity_items | user_id, post_id | 主キー。「メンションと返信」の1件 |
| | workspace_id, conversation_id | 数と一覧を速く出すために持つ |
| | kind | `mention` か `reply`。両方に当たるなら `mention` |
| | read_at | NULL 可。NULL なら未読 |

- 2つに分けるのは、**表示するメンション**（自分へのもの・DM の本体を含む）と、**知らせるもの**が違うため
- 未読を位置ではなく `read_at` で持つのは、**すでに読んだ投稿に、編集でメンションが足されたとき**も知らせるため（AC-F37-4）
- チャンネルから抜けたら、その会話の `activity_items` を消す

### reactions

`post_id, emoji, user_id` が主キー。`emoji` は6個の決まった名前だけ。

### attachments・file_deletions

| 列 | 決まり |
|---|---|
| uploader_id, conversation_id | 送った人と、付ける先の会話 |
| post_id, position | NULL 可（投稿に付くまで）。position は1〜4で、投稿の中で一意（4件まで） |
| kind, byte_size | 画像は10MB、動画は100MB まで |
| content_type, file_name | |
| width, height | NULL 可。読み込む前に場所を取り、表示のずれを防ぐ |
| storage_key | 一意。S3 の置き場所 |
| verified_at | NULL 可。サーバーが中身を確かめた日時。NULL のものは投稿に付けられない |

`file_deletions`（storage_key, created_at）は、**S3 から消すファイルの予定表**。DB の行を消すのと同じトランザクションで書き、別の処理が S3 から消して行を外す。S3 の削除に失敗しても、やり直せる。ワークスペース・チャンネルを消すときは、先に添付の置き場所をここへ写す。アバターの差し替えにも使う。

## 4. 見られる会話

ある人が見られる会話は、次の両方を満たすもの。投稿・添付・検索・通知・既読は、必ずこの条件を通す。

1. `conversation_members` に、その人の行がある
2. その会話のワークスペースの `workspace_members` に、その人の行がある

2 があるので、DM の行を残していても、キックされた人は見られない。jOOQ の1つの部品（`common.repository.VisibleConversations`）にして使い回す。

## 5. 変更番号の進め方

投稿・編集・削除・リアクションのたびに、次の順で行う。

1. 会話の行の `last_seq` を1つ増やす（この行がロックされ、同じ会話の変更は1つずつ進む）
2. 変わった投稿の `change_seq` を、その番号にする。新しい投稿なら `seq` も同じ番号にする
3. 返信の投稿・削除では、元の投稿の `reply_count` と `change_seq` も、同じ番号で変える
4. 本体への新しい投稿なら、`last_post_at` も変える。`now()` はトランザクションの始まりの時刻で、ロックを待つと古くなるので、`GREATEST(last_post_at, clock_timestamp())` を使い、前に戻らないようにする。返信・編集・削除では変えない
5. 確定したあとに、Redis で知らせる

- 会話の行をロックした**あとの別の文で**、見られる会話かをもう一度確かめる。ロックを待つ間に外された人の投稿を断るため（6章）
- 投稿できなかったとき（送り直し、外された）は、進めた番号ごと取り消す。番号が飛ぶと、画面が抜けと見て差分を取りに来るため
- `posts.created_at` も、同じ理由で `now()` でなく `clock_timestamp()` にする（番号の順と日時の順をそろえる）

| 使い道 | 条件 |
|---|---|
| 取りこぼしの取得（F-40） | `change_seq` が、画面の持つ番号より大きい投稿（消えたものを含む） |
| 本体の未読（F-50） | `seq > read_seq`、返信でない、消えていない、自分の投稿でない |
| 「既読 N」本体（F-62） | 見られる人のうち、`joined_seq < seq` かつ `max_read_seq >= seq`、投稿した人でない |
| 「既読 N」返信 | 同じく `joined_seq < seq`、`thread_members.read_seq >= seq` |

### 既読の進め方

- 画面は「この番号まで表示した」を送る。サーバーは、今の値より大きいときだけ `read_seq`・`max_read_seq` を進める（`last_seq` は超えない）
- 進めた範囲の `activity_items`（チャンネルの本体の分）も既読にする。スレッドの分は、スレッドの既読で行う
- 編集で足されたメンションのように、進めた範囲の外にあるものは、その投稿を表示したときに1件ずつ既読にする
- 「ここから未読にする」は、`read_seq` をその投稿の1つ前に戻し、以降の `activity_items`（本体の分）を未読に戻す。`max_read_seq` は変えない

## 6. 同時に操作されたとき

行をロックする順番を、**人 → ワークスペース → そのメンバー → 会話（id の小さい順）→ 投稿** にそろえる。人の行を押さえるのは、退会（`FOR UPDATE`）と、退会と同時に起きると困る操作（ワークスペースの作成・招待の承諾は `FOR SHARE`、投稿は `FOR KEY SHARE`）だけ。

| 起きること | 守り方 |
|---|---|
| 同じ名前・DM・投稿・リアクションの二重の作成 | 一意制約。投稿は、先にできた1件を返す |
| 同じ会話への同時の投稿 | 会話の行のロックで、番号を1つずつ振る |
| 譲渡と、相手の退出・退会・キック | 譲渡は、ワークスペースの行を `FOR NO KEY UPDATE` でロックしてオーナーかを確かめ、相手のメンバーの行を `FOR SHARE` でロックしてから `owner_id` を変える。退出・退会・キックは、ワークスペースの行を `FOR SHARE` でロックしてからオーナーかを確かめる（退会は、メンバーのワークスペースをすべて）。後から確定したほうが失敗する（譲渡が先なら、退出・退会は 409 `OWNER_MUST_TRANSFER`、キックは 403。退出・退会・キックが先なら、譲渡は 404）。`owner_id` の外部キーは、最後の守り |
| ワークスペースの作成と、作る人の退会 | 人の行のロック。退会が先なら作らない。作成が先なら、退会はオーナーのワークスペースを見つけて断る |
| 招待の承諾と、参加する人の退会 | 人の行のロック（承諾は `FOR SHARE`）。退会が先なら参加しない。承諾が先なら、退会が参加の行を消す |
| 招待の承諾と、リンクの発行し直し・無効 | 承諾は、リンクの行を `FOR SHARE` でロックしてから参加する。発行し直し・無効が先に確定すれば、承諾は使えないリンクとして断る |
| ワークスペースの削除と、招待の承諾 | 承諾は、リンクの行より**先に**ワークスペースの行を `FOR KEY SHARE` でロックする（削除・キック・発行し直しと同じく、ワークスペースの行 → リンクの行の順にそろえる）。削除が先なら、承諾は使えないリンクとして断る。承諾が先なら、削除はその確定を待ってから、参加した人ごと消す |
| ワークスペースの削除と、退出・キック・譲渡・名前の変更 | どれもワークスペースの行をロックしてから立場を確かめるので、削除が先なら、後から来た側はワークスペースがないとして 404 になる |
| 同じ人の同時の承諾 | メンバーの主キー。後の承諾は、先の確定を待って何もしない |
| 招待リンクの発行し直し・無効と、譲渡 | ワークスペースの行を `FOR SHARE` でロックしてから、オーナーかを確かめる |
| キックと、チャンネルへの参加・招待 | 参加させる側は、メンバーの行を `FOR KEY SHARE` でロックする。キックする側は、**先に**メンバーの行を消し、そのあと参加の行を消す |
| キックと、キックされる人の招待の承諾 | キックする側は、ワークスペースの行を `FOR SHARE` でロックしてオーナーかを確かめ、**先に**招待リンクの行を消してから、メンバーと参加の行を消す。承諾が先にリンクの行をロックしていれば、キックはその確定を待ってから参加の行も消す。キックが先なら、承諾は使えないリンクとして断る |
| 最後の1人の退出と、新しい人の招待 | 参加者を変えるときは、会話の行を `FOR UPDATE` でロックしてから変える・数える。招待は、招待される人のメンバーの行を `FOR KEY SHARE` でロックしたあとに会話の行をロックし、招待する人がまだ参加者かを確かめる。退出が先にチャンネルを消していれば、招待は 404 で、だれも入れない |
| チャンネルの削除・編集と、招待・参加 | 削除と編集は、会話の行を `FOR UPDATE` でロックしてから行う。削除が先なら、後から来た側（同時の削除・編集・招待・参加）は、チャンネルがないとして 404 になる |
| 公開・非公開の切替と、参加・退出・キック・退会 | 切替は、会話の行を `FOR UPDATE` でロックしてから変える。参加・退出などは、会話の行をロックした**あとの別の文で**公開かを読む（同じ文で結合して読むと、ロックを待ったあとに読み直されるのはロックした行だけで、チャンネルの行は待つ前の値のままになるため）。非公開への切替が先なら、参加は 404 になり、最後の1人の退出は0人のプライベートとして消す。公開への切替が先なら、招待は 403 になる |
| プライベートのほかの参加者の退出と、キック・ワークスペースからの退出・退会 | どれも、参加者を外す前に、その人が参加しているチャンネル（パブリックを含む。プライベートかは、ロックしたあとに読むため）の会話の行を id の小さい順に `FOR UPDATE` でロックし、外したあとで数える。後から来た側が先の確定を待つので、0人のチャンネルが残らない（AC-F22-4）。キック・退出・退会は、メンバーの行を消してから会話の行をロックする（人 → ワークスペース → メンバー → 会話の順） |
| チャンネルへの参加と投稿 | 参加は、会話の行を `FOR SHARE` でロックしてから今の変更番号を読む。投稿（行を変える）とは順番が決まり、参加の位置がずれない |
| 投稿と、本人の退会 | 投稿は、人の行を `FOR KEY SHARE` でロックしてから会話の行をロックする。先に会話をロックすると、投稿の行を足すときの外部キーの確かめが人の行を待ち、退会（人 → 会話の順）と互いに待ち合う。退会が先なら、投稿は 404 |
| 投稿と、参加者から外す・キック・チャンネルの削除 | どれも会話の行をロックする。外すほうが先なら、投稿はロックのあとの確かめ直しで 404 になり、番号も進まない |
| 元の投稿の削除と返信 | 会話の行のロックで順番が決まる。削除が先なら、返信を断る |

キック・ワークスペースからの退出・退会は、参加しているチャンネルの会話の行（`#general` を含む）を、確定まで `FOR UPDATE` でロックする。その間、同じ会話への投稿（会話の行を変える）は待たされる。トランザクションは短いので許すが、段階2 で投稿を作ったら、負荷を確かめる段階5 でこの待ちも測る。

## 7. 索引

主キーと一意制約の索引のほかに、次を作る。

| 表 | 索引 | 使う場所 |
|---|---|---|
| posts | （conversation_id, seq 降順）本体に出すものだけ | 一覧、未読の数 |
| posts | （conversation_id, change_seq） | 取りこぼしの取得 |
| posts | （parent_id, seq）返信だけ | スレッド |
| posts | `lower(body)` の GIN（pg_bigm）消えていないものだけ | 検索 |
| activity_items | （user_id, workspace_id, post_id 降順） | メンションと返信の一覧 |
| activity_items | （user_id, workspace_id, conversation_id）未読だけ | 数 |
| attachments | （created_at）投稿に付いていないものだけ | 24時間たったものの削除 |
| 各表 | 親や人を指す列（`workspace_members.user_id`、`conversation_members.user_id`、`conversations.workspace_id`、`activity_items` の post_id・conversation_id、`attachments.conversation_id`） | 人ごとの一覧、親と一緒に消すとき |

検索の語の `%`・`_`・`\` は、文字として扱うように置き換える。空白で区切った語は、それぞれの `LIKE` を AND でつなぐ。

## 8. 試した結果

2026-12-18 に、手元の Docker（PostgreSQL 17 + pg_bigm）に仮の表を作って確かめた。500人、投稿10万件（返信1万件）、「メンションと返信」20万件。時間は DB の中だけのもので、AWS の合否は段階5 で決める。

| 確かめたこと | 結果 |
|---|---|
| 制約 | オーナーの退出、ほかの会話への返信、5件目の添付など、15通りの破りをすべて断った |
| 1つの会話へ、20の接続から同時に1,000件投稿 | 番号の抜け・重複なし。1秒に約1,900件（想定は5件） |
| キックとチャンネルへの招待を同時に行う | キックされた人の参加の行が残らない |
| 一覧50件 ／ 取りこぼし ／ スレッド | 約1ms ／ 1ms未満 ／ 1ms未満 |
| サイドバーの未読（50会話、99件を超えたら数えない） | 約2ms |
| 投稿50件分の「既読 N」（参加者200人） | 約1ms |
| 検索（件数と20件） | 2文字以上：1〜30ms。1文字：約60ms（索引が使われず、全件を見る） |
| 10万件のワークスペースの削除 | 約1.6秒 |

**1文字の検索は、投稿の数に比例して遅くなる**。想定の10万件では基準（1秒）に収まるので、このままにする。
