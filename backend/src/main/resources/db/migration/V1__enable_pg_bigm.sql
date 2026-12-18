-- 日本語の部分一致検索の索引（pg_bigm）を使えるようにする（docs/tech-stack.md 5章、docs/database.md）。
-- RDS の PostgreSQL 17 でも、この拡張は CREATE EXTENSION で入れられる
CREATE EXTENSION IF NOT EXISTS pg_bigm;
