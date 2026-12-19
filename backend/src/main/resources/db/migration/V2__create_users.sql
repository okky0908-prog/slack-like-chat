-- 人（docs/database.md 3章）。退会しても行を残し、同じユーザーID をほかの人に使わせない
CREATE TABLE users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- 小文字で保存する（大文字と小文字は区別しない。docs/features.md F-01）
    username varchar(20) NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_]{4,20}$'),
    -- 退会すると NULL にする
    password_hash varchar(100),
    display_name varchar(30) NOT NULL CHECK (char_length(display_name) >= 1),
    status_text varchar(100) NOT NULL DEFAULT '',
    avatar_key varchar(200) UNIQUE,
    deleted_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- パスワードがないのは、退会した人だけ
    CHECK ((password_hash IS NULL) = (deleted_at IS NOT NULL))
);
