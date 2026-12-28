output "app_url" {
  description = "画面の URL"
  value       = local.app_url
}

output "ecr_repository_url" {
  description = "API のイメージの送り先"
  value       = aws_ecr_repository.api.repository_url
}

output "web_bucket" {
  description = "画面（frontend/dist）の送り先"
  value       = aws_s3_bucket.this["web"].bucket
}

output "deploy_role_arn" {
  description = "自動デプロイ（GitHub Actions）が使う権限"
  value       = aws_iam_role.deploy.arn
}

output "db_host" {
  description = "DB の接続先（負荷テスト用の EC2 が使う）"
  value       = aws_db_instance.this.address
}

output "db_password_parameter" {
  description = "DB のパスワードを置いた、SSM の場所"
  value       = aws_ssm_parameter.secret["db-password"].name
}

output "load_instance_id" {
  description = "負荷テスト用の EC2（作っていなければ空）"
  value       = one(aws_instance.load[*].id)
}
