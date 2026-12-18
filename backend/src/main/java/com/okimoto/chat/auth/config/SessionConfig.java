package com.okimoto.chat.auth.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.serializer.GenericJacksonJsonRedisSerializer;
import org.springframework.data.redis.serializer.RedisSerializer;

/**
 * ログインの状態（Spring Session）の保存の形（docs/redis.md 3章）。
 *
 * <p>値は JSON で保存する。Java の直列化の形にすると、デプロイ中に新旧の版が混ざったとき、クラスの形が変わっていると読めなくなるため。 入れるのは人の ID
 * とログインした時刻のような単純な値だけなので、型の情報は付けない（読み戻すと、数は {@link Number}、文字は {@link String} になる）
 */
@Configuration(proxyBeanMethods = false)
public class SessionConfig {

  /** Spring Session は、この名前の部品を値の保存の形に使う */
  @Bean
  RedisSerializer<Object> springSessionDefaultRedisSerializer() {
    return GenericJacksonJsonRedisSerializer.builder().build();
  }
}
