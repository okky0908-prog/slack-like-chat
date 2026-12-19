package com.okimoto.chat.auth.config;

import com.okimoto.chat.auth.redis.LoginAttempts;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;

/** ログイン試行の制限の部品 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(LoginLimitProperties.class)
public class LoginLimitConfig {

  @Bean
  LoginAttempts loginAttempts(StringRedisTemplate redis, LoginLimitProperties properties) {
    return new LoginAttempts(redis, properties.maxFailures(), properties.window());
  }
}
