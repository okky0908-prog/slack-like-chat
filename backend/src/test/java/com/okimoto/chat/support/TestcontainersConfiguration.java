package com.okimoto.chat.support;

import java.nio.file.Path;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistrar;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.images.builder.ImageFromDockerfile;
import org.testcontainers.localstack.LocalStackContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

/**
 * テスト用の PostgreSQL（pg_bigm 入りの自作イメージ）・Valkey・LocalStack（S3）を、Testcontainers の使い捨てのコンテナで立ち上げる。
 *
 * <p>{@code @SpringBootTest} のテストは、すべて {@code @Import(TestcontainersConfiguration.class)}
 * を付ける。付け忘れると、application-test.yml の「つながらない宛先」に接続しようとして失敗する（開発用の DB には書き込まない）。
 *
 * <ul>
 *   <li>イメージは db/Dockerfile から作る（jOOQ のコード生成と同じ名前・同じイメージ）。2回目からは Docker のキャッシュで速く終わる
 *   <li>コンテナはテストの実行全体（JVM）で1回だけ立ち上げて使い回す（docs/test-plan.md 8章）。テストが終わると Testcontainers が自動で消す
 *   <li>H2 は使わない。PostgreSQL 特有の書き方（pg_bigm など）を本番と同じ動きで確かめるため
 * </ul>
 */
@TestConfiguration(proxyBeanMethods = false)
@Import({
  TestcontainersConfiguration.Postgres.class,
  TestcontainersConfiguration.Valkey.class,
  TestcontainersConfiguration.S3.class
})
public class TestcontainersConfiguration {

  /**
   * テスト用の PostgreSQL。テストでは設定の組み合わせごとに Spring のアプリを起動して残しておき、それぞれが接続を持つので、接続の上限を既定の 100
   * から上げる（application-test.yml で、1つのアプリの接続も5本までにしている）
   */
  private static final PostgreSQLContainer POSTGRES =
      new PostgreSQLContainer(postgresImage())
          .withDatabaseName("chat")
          .withCommand("postgres", "-c", "max_connections=200");

  /** Valkey の版。ElastiCache が対応している版にそろえる（docs/redis.md 10章） */
  private static final String VALKEY_IMAGE = "valkey/valkey:9.1.4";

  public static final int VALKEY_PORT = 6379;

  /**
   * テスト用の Valkey。設定は本番（ElastiCache のパラメータグループ）と同じにする（docs/redis.md 8章）。
   * アプリの側からは設定しない（spring.session.data.redis.configure-action: none）ので、ここで渡す
   */
  private static final GenericContainer<?> VALKEY = valkey();

  static {
    POSTGRES.start();
    VALKEY.start();
  }

  private static GenericContainer<?> valkey() {
    return new GenericContainer<>(DockerImageName.parse(VALKEY_IMAGE))
        .withExposedPorts(VALKEY_PORT)
        .withCommand(
            "valkey-server", "--maxmemory-policy", "noeviction", "--notify-keyspace-events", "Egx");
  }

  private static DockerImageName postgresImage() {
    String image =
        new ImageFromDockerfile("chat-postgres:local", false)
            .withFileFromPath(".", Path.of("../db"))
            .get();
    return DockerImageName.parse(image).asCompatibleSubstituteFor("postgres");
  }

  /** Valkey のコンテナ（起動していないもの）を作る。設定は共有のものと同じ。止めて戻すテスト（共有のものは止められない）が、専用のものを作るときにも使う */
  public static GenericContainer<?> newValkey() {
    return valkey();
  }

  /**
   * DB の接続先だけを、コンテナの接続先で上書きする。専用の Valkey を使うテストは、これだけを読み込む
   *
   * <p>application-test.yml の接続先（つながらない宛先）を上書きする
   */
  @TestConfiguration(proxyBeanMethods = false)
  public static class Postgres {
    @Bean
    DynamicPropertyRegistrar postgresProperties() {
      return registry -> {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
      };
    }
  }

  /** LocalStack の版。手元の compose.yaml と同じ（docs/tech-stack.md 9章） */
  private static final String LOCALSTACK_IMAGE = "localstack/localstack:4.14.0";

  public static final String BUCKET = "chat-test";

  /** S3 の代わりの LocalStack。使うテストが初めて読み込んだときに立ち上げ、バケットを作る（S3 を使わないテストの実行だけなら、立ち上げない） */
  private static final class LocalStackHolder {
    static final LocalStackContainer CONTAINER = start();

    private static LocalStackContainer start() {
      LocalStackContainer container =
          new LocalStackContainer(DockerImageName.parse(LOCALSTACK_IMAGE)).withServices("s3");
      container.start();
      try (S3Client s3 =
          S3Client.builder()
              .endpointOverride(container.getEndpoint())
              .forcePathStyle(true)
              .region(Region.of(container.getRegion()))
              .credentialsProvider(
                  StaticCredentialsProvider.create(
                      AwsBasicCredentials.create(
                          container.getAccessKey(), container.getSecretKey())))
              .build()) {
        s3.createBucket(request -> request.bucket(BUCKET));
      }
      return container;
    }
  }

  /** S3 の宛先を、LocalStack のコンテナで上書きする */
  @TestConfiguration(proxyBeanMethods = false)
  public static class S3 {
    @Bean
    DynamicPropertyRegistrar s3Properties() {
      return registry -> {
        registry.add("app.storage.endpoint", () -> LocalStackHolder.CONTAINER.getEndpoint());
        registry.add("app.storage.region", () -> LocalStackHolder.CONTAINER.getRegion());
        registry.add("app.storage.bucket", () -> BUCKET);
      };
    }
  }

  /** Valkey の接続先を、共有のコンテナの接続先で上書きする */
  @TestConfiguration(proxyBeanMethods = false)
  public static class Valkey {
    @Bean
    DynamicPropertyRegistrar valkeyProperties() {
      return registry -> {
        registry.add("spring.data.redis.host", VALKEY::getHost);
        registry.add("spring.data.redis.port", () -> VALKEY.getMappedPort(VALKEY_PORT));
      };
    }
  }
}
