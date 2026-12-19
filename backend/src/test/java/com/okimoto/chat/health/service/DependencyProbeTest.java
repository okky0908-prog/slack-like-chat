package com.okimoto.chat.health.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/**
 * DB・Redis につながらないことを、ログから数えられるようにする（docs/infrastructure.md 5章、N-52）。
 *
 * <p>つながらないあいだは、確かめるたびに {@code dependency_down} を出す（1分に何回出たかで警告を決めるため）。戻ったときに1回だけ {@code
 * dependency_up} を出す
 */
@ExtendWith(OutputCaptureExtension.class)
class DependencyProbeTest {

  private final AtomicBoolean redisUp = new AtomicBoolean(true);
  private final AtomicBoolean dbUp = new AtomicBoolean(true);
  private final DependencyProbe probe = new DependencyProbe(checks(), Duration.ofMillis(50));

  private Map<String, DependencyProbe.Check> checks() {
    var checks = new LinkedHashMap<String, DependencyProbe.Check>();
    checks.put("db", () -> fail(dbUp, "DB は止まっている"));
    checks.put("redis", () -> fail(redisUp, "Redis は止まっている"));
    return checks;
  }

  private static void fail(AtomicBoolean up, String message) {
    if (!up.get()) {
      throw new IllegalStateException(message);
    }
  }

  @Test
  void どちらもつながれば_何も出さない(CapturedOutput output) {
    probe.probe();

    assertThat(output).doesNotContain("dependency_");
  }

  @Test
  void つながらない相手ごとに_確かめるたびにdependency_downを出す(CapturedOutput output) {
    redisUp.set(false);

    probe.probe();
    probe.probe();

    assertThat(count(output, "dependency_down dependency=redis")).isEqualTo(2);
    assertThat(output).contains("Redis は止まっている").doesNotContain("dependency=db");
  }

  @Test
  void 片方がつながらなくても_もう片方も確かめる(CapturedOutput output) {
    dbUp.set(false);
    redisUp.set(false);

    probe.probe();

    assertThat(output)
        .contains("dependency_down dependency=db", "dependency_down dependency=redis");
  }

  @Test
  void 戻ったら_dependency_upを1回だけ出す(CapturedOutput output) {
    dbUp.set(false);
    probe.probe();
    dbUp.set(true);

    probe.probe();
    probe.probe();

    assertThat(count(output, "dependency_up dependency=db")).isEqualTo(1);
  }

  @Test
  void 動かし始めると_決まった間隔で確かめ続け_止めると止まる(CapturedOutput output) {
    redisUp.set(false);

    probe.start();
    try {
      assertThat(probe.isRunning()).isTrue();
      await()
          .atMost(Duration.ofSeconds(5))
          .until(() -> count(output, "dependency_down dependency=redis") >= 3);
    } finally {
      probe.stop();
    }

    assertThat(probe.isRunning()).isFalse();
  }

  @Test
  void 動かし始めるのと止めるのを2回続けても_壊れない() {
    probe.start();
    probe.start();
    assertThat(probe.isRunning()).isTrue();

    probe.stop();
    probe.stop();
    assertThat(probe.isRunning()).isFalse();
  }

  private static int count(CapturedOutput output, String text) {
    return output.getAll().split(text, -1).length - 1;
  }
}
