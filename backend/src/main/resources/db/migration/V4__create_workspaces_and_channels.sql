-- ワークスペースとチャンネル（docs/database.md 3章）。招待リンクは段階1 の8本目、DM は段階2 で足す

CREATE TABLE workspaces (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name varchar(50) NOT NULL CHECK (char_length(name) >= 1),
    -- オーナーはこの列だけに持つ（2人にならない）。メンバーであることは、下の外部キーで確定のときに確かめる
    owner_id bigint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspace_members (
    workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user_id ON workspace_members (user_id);

-- オーナーは、そのワークスペースのメンバー。作るときはワークスペースを先に足すので、確かめるのは確定のとき。
-- オーナーのまま退会・退出しようとしても、ここで止まる（AC-F04-4・AC-F16-5）
ALTER TABLE workspaces ADD CONSTRAINT workspaces_owner_is_member
    FOREIGN KEY (id, owner_id) REFERENCES workspace_members (workspace_id, user_id)
    DEFERRABLE INITIALLY DEFERRED;

-- 会話（チャンネルと DM）。投稿・既読・権限の確認を、1つの形で済ませる（docs/database.md 1章）
CREATE TABLE conversations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    kind varchar(10) NOT NULL CHECK (kind IN ('channel', 'dm')),
    last_seq bigint NOT NULL DEFAULT 0,
    last_post_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- チャンネル・DM から、種類とワークスペースも含めてつなぐため
    UNIQUE (id, workspace_id, kind)
);
CREATE INDEX conversations_workspace_id ON conversations (workspace_id);

CREATE TABLE channels (
    conversation_id bigint PRIMARY KEY,
    workspace_id bigint NOT NULL,
    -- DM をチャンネルとして登録したり、別のワークスペースに付けたりできないように、種類もつなぐ
    kind varchar(10) NOT NULL DEFAULT 'channel' CHECK (kind = 'channel'),
    -- 空白・#・@・英大文字を含まない（docs/features.md F-20）
    name varchar(50) NOT NULL CHECK (char_length(name) >= 1 AND name !~ '[[:space:]#@A-Z]'),
    description varchar(250) NOT NULL DEFAULT '',
    is_private boolean NOT NULL DEFAULT false,
    is_general boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (conversation_id, workspace_id, kind)
        REFERENCES conversations (id, workspace_id, kind) ON DELETE CASCADE,
    UNIQUE (workspace_id, name),
    -- #general は、名前が general の公開のチャンネル（docs/features.md F-26）
    CHECK (NOT is_general OR (name = 'general' AND NOT is_private))
);
-- #general は、ワークスペースに1つだけ
CREATE UNIQUE INDEX channels_one_general ON channels (workspace_id) WHERE is_general;

-- 参加と既読（docs/database.md 3章）
CREATE TABLE conversation_members (
    conversation_id bigint NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users (id),
    joined_seq bigint NOT NULL,
    read_seq bigint NOT NULL,
    max_read_seq bigint NOT NULL,
    is_muted boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX conversation_members_user_id ON conversation_members (user_id);
