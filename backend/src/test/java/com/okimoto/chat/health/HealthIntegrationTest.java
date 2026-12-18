package com.okimoto.chat.health;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.okimoto.chat.support.TestcontainersConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;

/**
 * 動作の確認（GET /api/health。docs/api.md 2.1）。ALB のヘルスチェックが使う。
 *
 * <p>アプリ全体（DB の接続と Flyway のマイグレーションを含む）を起動するので、雛形がつながっていることの確かめも兼ねる
 */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(properties = "app.version=abc1234")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class HealthIntegrationTest {

  @Autowired private MockMvc mockMvc;

  @Test
  void AC_C_1_ログインしていなくても_200と版の番号だけを返す() throws Exception {
    // 版の番号のほかは返さない。DB と Redis の状態を含めると、Redis が止まったときに2台とも外されるため（docs/infrastructure.md 2章）
    mockMvc
        .perform(get("/api/health"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
        .andExpect(content().json("{\"version\":\"abc1234\"}", JsonCompareMode.STRICT));
  }
}
