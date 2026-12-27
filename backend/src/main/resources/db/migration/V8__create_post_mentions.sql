-- 投稿の中で、メンションとして出す相手（docs/database.md 3章）。知らせるもの（activity_items）は段階4 で足す

CREATE TABLE post_mentions (
    post_id bigint NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
    user_id bigint NOT NULL REFERENCES users (id),
    PRIMARY KEY (post_id, user_id)
);
