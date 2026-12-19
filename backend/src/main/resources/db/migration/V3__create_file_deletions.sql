-- S3 から消すファイルの予定表（docs/database.md 3章）。DB の行を変えるのと同じトランザクションで書き、
-- 別の処理（common.service.FileDeletions）が S3 から消して行を外す。S3 の削除に失敗しても、やり直せる
CREATE TABLE file_deletions (
    storage_key varchar(200) PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);
