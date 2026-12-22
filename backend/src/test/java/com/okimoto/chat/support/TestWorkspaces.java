package com.okimoto.chat.support;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser.Response;

/** テストで、ワークスペースに人を入れる。画面と同じく、オーナーが招待リンクを発行し、入る人が承諾する（docs/api.md 2.2） */
public final class TestWorkspaces {

  private TestWorkspaces() {}

  public static void join(TestBrowser owner, long workspaceId, TestBrowser joiner) {
    Response issued = owner.post("/api/workspaces/" + workspaceId + "/invite");
    assertThat(issued.status()).isEqualTo(200);
    String token = issued.json().get("token").asString();
    assertThat(joiner.post("/api/invites/" + token + "/acceptance").status()).isEqualTo(200);
  }
}
