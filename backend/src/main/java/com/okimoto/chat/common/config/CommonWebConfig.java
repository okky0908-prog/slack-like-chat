package com.okimoto.chat.common.config;

import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

/** 機能をまたぐ、HTTP の部品 */
@Configuration(proxyBeanMethods = false)
public class CommonWebConfig {

  /** Spring Security（の 401・403）より前に、リクエストの ID を決める */
  @Bean
  FilterRegistrationBean<RequestIdFilter> requestIdFilter() {
    var registration = new FilterRegistrationBean<>(new RequestIdFilter());
    registration.setOrder(Ordered.HIGHEST_PRECEDENCE);
    return registration;
  }
}
