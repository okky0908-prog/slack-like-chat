-- メンションと返信の通知（docs/database.md 3章 thread_members・activity_items）
--
-- 人の表へは外部キーを付けない。返信は、会話の行をロックしたあとで、ほかの人（スレッドを始めた人・返信した人）の行を足す。
-- 外部キーがあると、そこで人の行を待ち、その人の同時の退会（人 → 会話の順にロックする）と互いに待ち合うため。退会しても人の行は残る

CREATE TABLE thread_members (
    root_post_id bigint NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    user_id bigint NOT NULL,
    -- これより後の返信を知らせる。読んだだけの人は NULL
    follow_from_seq bigint,
    read_seq bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (root_post_id, user_id)
);

CREATE TABLE activity_items (
    user_id bigint NOT NULL,
    post_id bigint NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    workspace_id bigint NOT NULL,
    conversation_id bigint NOT NULL,
    kind varchar(10) NOT NULL CHECK (kind IN ('mention', 'reply')),
    -- NULL なら未読
    read_at timestamptz,
    PRIMARY KEY (user_id, post_id),
    -- 会話から抜けたら、一緒に消える
    FOREIGN KEY (conversation_id, user_id)
        REFERENCES conversation_members (conversation_id, user_id) ON DELETE CASCADE
);
-- 一覧
CREATE INDEX activity_items_listed ON activity_items (user_id, workspace_id, post_id DESC);
-- 数
CREATE INDEX activity_items_unread ON activity_items (user_id, workspace_id, conversation_id)
    WHERE read_at IS NULL;
-- 投稿・参加の行と一緒に消すとき
CREATE INDEX activity_items_post ON activity_items (post_id);
CREATE INDEX activity_items_member ON activity_items (conversation_id, user_id);
