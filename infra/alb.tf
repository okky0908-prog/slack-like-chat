# --- ALB（docs/infrastructure.md 1章）---
# 非公開。CloudFront の VPC オリジンからだけ届く

resource "aws_lb" "this" {
  name               = var.project_name
  load_balancer_type = "application"
  internal           = true
  subnets            = aws_subnet.private[*].id
  security_groups    = [aws_security_group.alb.id]

  # 無通信で切る時間。STOMP の心拍は10秒ごとなので、使っている WebSocket は切れない
  idle_timeout               = 60
  drop_invalid_header_fields = true
  # 使わない間は terraform destroy で消すため、消せるようにしておく
  enable_deletion_protection = false
}

resource "aws_lb_target_group" "api" {
  name        = "${var.project_name}-api"
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.this.id
  # 外してから10秒待って止める（docs/infrastructure.md 2.1・3章）
  deregistration_delay = 10

  # DB・Redis の状態は含まない。止まったときに2台とも外れ、案内も出せなくなるため
  health_check {
    path                = "/api/health"
    matcher             = "200"
    interval            = 5
    timeout             = 3
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"

    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

resource "aws_lb_listener_rule" "api" {
  listener_arn = aws_lb_listener.http.arn
  priority     = 10

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }

  condition {
    path_pattern {
      values = ["/api/*", "/ws"]
    }
  }
}
