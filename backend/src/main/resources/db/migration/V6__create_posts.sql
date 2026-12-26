-- 投稿（docs/database.md 3章・5章・7章）。検索の索引（pg_bigm）は、検索を作る段階3 で足す

CREATE TABLE posts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id bigint NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    -- 返信なら、元の投稿
    parent_id bigint,
    -- 退会しても人の行は残るので、投稿も残る（docs/features.md F-04）
    author_id bigint NOT NULL REFERENCES users (id),
    -- 画面が投稿ごとに付ける番号。送り直しても1件にする（AC-F30-4）
    client_post_id uuid NOT NULL,
    body text CHECK (char_length(body) <= 4000),
    -- 並び順。作られたときの変更番号で、変わらない
    seq bigint NOT NULL,
    -- 最後に変わったときの変更番号
    change_seq bigint NOT NULL,
    reply_count int NOT NULL DEFAULT 0 CHECK (reply_count >= 0),
    last_reply_at timestamptz,
    edited_at timestamptz,
    deleted_at timestamptz,
    -- now() はトランザクションの始まりの時刻で、会話のロックを待つと番号の順と合わなくなる
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (author_id, client_post_id),
    UNIQUE (conversation_id, seq),
    -- 返信から、会話も含めてつなぐため
    UNIQUE (id, conversation_id),
    -- 返信は、同じ会話の投稿にだけ付けられる
    FOREIGN KEY (parent_id, conversation_id) REFERENCES posts (id, conversation_id) ON DELETE CASCADE,
    CHECK (change_seq >= seq),
    -- 本文がないのは、消えた投稿だけ
    CHECK ((body IS NULL) = (deleted_at IS NOT NULL))
);

-- 本体の一覧に出すもの：返信でなく、消えていないか、消えたが返信がある
CREATE INDEX posts_listed ON posts (conversation_id, seq DESC)
    WHERE parent_id IS NULL AND (deleted_at IS NULL OR reply_count > 0);
-- 取りこぼしの取得（F-40）
CREATE INDEX posts_changes ON posts (conversation_id, change_seq);
-- スレッドの返信
CREATE INDEX posts_replies ON posts (parent_id, seq) WHERE parent_id IS NOT NULL;
