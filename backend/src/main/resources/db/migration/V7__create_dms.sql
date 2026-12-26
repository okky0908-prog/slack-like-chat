-- DM（docs/database.md 3章）。同じワークスペースの2人で1つ
CREATE TABLE dms (
    conversation_id bigint PRIMARY KEY,
    workspace_id bigint NOT NULL,
    -- チャンネルを DM として登録したり、別のワークスペースに付けたりできないように、種類もつなぐ
    kind varchar(10) NOT NULL DEFAULT 'dm' CHECK (kind = 'dm'),
    -- 2人の順をそろえて、どちらから始めても同じ組にする（AC-F31-2）。自分自身とは作れない
    user_low_id bigint NOT NULL REFERENCES users (id),
    user_high_id bigint NOT NULL REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (user_low_id < user_high_id),
    UNIQUE (workspace_id, user_low_id, user_high_id),
    FOREIGN KEY (conversation_id, workspace_id, kind)
        REFERENCES conversations (id, workspace_id, kind) ON DELETE CASCADE
);
