# Slack風チャットの公開環境（docs/infrastructure.md）。前回の課題の構成を土台に、冗長化した。
#
#   ブラウザ ─HTTPS・WSS→ CloudFront ─┬─ /api/*・/ws ─VPC オリジン→ ALB（非公開）→ ECS Fargate 2〜4台 ─┬→ RDS（主系・待機系）
#                                      └─ それ以外 ─OAC→ S3（画面）                                      └→ ElastiCache（主系・待機系）
#   ブラウザ ─HTTPS→ S3（添付。非公開）… API が発行した期限つきの URL で送る・読む
#
#   network.tf … VPC・サブネット・セキュリティグループ    alb.tf … ALB        ecs.tf … ECR・ECS・権限・台数の増減
#   database.tf … RDS    redis.tf … ElastiCache    storage.tf … S3（画面・添付）    cloudfront.tf … 入口とヘッダー
#   monitoring.tf … 警告と請求の知らせ    deploy.tf … 自動デプロイの権限    load.tf … 負荷テスト用の EC2
#
# state（作ったものの記録）には DB と Redis のパスワードも入る。手元に置き、Git に入れない

terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project = var.project_name
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  # 画面の URL。WebSocket の接続元の確認と、添付の S3 の CORS に使う
  app_url = "https://${aws_cloudfront_distribution.app.domain_name}"
}
