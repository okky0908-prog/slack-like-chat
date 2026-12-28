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
