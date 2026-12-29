# --- API：ECS Fargate（docs/infrastructure.md 1章・2章）---

resource "aws_ecr_repository" "api" {
  name = "${var.project_name}-api"
  # 版（コミットの短い番号）を上書きできないようにする
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_lifecycle_policy" "api" {
  repository = aws_ecr_repository.api.name

  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 10 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 10 }
      action       = { type = "expire" }
    }]
  })
}

# --- 秘密の値。起動のときに ECS が読んで、環境変数で渡す ---

resource "aws_ssm_parameter" "secret" {
  for_each = {
    db-password    = var.db_password
    redis-password = var.redis_password
  }

  name  = "/${var.project_name}/${each.key}"
  type  = "SecureString"
  value = each.value
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/ecs/${var.project_name}-api"
  retention_in_days = 14
}

# --- 権限 ---

data "aws_iam_policy_document" "ecs_tasks" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# ECS が、API を起動するための権限（イメージ・ログ・秘密の値）
resource "aws_iam_role" "api_execution" {
  name               = "${var.project_name}-api-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks.json
}

resource "aws_iam_role_policy_attachment" "api_execution" {
  role       = aws_iam_role.api_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "api_execution" {
  name = "secrets"
  role = aws_iam_role.api_execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "ssm:GetParameters"
      Resource = [for secret in aws_ssm_parameter.secret : secret.arn]
    }]
  })
}

# API のプログラムが AWS を使うための権限（添付の S3 だけ）
resource "aws_iam_role" "api_task" {
  name               = "${var.project_name}-api-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks.json
}

resource "aws_iam_role_policy" "api_task" {
  name = "files"
  role = aws_iam_role.api_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.this["files"].arn}/*"
      },
      {
        # ないファイルを「ない」と見分けるため。これがないと 403 になり、送り終わっていない添付の確かめが 500 になる
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = aws_s3_bucket.this["files"].arn
      },
    ]
  })
}

# --- サービス ---

resource "aws_ecs_cluster" "this" {
  name = var.project_name
}

resource "aws_ecs_task_definition" "api" {
  family                   = "${var.project_name}-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.api_execution.arn
  task_role_arn            = aws_iam_role.api_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([{
    name         = "api"
    image        = "${aws_ecr_repository.api.repository_url}:${var.initial_image_tag}"
    essential    = true
    portMappings = [{ containerPort = 8080, protocol = "tcp" }]

    # docs/infrastructure.md 8.1 の表のとおり。版の番号（APP_VERSION）は、イメージに入れる
    environment = [for name, value in {
      APP_ORIGIN                        = local.app_url
      COOKIE_SECURE                     = "true"
      DB_HOST                           = aws_db_instance.this.address
      POSTGRES_PORT                     = tostring(aws_db_instance.this.port)
      POSTGRES_DB                       = aws_db_instance.this.db_name
      POSTGRES_USER                     = aws_db_instance.this.username
      REDIS_HOST                        = aws_elasticache_replication_group.this.primary_endpoint_address
      REDIS_PORT                        = tostring(aws_elasticache_replication_group.this.port)
      REDIS_SSL                         = "true"
      S3_BUCKET                         = aws_s3_bucket.this["files"].bucket
      AWS_REGION                        = var.aws_region
      LOGGING_STRUCTURED_FORMAT_CONSOLE = "ecs"
    } : { name = name, value = value }]

    secrets = [
      { name = "POSTGRES_PASSWORD", valueFrom = aws_ssm_parameter.secret["db-password"].arn },
      { name = "REDIS_PASSWORD", valueFrom = aws_ssm_parameter.secret["redis-password"].arn },
    ]

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.api.name
        awslogs-region        = var.aws_region
        awslogs-stream-prefix = "api"
      }
    }

    # 止める合図から、強制的に止めるまで。WebSocket を閉じ、途中の処理を終える時間（2章）
    stopTimeout = 30
  }])
}

resource "aws_ecs_service" "api" {
  name            = "api"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.api.arn
  launch_type     = "FARGATE"
  desired_count   = local.api_min

  # 新しい版が正常になってから古い版を止める。2台のときは1台ずつ入れ替わる（3章）
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 150
  health_check_grace_period_seconds  = 180

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets         = aws_subnet.public[*].id
    security_groups = [aws_security_group.api.id]
    # ECR・SSM・S3 へつなぐため。外からの接続は、セキュリティグループで ALB だけに絞る
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.api.arn
    container_name   = "api"
    container_port   = 8080
  }

  lifecycle {
    # 版は自動デプロイ、台数はオートスケーリングが決める
    ignore_changes = [task_definition, desired_count]
  }

  depends_on = [
    aws_lb_listener_rule.api,
    aws_iam_role_policy.api_execution,
    aws_iam_role_policy_attachment.api_execution,
  ]
}

# --- 台数の増減（docs/infrastructure.md 2.1）---

locals {
  api_min = 2
  api_max = 4
}

resource "aws_appautoscaling_target" "api" {
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.this.name}/${aws_ecs_service.api.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = local.api_min
  max_capacity       = local.api_max
}

resource "aws_appautoscaling_policy" "api_cpu" {
  name               = "cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = aws_appautoscaling_target.api.service_namespace
  resource_id        = aws_appautoscaling_target.api.resource_id
  scalable_dimension = aws_appautoscaling_target.api.scalable_dimension

  target_tracking_scaling_policy_configuration {
    target_value       = 70
    scale_out_cooldown = 60
    scale_in_cooldown  = 300

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}
