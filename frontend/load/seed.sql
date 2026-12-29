-- 負荷テストのデータ（docs/non-functional.md 1章）：500人、投稿10万件（返信1万件）、チャンネル50、「メンションと返信」5万件。
-- ほかの人のデータがあっても、負荷テスト用の会話（rooms）だけを触る。
-- 先に load0001 を API で登録しておく。ほかの人も同じパスワードにする（ハッシュを写す）
BEGIN;

INSERT INTO users (username, password_hash, display_name, status_text)
SELECT 'load' || lpad(i::text, 4, '0'), first.password_hash, '社員' || i, '席にいます'
FROM generate_series(2, 500) i, (SELECT password_hash FROM users WHERE username = 'load0001') first;

CREATE TEMP TABLE people AS
SELECT id, row_number() OVER (ORDER BY username) AS n FROM users WHERE username LIKE 'load%';

CREATE TEMP TABLE ws AS
WITH created AS (
  INSERT INTO workspaces (name, owner_id) SELECT '負荷テスト', id FROM people WHERE n = 1 RETURNING id
)
SELECT id FROM created;
INSERT INTO workspace_members (workspace_id, user_id) SELECT ws.id, people.id FROM ws, people;

-- 1つ目が #general（全員）。ほかは20人に8人ほどが参加し、1人あたり約20会話になる
CREATE TEMP TABLE rooms AS
WITH created AS (
  INSERT INTO conversations (workspace_id, kind) SELECT ws.id, 'channel' FROM ws, generate_series(1, 50) RETURNING id
)
SELECT id, row_number() OVER (ORDER BY id) AS n FROM created;
INSERT INTO channels (conversation_id, workspace_id, name, is_general)
SELECT rooms.id, ws.id, CASE WHEN n = 1 THEN 'general' ELSE 'room' || n END, n = 1 FROM rooms, ws;
CREATE TEMP TABLE seats AS
SELECT rooms.id AS room, rooms.n AS room_n, people.id AS person,
       row_number() OVER (PARTITION BY rooms.id ORDER BY people.n) AS seat,
       count(*) OVER (PARTITION BY rooms.id) AS size
FROM rooms JOIN people ON rooms.n = 1 OR (people.n * 7 + rooms.n * 13) % 20 < 8;

-- 本体の投稿9万件（#general に5万件）と、返信1万件（#general の新しいほうの投稿へ）
CREATE TEMP TABLE drafts AS
SELECT rooms.id AS room, i,
       row_number() OVER (PARTITION BY rooms.id ORDER BY i) AS seq,
       (ARRAY['会議の資料を共有します', '明日の予定を確認してください', 'デザインの修正が終わりました', 'リリースの準備を進めています',
              'お疲れさまです。今日はここまでにします', '障害の原因を調べています', '見積もりを送りました', 'レビューをお願いします'])[1 + i % 8]
         || '（' || md5(i::text) || '）' AS body
FROM generate_series(1, 90000) i
JOIN rooms ON rooms.n = CASE WHEN i <= 50000 THEN 1 ELSE 2 + i % 49 END;
INSERT INTO posts (conversation_id, author_id, client_post_id, body, seq, change_seq, created_at)
SELECT d.room, s.person, gen_random_uuid(), d.body, d.seq, d.seq, now() - (90000 - d.i) * interval '80 seconds'
FROM drafts d JOIN seats s ON s.room = d.room AND s.seat = 1 + d.i % s.size;

CREATE TEMP TABLE roots AS
SELECT p.id, p.conversation_id, p.author_id, row_number() OVER (ORDER BY p.seq DESC) AS n
FROM posts p JOIN rooms ON rooms.id = p.conversation_id AND rooms.n = 1 ORDER BY p.seq DESC LIMIT 2000;
INSERT INTO posts (conversation_id, parent_id, author_id, client_post_id, body, seq, change_seq)
SELECT roots.conversation_id, roots.id, people.id, gen_random_uuid(), '確認しました（' || i || '）', 50000 + i, 50000 + i
FROM generate_series(1, 10000) i JOIN roots ON roots.n = 1 + i % 2000 JOIN people ON people.n = 1 + i % 500;
UPDATE posts SET reply_count = 5, last_reply_at = now(), change_seq = found.last
FROM (SELECT parent_id, max(seq) AS last FROM posts WHERE parent_id IS NOT NULL AND conversation_id IN (SELECT id FROM rooms) GROUP BY parent_id) found
WHERE posts.id = found.parent_id;

UPDATE conversations SET last_seq = found.last, last_post_at = now()
FROM (SELECT conversation_id, max(change_seq) AS last FROM posts WHERE conversation_id IN (SELECT id FROM rooms) GROUP BY conversation_id) found
WHERE conversations.id = found.conversation_id;
-- 参加者は、新しい50件を読んでいない
INSERT INTO conversation_members (conversation_id, user_id, joined_seq, read_seq, max_read_seq)
SELECT s.room, s.person, 0, c.last_seq - 50, c.last_seq - 50 FROM seats s JOIN conversations c ON c.id = s.room;

INSERT INTO thread_members (root_post_id, user_id, follow_from_seq, read_seq)
SELECT DISTINCT parent_id, author_id, 0, 0 FROM posts WHERE parent_id IS NOT NULL AND conversation_id IN (SELECT id FROM rooms);
-- 1人100件の「メンションと返信」。10件が未読
INSERT INTO activity_items (user_id, post_id, workspace_id, conversation_id, kind, read_at)
SELECT people.id, p.id, ws.id, p.conversation_id, 'reply', CASE WHEN k > 10 THEN now() END
FROM people, ws, generate_series(1, 100) k
JOIN LATERAL (SELECT id, conversation_id, row_number() OVER (ORDER BY id) AS n FROM posts
              WHERE parent_id IS NOT NULL AND conversation_id IN (SELECT id FROM rooms)) p ON true
WHERE p.n = 1 + (people.n * 97 + k * 31) % 10000
ON CONFLICT DO NOTHING;

COMMIT;
VACUUM ANALYZE;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
