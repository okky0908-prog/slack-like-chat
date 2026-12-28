# --- 負荷テストを流す EC2（docs/infrastructure.md 10章）---
# 測る間だけ、terraform apply -var load_test=true で作る。Terraform はサーバーを作るところまでで、中身は Ansible が整える（ansible/）

locals {
  load_count = var.load_test ? 1 : 0
}

# Amazon Linux 2023 の、最新のイメージの番号（AWS が公開している）
data "aws_ssm_parameter" "al2023" {
  count = local.load_count

  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

# どこからも接続を受けない。操作は Session Manager で行う（EC2 の側から AWS へつなぐので、口を開けなくてよい）
resource "aws_security_group" "load" {
  count = local.load_count

  name        = "${var.project_name}-load"
  description = "Load generator: no inbound"
  vpc_id      = aws_vpc.this.id

  tags = { Name = "${var.project_name}-load" }
}

resource "aws_vpc_security_group_egress_rule" "load_https" {
  count = local.load_count

  security_group_id = aws_security_group.load[0].id
  description       = "CloudFront, SSM, S3, Docker Hub, dnf"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

# 負荷テストのデータを入れ、問い合わせの回数と時間を見るため、DB にだけはつなげる
resource "aws_vpc_security_group_egress_rule" "load_to_db" {
  count = local.load_count

  security_group_id            = aws_security_group.load[0].id
  referenced_security_group_id = aws_security_group.db.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "db_from_load" {
  count = local.load_count

  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.load[0].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

# Ansible が、ファイルを EC2 に渡すときの中継の置き場
resource "aws_s3_bucket" "load" {
  count = local.load_count

  bucket        = "${var.project_name}-load-${local.account_id}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "load" {
  count = local.load_count

  bucket                  = aws_s3_bucket.load[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_iam_role" "load" {
  count = local.load_count

  name = "${var.project_name}-load"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "load_ssm" {
  count = local.load_count

  role       = aws_iam_role.load[0].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "load" {
  count = local.load_count

  name = "db-password"
  role = aws_iam_role.load[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameter"
      Resource = aws_ssm_parameter.secret["db-password"].arn
    }]
  })
}

resource "aws_iam_instance_profile" "load" {
  count = local.load_count

  name = "${var.project_name}-load"
  role = aws_iam_role.load[0].name
}

resource "aws_instance" "load" {
  count = local.load_count

  ami                         = data.aws_ssm_parameter.al2023[0].insecure_value
  instance_type               = "t4g.small"
  subnet_id                   = aws_subnet.public[0].id
  associate_public_ip_address = true
  vpc_security_group_ids      = [aws_security_group.load[0].id]
  iam_instance_profile        = aws_iam_instance_profile.load[0].name

  root_block_device {
    volume_type = "gp3"
    volume_size = 10
    encrypted   = true
  }

  # 権限を受け取る口を、新しい方式だけにする
  metadata_options {
    http_tokens = "required"
  }

  # Ansible が、この目印でサーバーを探す（ansible/inventory.aws_ec2.yml）
  tags = {
    Name          = "${var.project_name}-load"
    Role          = "load"
    AnsibleBucket = aws_s3_bucket.load[0].bucket
  }

  lifecycle {
    # 新しいイメージが出ても、測っている途中で作り直さない
    ignore_changes = [ami]
  }
}
