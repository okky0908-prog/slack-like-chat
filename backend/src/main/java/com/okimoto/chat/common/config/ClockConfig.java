package com.okimoto.chat.common.config;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** アプリの時計。期限を、テストで偽物の時計に差し替えて確かめるため（docs/test-plan.md 7章） */
@Configuration(proxyBeanMethods = false)
public class ClockConfig {

  @Bean
  Clock clock() {
    return Clock.systemUTC();
  }
}
