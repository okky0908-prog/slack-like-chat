-- 絵文字リアクション（docs/database.md 3章）
CREATE TABLE reactions (
    post_id bigint NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    emoji varchar(20) NOT NULL
        CHECK (emoji IN ('thumbs_up', 'heart', 'joy', 'tada', 'open_mouth', 'pray')),
    user_id bigint NOT NULL REFERENCES users (id),
    PRIMARY KEY (post_id, emoji, user_id)
);
