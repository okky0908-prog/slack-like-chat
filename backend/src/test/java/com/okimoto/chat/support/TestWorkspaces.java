package com.okimoto.chat.support;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser.Response;
import java.util.Map;

/** テストで、ワークスペースに人を入れ、DM を開く。画面と同じく、オーナーが招待リンクを発行し、入る人が承諾する（docs/api.md 2.2） */
public final class TestWorkspaces {

  private TestWorkspaces() {}

  public static void join(TestBrowser owner, long workspaceId, TestBrowser joiner) {
    Response issued = owner.post("/api/workspaces/" + workspaceId + "/invite");
    assertThat(issued.status()).isEqualTo(200);
    String token = issued.json().get("token").asString();
    assertThat(joiner.post("/api/invites/" + token + "/acceptance").status()).isEqualTo(200);
  }

  /** 相手との DM を開き、会話の ID を返す */
  public static long openDm(TestBrowser browser, long workspaceId, TestBrowser partner) {
    long partnerId = partner.get("/api/me").json().get("id").asLong();
    Response opened =
        browser.post("/api/workspaces/" + workspaceId + "/dms", Map.of("userId", partnerId));
    assertThat(opened.status()).isEqualTo(200);
    return opened.json().get("conversationId").asLong();
  }
}
