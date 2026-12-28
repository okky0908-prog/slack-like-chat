# --- 監視（docs/infrastructure.md 5章）---

resource "aws_sns_topic" "alerts" {
  name = "${var.project_name}-alerts"
}

# 初めて作ると確認のメールが届く。リンクを押すまで、警告は届かない
resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# このアカウントの警告（CloudWatch）と、台数の知らせ（EventBridge）だけが送れる
resource "aws_sns_topic_policy" "alerts" {
  arn = aws_sns_topic.alerts.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = ["cloudwatch.amazonaws.com", "events.amazonaws.com"] }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.alerts.arn
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

locals {
  alb_dimensions = { LoadBalancer = aws_lb.this.arn_suffix }

  # 1つの値を見るだけの警告
  alarms = merge(
    {
      db-cpu = {
        description = "DB の CPU が80%を超えた"
        namespace   = "AWS/RDS", metric = "CPUUtilization", statistic = "Average"
        dimensions  = { DBInstanceIdentifier = aws_db_instance.this.identifier }
        comparison  = "GreaterThanThreshold", threshold = 80, period = 300
      }
      db-storage = {
        description = "DB の空き容量が、割り当ての25%を下回った。いっぱいになると書き込めなくなる"
        namespace   = "AWS/RDS", metric = "FreeStorageSpace", statistic = "Minimum"
        dimensions  = { DBInstanceIdentifier = aws_db_instance.this.identifier }
        comparison  = "LessThanThreshold", threshold = aws_db_instance.this.allocated_storage * 0.25 * 1024 * 1024 * 1024, period = 300
      }
      db-connections = {
        description = "DB の接続の数が、上限の80%を超えた"
        namespace   = "AWS/RDS", metric = "DatabaseConnections", statistic = "Maximum"
        dimensions  = { DBInstanceIdentifier = aws_db_instance.this.identifier }
        comparison  = "GreaterThanThreshold", threshold = local.db_max_connections * 0.8, period = 60
      }
    },
    {
      # 主系と待機系の1台ずつ。名前は、作る前から決まっている
      for number in ["001", "002"] : "redis-memory-${number}" => {
        description = "Redis のメモリが70%を超えた。一杯になると、新しいログインができなくなる（docs/non-functional.md 5.1）"
        namespace   = "AWS/ElastiCache", metric = "DatabaseMemoryUsagePercentage", statistic = "Maximum"
        dimensions  = { CacheClusterId = "${aws_elasticache_replication_group.this.id}-${number}" }
        comparison  = "GreaterThanThreshold", threshold = 70, period = 60
      }
    },
    {
      # サーバーは、つながらないあいだ、1台につき1分に4〜5回 dependency_down のログを出す。
      # 2台分を合わせて数えるので、1分の枠1つだけでは30秒ほどで鳴る。2つ続いたときだけ知らせる
      for dependency in ["db", "redis"] : "dependency-down-${dependency}" => {
        description = "API から ${dependency} に、1分を超えてつながらない"
        namespace   = var.project_name, metric = "dependency-down-${dependency}", statistic = "Sum"
        dimensions  = {}
        comparison  = "GreaterThanOrEqualToThreshold", threshold = 4, period = 60, evaluations = 2
      }
    },
  )
}

resource "aws_cloudwatch_log_metric_filter" "dependency_down" {
  for_each = toset(["db", "redis"])

  name           = "${var.project_name}-dependency-down-${each.key}"
  log_group_name = aws_cloudwatch_log_group.api.name
  pattern        = "{ $.message = \"dependency_down*\" && $.dependency = \"${each.key}\" }"

  metric_transformation {
    name      = "dependency-down-${each.key}"
    namespace = var.project_name
    value     = "1"
  }
}

# 接続の数と、配信にかかった時間（N-52）。サーバーごとに1分に1回出るので、接続の数は合計が全体、平均が1台あたりになる。警告はしない
resource "aws_cloudwatch_log_metric_filter" "realtime" {
  for_each = {
    websocket-connections = { pattern = "{ $.message = \"realtime_stats*\" }", value = "$.connections" }
    # 1件も配らなかったサーバーの0は、数えない
    delivery-p95-ms = { pattern = "{ $.message = \"realtime_stats*\" && $.deliveries > 0 }", value = "$.delivery_p95_ms" }
  }

  name           = "${var.project_name}-${each.key}"
  log_group_name = aws_cloudwatch_log_group.api.name
  pattern        = each.value.pattern

  metric_transformation {
    name      = each.key
    namespace = var.project_name
    value     = each.value.value
  }
}

resource "aws_cloudwatch_metric_alarm" "simple" {
  for_each = local.alarms

  alarm_name          = "${var.project_name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = each.value.namespace
  metric_name         = each.value.metric
  statistic           = each.value.statistic
  dimensions          = each.value.dimensions
  period              = each.value.period
  evaluation_periods  = lookup(each.value, "evaluations", 1)
  comparison_operator = each.value.comparison
  threshold           = each.value.threshold
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "api_healthy" {
  alarm_name          = "${var.project_name}-api-healthy"
  alarm_description   = "正常な API が2台を下回った。1台でも使えるが、もう1台止まると使えなくなる"
  evaluation_periods  = 1
  comparison_operator = "LessThanThreshold"
  threshold           = local.api_min
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]

  # 1台もないと「データなし」になるので、0として数える
  metric_query {
    id          = "filled"
    expression  = "FILL(healthy, 0)"
    label       = "正常な API の数"
    return_data = true
  }

  metric_query {
    id = "healthy"

    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HealthyHostCount"
      dimensions  = merge(local.alb_dimensions, { TargetGroup = aws_lb_target_group.api.arn_suffix })
      period      = 60
      stat        = "Minimum"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "${var.project_name}-api-5xx"
  alarm_description   = "API の失敗（5xx）が、5分間で1%を超えた（N-04）"
  evaluation_periods  = 1
  comparison_operator = "GreaterThanThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]

  # リクエストが少ないと1件で大きな割合になるので、100件以上のときだけ見る
  metric_query {
    id          = "rate"
    expression  = "IF(requests >= 100, 100 * (FILL(api, 0) + FILL(alb, 0)) / requests, 0)"
    label       = "5xx の割合（%）"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = {
      requests = "RequestCount"
      api      = "HTTPCode_Target_5XX_Count"
      alb      = "HTTPCode_ELB_5XX_Count"
    }

    content {
      id = metric_query.key

      metric {
        namespace   = "AWS/ApplicationELB"
        metric_name = metric_query.value
        dimensions  = local.alb_dimensions
        period      = 300
        stat        = "Sum"
      }
    }
  }
}

# 台数が上限（4台）になったことを知らせる。オートスケーリングが出す知らせを使うので、入れ替え中に一時的に増えた分は入らない
resource "aws_cloudwatch_event_rule" "api_scaled_to_max" {
  name = "${var.project_name}-api-scaled-to-max"
  event_pattern = jsonencode({
    source      = ["aws.application-autoscaling"]
    detail-type = ["Application Auto Scaling Scaling Activity State Change"]
    detail = {
      resourceId  = [aws_appautoscaling_target.api.resource_id]
      scaledToMax = [true]
    }
  })
}

resource "aws_cloudwatch_event_target" "api_scaled_to_max" {
  rule = aws_cloudwatch_event_rule.api_scaled_to_max.name
  arn  = aws_sns_topic.alerts.arn
}

# --- 請求の知らせ（docs/infrastructure.md 4.1）。アカウント全体の、月ごとの料金を見る ---

resource "aws_budgets_budget" "monthly" {
  name         = "${var.project_name}-monthly"
  budget_type  = "COST"
  limit_amount = "30"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  dynamic "notification" {
    for_each = { 15 = "ACTUAL", 24 = "ACTUAL", 30 = "FORECASTED" }

    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = tonumber(notification.key)
      threshold_type             = "ABSOLUTE_VALUE"
      notification_type          = notification.value
      subscriber_email_addresses = [var.alert_email]
    }
  }
}
