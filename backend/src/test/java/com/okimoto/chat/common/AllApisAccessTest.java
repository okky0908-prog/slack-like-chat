package com.okimoto.chat.common;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import tools.jackson.databind.JsonNode;

/** すべての API に共通の決まり（docs/features.md の AC-C-1・AC-C-4） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class AllApisAccessTest {

  private static final AtomicLong NAMES = new AtomicLong();

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  @Autowired
  @Qualifier("requestMappingHandlerMapping")
  private RequestMappingHandlerMapping mappings;

  /** API の一覧はアプリから取る。あとから足した API も、書き足さなくてもここで確かめられる */
  @Test
  void AC_C_1_ログインしていなければ_決めた4つのほかの_すべてのAPIが401() {
    Map<String, Boolean> asksLogin = new TreeMap<>();
    TestBrowser stranger = new TestBrowser(port);
    mappings
        .getHandlerMethods()
        .keySet()
        .forEach(info ->
            info.getPatternValues().stream()
                .filter(pattern -> pattern.startsWith("/api/"))
                .forEach(pattern ->
                    info.getMethodsCondition()
                        .getMethods()
                        .forEach(method ->
                            asksLogin.put(
                                method + " " + pattern,
                                isLoginRequired(
                                    send(
                                        stranger,
                                        method.name(),
                                        pattern.replaceAll("\\{[^}]+}", "1")))))));

    assertThat(asksLogin).hasSizeGreaterThan(50);
    assertThat(asksLogin.entrySet().stream().filter(api -> !api.getValue()).map(Map.Entry::getKey))
        .containsExactlyInAnyOrder(
            "GET /api/health",
            "GET /api/invites/{token}",
            "POST /api/auth/login",
            "POST /api/auth/signup");
  }

  /** ログインの失敗（パスワードの誤り）も 401 なので、理由まで見る */
  private static boolean isLoginRequired(Response response) {
    return response.status() == 401
        && response.json().get("code").asString().equals("UNAUTHENTICATED");
  }

  private static Response send(TestBrowser browser, String method, String path) {
    return switch (method) {
      case "GET" -> browser.get(path);
      case "POST" -> browser.post(path, Map.of());
      case "PUT" -> browser.put(path, Map.of());
      case "PATCH" -> browser.patch(path, Map.of());
      case "DELETE" -> browser.delete(path);
      default -> throw new IllegalArgumentException(method);
    };
  }

  private record Person(TestBrowser browser, long id) {}

  private Person signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "x" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return new Person(browser, browser.get("/api/me").json().get("id").asLong());
  }

  private static JsonNode workspace(Person owner, String name) {
    return owner.browser().post("/api/workspaces", Map.of("name", name)).json();
  }

  @Test
  void AC_C_4_自分がオーナーのワークスペースに_別のワークスペースの人や場所のIDを混ぜても_操作できない() {
    Person me = signedUp();
    Person other = signedUp();
    Person theirMember = signedUp();
    JsonNode mine = workspace(me, "自分の");
    JsonNode theirs = workspace(other, "よその");
    TestWorkspaces.join(other.browser(), theirs.get("id").asLong(), theirMember.browser());
    String here = "/api/workspaces/" + mine.get("id").asLong();
    long theirRoom = theirs.get("generalChannelId").asLong();
    TestBrowser browser = me.browser();
    Response posted =
        other
            .browser()
            .post(
                "/api/conversations/" + theirRoom + "/posts",
                Map.of("clientPostId", UUID.randomUUID(), "body", "よその話"));
    assertThat(posted.status()).isEqualTo(201);

    // 人の ID を混ぜる
    List<Response> people =
        List.of(
            browser.delete(here + "/members/" + theirMember.id()),
            browser.put(here + "/owner", Map.of("userId", theirMember.id())),
            browser.post(here + "/dms", Map.of("userId", theirMember.id())));
    // 場所の ID を直接指定する
    String channel = "/api/channels/" + theirRoom;
    List<Response> places =
        List.of(
            browser.get("/api/conversations/" + theirRoom + "/posts"),
            browser.patch(channel, Map.of("description", "書き換え")),
            browser.get(channel + "/members"),
            browser.post(channel + "/members", Map.of("userIds", List.of(me.id()))),
            browser.delete(channel + "/members/" + theirMember.id()),
            browser.put(channel + "/mute", Map.of("isMuted", true)));

    assertThat(people).allSatisfy(r -> assertThat(r.status()).isEqualTo(404));
    assertThat(places).allSatisfy(r -> assertThat(r.status()).isEqualTo(404));
    // 自分の側の検索に、よその場所と人を指定しても見つからない
    assertThat(browser.get(here + "/search?in=" + theirRoom).json().get("total").asInt()).isZero();
    assertThat(browser.get(here + "/search?from=" + other.id()).json().get("total").asInt())
        .isZero();
    // どちらのワークスペースも変わっていない
    assertThat(memberCount(mine)).isEqualTo(1L);
    assertThat(memberCount(theirs)).isEqualTo(2L);
    assertThat(browser.get("/api/workspaces").json().get(0).get("role").asString())
        .isEqualTo("owner");
  }

  private Object memberCount(JsonNode workspace) {
    return db.fetchValue(
        "SELECT count(*) FROM workspace_members WHERE workspace_id = ?",
        workspace.get("id").asLong());
  }
}
