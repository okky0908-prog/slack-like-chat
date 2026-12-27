-- 添付（docs/database.md 3章）
CREATE TABLE attachments (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    uploader_id bigint NOT NULL REFERENCES users (id),
    -- 付ける先の会話
    conversation_id bigint NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    -- 投稿に付くまで NULL
    post_id bigint,
    position smallint CHECK (position BETWEEN 1 AND 4),
    kind varchar(10) NOT NULL CHECK (kind IN ('image', 'video')),
    content_type varchar(50) NOT NULL,
    file_name varchar(255) NOT NULL,
    byte_size bigint NOT NULL CHECK (byte_size >= 1),
    width int CHECK (width >= 1),
    height int CHECK (height >= 1),
    -- S3 の置き場所（files/…）。確かめる前のファイルは、先頭を uploads/ に替えた場所に置く
    storage_key varchar(200) NOT NULL UNIQUE CHECK (storage_key LIKE 'files/%'),
    -- 中身を確かめた日時
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- 同じ会話の投稿にだけ付けられる
    FOREIGN KEY (post_id, conversation_id) REFERENCES posts (id, conversation_id) ON DELETE CASCADE,
    -- 1つの投稿に4件まで（position は1〜4）
    UNIQUE (post_id, position),
    CHECK ((post_id IS NULL) = (position IS NULL)),
    -- 確かめていないものは、投稿に付けられない
    CHECK (post_id IS NULL OR verified_at IS NOT NULL),
    CHECK ((width IS NULL) = (height IS NULL)),
    CHECK (byte_size <= CASE kind WHEN 'image' THEN 10485760 ELSE 104857600 END)
);

-- 投稿に使われなかったものを、24時間で消す（AC-F35-7）
CREATE INDEX attachments_unused ON attachments (created_at) WHERE post_id IS NULL;
-- 会話と一緒に消すとき
CREATE INDEX attachments_conversation ON attachments (conversation_id);

-- 行が消えたら、ファイルを S3 から消す予定表に入れる。投稿・チャンネル・ワークスペースの削除、最後の1人の退出など、
-- 消える道が多く、外部キーで一緒に消えることもあるので、アプリではなく DB で漏れなく行う
CREATE FUNCTION schedule_attachment_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO file_deletions (storage_key)
    SELECT OLD.storage_key
    UNION ALL
    SELECT replace(OLD.storage_key, 'files/', 'uploads/') WHERE OLD.verified_at IS NULL
    ON CONFLICT DO NOTHING;
    RETURN NULL;
END
$$;

CREATE TRIGGER attachments_deleted AFTER DELETE ON attachments
    FOR EACH ROW EXECUTE FUNCTION schedule_attachment_deletion();
