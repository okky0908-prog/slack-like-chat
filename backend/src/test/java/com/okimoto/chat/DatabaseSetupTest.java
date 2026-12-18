package com.okimoto.chat;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestcontainersConfiguration;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/** DB の土台（pg_bigm 入りのイメージと、Flyway の最初のマイグレーション）。検索（F-38）の前提 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest
@ActiveProfiles("test")
class DatabaseSetupTest {

  @Autowired private DSLContext dsl;

  @Test
  void Flyway_のマイグレーションで_pg_bigm_の拡張が入る() {
    Integer count =
        dsl.fetchOne("select count(*)::int from pg_extension where extname = 'pg_bigm'")
            .get(0, Integer.class);

    assertThat(count).isEqualTo(1);
  }
}
