package com.okimoto.chat.health.controller;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 動作の確認（GET /api/health。公開。docs/api.md 2.1）。ALB のヘルスチェックと、デプロイのあとの版の確かめに使う。
 *
 * <p>動いていれば 200 と版の番号を返す。DB と Redis の状態は含めない。含めると、Redis
 * が止まったときに2台とも外され、案内も出せなくなるため（docs/infrastructure.md 2章）。そのため actuator の health は使わない
 */
@RestController
public class HealthController {

  /** 応答の形 */
  public record Health(String version) {}

  private final Health health;

  public HealthController(@Value("${app.version}") String version) {
    this.health = new Health(version);
  }

  @GetMapping("/api/health")
  public Health health() {
    return health;
  }
}
