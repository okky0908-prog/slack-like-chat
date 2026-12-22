-- 招待リンク（docs/database.md 3章 workspace_invites）。有効なリンクは、ワークスペースごとに1つだけ
CREATE TABLE workspace_invites (
    workspace_id bigint PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
    -- 256ビットの乱数を、URL に使える Base64 で書いたもの（43文字）。オーナーがあとから見てコピーできるように、そのまま保存する
    token varchar(64) NOT NULL UNIQUE,
    -- 発行から7日。この時刻になったら使えない
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
