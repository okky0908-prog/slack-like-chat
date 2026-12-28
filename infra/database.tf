# --- RDS for PostgreSQL 17（docs/infrastructure.md 1章）---
# 待機系を別の AZ に置き、主系が止まると自動で切り替わる。テーブルと pg_bigm は、API の起動のときに Flyway が作る

resource "aws_db_subnet_group" "this" {
  name       = var.project_name
  subnet_ids = aws_subnet.private[*].id
}

locals {
  # 接続の数の上限。API の貸し出しは1台10本で、入れ替え中の6台でも60本
  db_max_connections = 100
}

resource "aws_db_parameter_group" "this" {
  name   = "${var.project_name}-postgres17"
  family = "postgres17"

  parameter {
    name         = "max_connections"
    value        = local.db_max_connections
    apply_method = "pending-reboot"
  }

  # 負荷テストで、問い合わせごとの回数と時間を見る（docs/test-plan.md 9章）
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements"
    apply_method = "pending-reboot"
  }
}

resource "aws_cloudwatch_log_group" "db" {
  name              = "/aws/rds/instance/${var.project_name}/postgresql"
  retention_in_days = 14
}

resource "aws_db_instance" "this" {
  identifier     = var.project_name
  engine         = "postgres"
  engine_version = "17"
  instance_class = "db.t4g.micro"
  multi_az       = true

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  db_name  = "chat"
  username = "chat"
  password = var.db_password

  db_subnet_group_name            = aws_db_subnet_group.this.name
  vpc_security_group_ids          = [aws_security_group.db.id]
  publicly_accessible             = false
  parameter_group_name            = aws_db_parameter_group.this.name
  enabled_cloudwatch_logs_exports = ["postgresql"]

  backup_retention_period = 7
  # 使い終わったら消すので、消すときの控えは残さない（docs/infrastructure.md 4.2）
  skip_final_snapshot      = true
  delete_automated_backups = true
  deletion_protection      = false
  apply_immediately        = true

  depends_on = [aws_cloudwatch_log_group.db]
}
