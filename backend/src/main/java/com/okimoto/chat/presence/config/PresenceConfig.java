package com.okimoto.chat.presence.config;

import com.okimoto.chat.presence.redis.OnlineUsers;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(PresenceProperties.class)
class PresenceConfig {

  @Bean
  OnlineUsers onlineUsers(StringRedisTemplate redis, PresenceProperties properties) {
    return new OnlineUsers(redis, properties.ttl());
  }
}
