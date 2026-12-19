package com.okimoto.chat.health.service;

import java.time.Duration;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

/**
 * DB・Redis につながるかを決まった間隔で確かめ、つながらないことをログから数えられるようにする（docs/infrastructure.md 5章、N-52）。
 *
 * <ul>
 *   <li>つながらないあいだは、確かめるたびに {@code dependency_down} を出す。AWS では、1分に出た回数で警告を出す
 *   <li>戻ったときに1回だけ {@code dependency_up} を出す
 *   <li>相手の名前は、文の中と、JSON のログの項目 {@code dependency} の両方に入れる
 * </ul>
 */
public class DependencyProbe {

  private static final Logger log = LoggerFactory.getLogger(DependencyProbe.class);

  /** つながるかを確かめる。つながらなければ例外を投げる */
  @FunctionalInterface
  public interface Check {
    void run() throws Exception;
  }

  private final Map<String, Check> checks;
  private final Set<String> down = new HashSet<>();
  private final ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();

  /**
   * @param checks 相手の名前（{@code db}・{@code redis}）と、確かめ方。この順に確かめる
   */
  public DependencyProbe(Map<String, Check> checks) {
    this.checks = Map.copyOf(checks);
  }

  /** すべての相手を1回ずつ確かめる。1つがつながらなくても、ほかも確かめる */
  public synchronized void probe() {
    checks.forEach((name, check) -> {
      try {
        check.run();
        if (down.remove(name)) {
          log.atInfo()
              .addKeyValue("dependency", name)
              .log("dependency_up dependency={} つながるようになった", name);
        }
      } catch (Exception e) {
        down.add(name);
        log.atWarn()
            .addKeyValue("dependency", name)
            .log("dependency_down dependency={} つながらない: {}", name, e.getMessage());
      }
    });
  }

  /** 決まった間隔で確かめ始める。相手を待つあいだ、ほかの処理を止めないように、専用のスレッドで行う */
  public void start(Duration interval) {
    scheduler.setThreadNamePrefix("dependency-probe-");
    scheduler.initialize();
    scheduler.scheduleWithFixedDelay(this::probe, interval);
  }

  public void stop() {
    scheduler.shutdown();
  }
}
