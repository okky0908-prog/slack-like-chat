variable "aws_region" {
  description = "作る先のリージョン"
  type        = string
  default     = "ap-northeast-1"
}

variable "project_name" {
  description = "名前の先頭に付ける文字。IAM の権限（iam-policy-*.json）も、この名前のものだけを許しているので、変えるときは一緒に直す"
  type        = string
  default     = "slack-chat"

  validation {
    # ALB などの名前（32文字まで）に「-backend」などを付けても収まる長さにする
    condition     = can(regex("^[a-z][a-z0-9-]{1,18}$", var.project_name))
    error_message = "project_name は、英小文字で始まる、英小文字・数字・ハイフンの2〜19文字にしてください。"
  }
}

variable "initial_image_tag" {
  description = "初めて作るときに動かす API のイメージの版（ECR のタグ）。2回目からの版は自動デプロイが決めるので、変えても反映されない"
  type        = string
  default     = "initial"
}

variable "db_password" {
  description = "RDS の管理者のパスワード（例：openssl rand -hex 16 の結果）"
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[A-Za-z0-9_-]{16,}$", var.db_password))
    error_message = "db_password は、16文字以上の英数字・ハイフン・アンダースコアにしてください。"
  }
}

variable "redis_password" {
  description = "ElastiCache の認証の値（例：openssl rand -hex 32 の結果）"
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[A-Za-z0-9-]{16,128}$", var.redis_password))
    error_message = "redis_password は、16〜128文字の英数字・ハイフンにしてください。"
  }
}

variable "alert_email" {
  description = "警告と請求の知らせを受け取るメールアドレス"
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email は、メールアドレスの形にしてください。"
  }
}

variable "github_subject" {
  description = "GitHub がこのリポジトリを名乗るときの名前。確かめ方：gh api repos/<持ち主>/<名前>/actions/oidc/customization/sub（sub_claim_prefix）"
  type        = string
  # 2026-07-15 より後に作ったリポジトリは、名前に番号が付く。名前だけだと、消えたリポジトリの名前を他人が取って、なりすませるため
  default = "repo:okky0908-prog@252522759/slack-like-chat@1495538687"
}

variable "load_test" {
  description = "負荷テストを流す EC2 を作るか。測る間だけ true にする"
  type        = bool
  default     = false
}
