# --- ElastiCache for Valkey（docs/redis.md 8章）---
# 主系と待機系を別の AZ に置き、主系が止まると自動で切り替わる

resource "aws_elasticache_subnet_group" "this" {
  name       = var.project_name
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_elasticache_parameter_group" "this" {
  name   = "${var.project_name}-valkey9"
  family = "valkey9"

  # メモリが一杯でも、ログインの状態を勝手に消さない（N-36。既定は、期限のあるものから消す）
  parameter {
    name  = "maxmemory-policy"
    value = "noeviction"
  }

  # Spring Session が、期限切れの知らせを使う
  parameter {
    name  = "notify-keyspace-events"
    value = "Egx"
  }
}

resource "aws_elasticache_replication_group" "this" {
  replication_group_id = var.project_name
  description          = "Slack-like chat: sessions, pub/sub, presence, profile cache"
  engine               = "valkey"
  engine_version       = "9.1"
  node_type            = "cache.t4g.micro"
  parameter_group_name = aws_elasticache_parameter_group.this.name

  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true

  subnet_group_name          = aws_elasticache_subnet_group.this.name
  security_group_ids         = [aws_security_group.redis.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = var.redis_password

  # 中身は消えても、ログインし直せば戻る（docs/infrastructure.md 7.1）
  snapshot_retention_limit = 0
  apply_immediately        = true
}
