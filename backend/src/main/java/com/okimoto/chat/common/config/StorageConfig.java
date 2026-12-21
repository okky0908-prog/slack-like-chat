package com.okimoto.chat.common.config;

import com.okimoto.chat.common.repository.FileStorage;
import java.net.URI;
import org.jspecify.annotations.Nullable;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.AwsCredentialsProvider;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/**
 * ファイルの置き場（S3）の部品。宛先（{@code app.storage.endpoint}）を渡したときは LocalStack とみなし、決まった鍵と、バケットの名前を URL
 * のパスに入れる形（LocalStack の既定）を使う。AWS では、ECS のタスクの権限（SDK の既定の探し方）を使う。
 *
 * <p>S3 から消す予定表を、定期的に片付ける（{@code FileDeletions}）ので、定期処理もここで有効にする
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(StorageProperties.class)
@EnableScheduling
public class StorageConfig {

  @Bean(destroyMethod = "close")
  S3Client s3Client(StorageProperties properties) {
    var builder =
        S3Client.builder()
            .region(Region.of(properties.region()))
            .credentialsProvider(credentials(properties.endpoint()));
    if (properties.endpoint() != null) {
      builder.endpointOverride(properties.endpoint()).forcePathStyle(true);
    }
    return builder.build();
  }

  @Bean(destroyMethod = "close")
  S3Presigner s3Presigner(StorageProperties properties) {
    var builder =
        S3Presigner.builder()
            .region(Region.of(properties.region()))
            .credentialsProvider(credentials(properties.endpoint()));
    URI endpoint =
        properties.publicEndpoint() != null ? properties.publicEndpoint() : properties.endpoint();
    if (endpoint != null) {
      builder
          .endpointOverride(endpoint)
          .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build());
    }
    return builder.build();
  }

  @Bean
  FileStorage fileStorage(S3Client s3, S3Presigner presigner, StorageProperties properties) {
    return new FileStorage(s3, presigner, properties.bucket(), properties.linkTtl());
  }

  private static AwsCredentialsProvider credentials(@Nullable URI endpoint) {
    // LocalStack は鍵を確かめない。手元の環境変数に AWS の本物の鍵があっても、使わないようにする
    return endpoint != null
        ? StaticCredentialsProvider.create(AwsBasicCredentials.create("test", "test"))
        : DefaultCredentialsProvider.builder().build();
  }
}
