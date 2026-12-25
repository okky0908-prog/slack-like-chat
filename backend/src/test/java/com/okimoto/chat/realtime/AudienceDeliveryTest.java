package com.okimoto.chat.realtime;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.realtime.redis.EventPublisher;
import com.okimoto.chat.realtime.service.LoginRecheck;
import com.okimoto.chat.support.StompTestClient;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TwoServers;
import com.okimoto.chat.support.TwoServers.Server;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;

/**
 * 会話・ワークスペースの今の参加者に配る（docs/redis.md 7章、docs/test-plan.md 4.1・4.4）。受け取ったサーバーが、自分につながっている人のうち、配る直前に
 * DB で「見られる会話」（docs/database.md 4章）の条件を満たす人にだけ配る。
 *
 * <p>人・ワークスペース・チャンネルは API で作り、そのログインの Cookie で WebSocket につなぐ。あとに出した、人の ID
 * 宛ての確認（probe）が届いた時点で、先の知らせは配り終えている（通り道は1本で、順に配るため）
 */
class AudienceDeliveryTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static TwoServers servers;

  @BeforeAll
  static void startServers() {
    servers = TwoServers.start();
  }

  @AfterAll
  static void stopServers() {
    servers.close();
  }

  /** API で登録した人。WebSocket は、このログインで、指定したサーバーにつなぐ */
  private record Person(TestBrowser browser, long id) {
    StompTestClient connect(Server server) throws Exception {
      var client =
          StompTestClient.connect(StompTestClient.Connect.loggedIn(server.port(), sessionCookie()));
      client.subscribeEvents().awaitMessage("\"type\":\"ready\"");
      return client;
    }

    String sessionCookie() {
      return Objects.requireNonNull(browser.cookie("SESSION"));
    }

    /** ログインの状態の ID（Cookie は ID を Base64 にしたもの） */
    String sessionId() {
      return new String(Base64.getDecoder().decode(sessionCookie()), StandardCharsets.UTF_8);
    }
  }

  private static Person signedUp() {
    var browser = new TestBrowser(servers.first().port());
    String username = "d" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    Response signup =
        browser.post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));
    assertThat(signup.status()).isEqualTo(201);
    return new Person(browser, browser.get("/api/me").json().get("id").asLong());
  }

  /** オーナーとメンバー2人のワークスペース。プライベート secret にはオーナーとアリス、パブリック open にはオーナーだけが参加している */
  private record Team(
      long workspace, Person owner, Person alice, Person bob, long secret, long open) {}

  private static Team team() {
    Person owner = signedUp();
    Person alice = signedUp();
    Person bob = signedUp();
    Response created = owner.browser().post("/api/workspaces", Map.of("name", "開発"));
    assertThat(created.status()).isEqualTo(201);
    long workspace = created.json().get("id").asLong();
    TestWorkspaces.join(owner.browser(), workspace, alice.browser());
    TestWorkspaces.join(owner.browser(), workspace, bob.browser());
    long secret = createChannel(owner, workspace, "secret", true);
    long open = createChannel(owner, workspace, "open", false);
    assertThat(
            owner
                .browser()
                .post(
                    "/api/channels/" + secret + "/members", Map.of("userIds", List.of(alice.id())))
                .status())
        .isEqualTo(204);
    return new Team(workspace, owner, alice, bob, secret, open);
  }

  private static long createChannel(Person owner, long workspace, String name, boolean isPrivate) {
    Response response =
        owner
            .browser()
            .post(
                "/api/workspaces/" + workspace + "/channels",
                Map.of("name", name, "isPrivate", isPrivate));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("conversationId").asLong();
  }

  private static EventPublisher publisher() {
    return servers.first().bean(EventPublisher.class);
  }

  /** この人たち宛ての確認を出し、届くまで待つ。届いたら、先に出した知らせは配り終えている */
  private static void probe(List<Person> people, StompTestClient... clients) {
    String marker = "probe" + NAMES.incrementAndGet();
    publisher()
        .publish(people.stream().map(Person::id).toList(), "test.probe", Map.of("m", marker));
    for (StompTestClient client : clients) {
      client.awaitMessage(marker);
    }
  }

  @Test
  void AC_C_3_会話の知らせは_どちらのサーバーにつながった参加者にも届き_参加していない人には届かない() throws Exception {
    Team team = team();
    Person outsider = signedUp();
    try (StompTestClient owner = team.owner().connect(servers.first());
        StompTestClient alice = team.alice().connect(servers.second());
        StompTestClient bob = team.bob().connect(servers.second());
        StompTestClient stranger = outsider.connect(servers.first())) {

      publisher().publishToConversation(team.secret(), "test.secret", Map.of("n", 1));
      publisher().publishToConversation(team.open(), "test.open", Map.of("n", 2));

      owner.awaitMessage("test.secret");
      owner.awaitMessage("test.open");
      alice.awaitMessage("test.secret");
      probe(List.of(team.alice(), team.bob(), outsider), alice, bob, stranger);
      assertThat(alice.messages())
          .filteredOn(m -> m.contains("test.secret"))
          .containsExactly("{\"type\":\"test.secret\",\"data\":{\"n\":1}}");
      // パブリックでも、参加していなければ届かない（docs/test-plan.md 4.1 の2行目）
      assertThat(alice.messages()).noneMatch(m -> m.contains("test.open"));
      assertThat(bob.messages())
          .noneMatch(m -> m.contains("test.secret") || m.contains("test.open"));
      assertThat(stranger.messages())
          .noneMatch(m -> m.contains("test.secret") || m.contains("test.open"));
    }
  }

  @Test
  void AC_C_3_ワークスペースのメンバーでなくなった人には_会話の参加の行が残っていても届かない() throws Exception {
    Team team = team();
    try (StompTestClient owner = team.owner().connect(servers.first());
        StompTestClient alice = team.alice().connect(servers.second())) {
      // キックは参加の行も消すが、DM の行は残す（docs/database.md 4章）。ここでは、メンバーの行だけを消して確かめる
      servers
          .first()
          .bean(DSLContext.class)
          .execute(
              "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
              team.workspace(),
              team.alice().id());

      publisher().publishToConversation(team.secret(), "test.secret", Map.of());

      owner.awaitMessage("test.secret");
      probe(List.of(team.alice()), alice);
      assertThat(alice.messages()).noneMatch(m -> m.contains("test.secret"));
    }
  }

  @Test
  void AC_C_3_チャンネルから外したあとに出した知らせは_外された人に届かない() throws Exception {
    Team team = team();
    try (StompTestClient owner = team.owner().connect(servers.first());
        StompTestClient alice = team.alice().connect(servers.second())) {
      publisher().publishToConversation(team.secret(), "test.before", Map.of());
      alice.awaitMessage("test.before");

      assertThat(
              team.owner()
                  .browser()
                  .delete("/api/channels/" + team.secret() + "/members/" + team.alice().id())
                  .status())
          .isEqualTo(204);
      publisher().publishToConversation(team.secret(), "test.after", Map.of());

      owner.awaitMessage("test.after");
      probe(List.of(team.alice()), alice);
      assertThat(alice.messages()).noneMatch(m -> m.contains("test.after"));
    }
  }

  @Test
  void ワークスペースの知らせは_どちらのサーバーにつながったメンバーにも届き_メンバーでない人には届かない() throws Exception {
    Team team = team();
    Person outsider = signedUp();
    try (StompTestClient owner = team.owner().connect(servers.first());
        StompTestClient bob = team.bob().connect(servers.second());
        StompTestClient stranger = outsider.connect(servers.second())) {

      publisher().publishToWorkspace(team.workspace(), "test.workspace", Map.of("w", 1));

      owner.awaitMessage("test.workspace");
      bob.awaitMessage("test.workspace");
      probe(List.of(outsider), stranger);
      assertThat(stranger.messages()).noneMatch(m -> m.contains("test.workspace"));
    }
  }

  @Test
  void ない会話の知らせは_だれにも届かず_そのあとの知らせは届く() throws Exception {
    Team team = team();
    try (StompTestClient owner = team.owner().connect(servers.second())) {

      publisher().publishToConversation(Long.MAX_VALUE, "test.nowhere", Map.of());
      probe(List.of(team.owner()), owner);

      assertThat(owner.messages()).noneMatch(m -> m.contains("test.nowhere"));
    }
  }

  @Test
  void N_41_消えた通知が届かなかったログインも_確かめ直しで4401で閉じ_ほかの接続は残る() throws Exception {
    Team team = team();
    try (StompTestClient alice = team.alice().connect(servers.second());
        StompTestClient bob = team.bob().connect(servers.second())) {
      // ログインの状態の本体だけを消す。Spring Session は期限の印（expires）が消えたときだけ知らせるので、通知は出ない
      servers
          .first()
          .bean(StringRedisTemplate.class)
          .delete("chat:session:sessions:" + team.alice().sessionId());
      probe(List.of(team.alice()), alice);
      assertThat(alice.isOpen()).isTrue();

      servers.second().bean(LoginRecheck.class).run();

      assertThat(alice.awaitClose(Duration.ofSeconds(1)).getCode()).isEqualTo(4401);
      probe(List.of(team.bob()), bob);
      assertThat(bob.isOpen()).isTrue();
    }
  }
}
