-- 検索（docs/database.md 7章）。2文字以上の語なら、語の途中でも索引で探せる
CREATE INDEX posts_search ON posts USING gin (lower(body) gin_bigm_ops) WHERE deleted_at IS NULL;
