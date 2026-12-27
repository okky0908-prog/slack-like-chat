package com.okimoto.chat.post;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.post.calc.PostRange;
import com.okimoto.chat.post.calc.PostRange.From;
import com.okimoto.chat.post.repository.PostRepository;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.stream.IntStream;
import java.util.stream.LongStream;
import org.jooq.DSLContext;
import org.jooq.ExecuteContext;
import org.jooq.ExecuteListener;
import org.jooq.impl.DefaultExecuteListenerProvider;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.JsonNode;

/** 投稿と、続きの取得（docs/api.md 2.4・3.1、docs/features.md F-30・F-39、docs/database.md 5章） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class PostApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final String PASSWORD = "correct horse";

  @LocalServerPort private int port;
  @Autowired private DSLContext db;

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "p" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", PASSWORD))
                .status())
        .isEqualTo(201);
    return browser;
  }

  private static long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  /** オーナーとメンバーのワークスペース。2人とも #general に参加している */
  private record Team(long workspace, long general, TestBrowser owner, TestBrowser member) {}

  private Team team() {
    TestBrowser owner = signedUp();
    TestBrowser member = signedUp();
    JsonNode created = owner.post("/api/workspaces", Map.of("name", "開発")).json();
    long workspace = created.get("id").asLong();
    TestWorkspaces.join(owner, workspace, member);
    return new Team(workspace, created.get("generalChannelId").asLong(), owner, member);
  }

  private static long createChannel(Team team, String name, boolean isPrivate) {
    Response response =
        team.owner()
            .post(
                "/api/workspaces/" + team.workspace() + "/channels",
                Map.of("name", name, "isPrivate", isPrivate));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("conversationId").asLong();
  }

  private static String path(long conversation) {
    return "/api/conversations/" + conversation + "/posts";
  }

  private static Response post(TestBrowser browser, long conversation, UUID id, String body) {
    return browser.post(path(conversation), Map.of("clientPostId", id.toString(), "body", body));
  }

  private static JsonNode posted(TestBrowser browser, long conversation, String body) {
    Response response = post(browser, conversation, UUID.randomUUID(), body);
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("post");
  }

  private static JsonNode list(TestBrowser browser, long conversation, String query) {
    Response response = browser.get(path(conversation) + query);
    assertThat(response.status()).isEqualTo(200);
    return response.json();
  }

  private static List<Long> seqs(JsonNode list) {
    List<Long> seqs = new ArrayList<>();
    list.get("posts").forEach(p -> seqs.add(p.get("seq").asLong()));
    return seqs;
  }

  private static List<String> bodies(JsonNode list) {
    List<String> bodies = new ArrayList<>();
    list.get("posts").forEach(p -> bodies.add(p.get("body").asString()));
    return bodies;
  }

  private static List<Long> range(long from, long to) {
    return LongStream.rangeClosed(from, to).boxed().toList();
  }

  private long lastSeq(long conversation) {
    return ((Number) db.fetchValue("SELECT last_seq FROM conversations WHERE id = ?", conversation))
        .longValue();
  }

  /** 1番から {@code count} 番までの投稿を、DB に直接足す */
  private void fill(long conversation, long author, int count) {
    db.execute(
        "INSERT INTO posts (conversation_id, author_id, client_post_id, body, seq, change_seq)"
            + " SELECT ?, ?, gen_random_uuid(), 'm' || n, n, n FROM generate_series(1, ?) n",
        conversation,
        author,
        count);
    db.execute("UPDATE conversations SET last_seq = ? WHERE id = ?", count, conversation);
  }

  private static void assertCode(Response response, int status, String code) {
    assertThat(response.status()).isEqualTo(status);
    assertThat(response.json().get("code").asString()).isEqualTo(code);
  }

  private static void assertFieldError(Response response, String field, String code) {
    assertCode(response, 400, "VALIDATION_ERROR");
    JsonNode errors = response.json().get("errors");
    assertThat(errors.size()).isEqualTo(1);
    assertThat(errors.get(0).get("field").asString()).isEqualTo(field);
    assertThat(errors.get(0).get("code").asString()).isEqualTo(code);
  }

  @Test
  void AC_F30_1_投稿すると_決まりの形で返り_一覧に出る() {
    Team team = team();
    long author = userId(team.member());

    Response response = post(team.member(), team.general(), UUID.randomUUID(), " **1行目**\n2行目 ");

    assertThat(response.status()).isEqualTo(201);
    JsonNode post = response.json().get("post");
    assertThat(post.get("conversationId").asLong()).isEqualTo(team.general());
    assertThat(post.get("authorId").asLong()).isEqualTo(author);
    assertThat(post.get("seq").asLong()).isEqualTo(1);
    assertThat(post.get("changeSeq").asLong()).isEqualTo(1);
    // 本文は書かれたまま返す（マークダウンは画面で表示する）
    assertThat(post.get("body").asString()).isEqualTo(" **1行目**\n2行目 ");
    assertThat(post.get("replyCount").asInt()).isZero();
    for (String empty : List.of("parentId", "lastReplyAt", "editedAt", "deletedAt")) {
      assertThat(post.has(empty)).as(empty).isTrue();
      assertThat(post.get(empty).isNull()).as(empty).isTrue();
    }
    assertThat(post.get("createdAt").asString()).endsWith("Z");
    assertThat(Duration.between(Instant.parse(post.get("createdAt").asString()), Instant.now()))
        .isLessThan(Duration.ofMinutes(5));
    JsonNode user = response.json().get("users").get(String.valueOf(author));
    assertThat(user.get("displayName").asString())
        .isEqualTo(team.member().get("/api/me").json().get("displayName").asString());
    assertThat(user.get("avatarUrl").isNull()).isTrue();
    assertThat(user.get("deleted").asBoolean()).isFalse();

    JsonNode list = list(team.owner(), team.general(), "");
    assertThat(list.get("posts").get(0)).isEqualTo(post);
    assertThat(list.get("users")).isEqualTo(response.json().get("users"));
    assertThat(list.get("lastSeq").asLong()).isEqualTo(1);
  }

  @Test
  void AC_F30_2_4000文字は送れ_空白だけと4001文字は送れない() {
    Team team = team();

    assertThat(posted(team.member(), team.general(), "😀".repeat(4000)).get("body").asString())
        .isEqualTo("😀".repeat(4000));
    assertFieldError(
        post(team.member(), team.general(), UUID.randomUUID(), "あ".repeat(4001)),
        "body",
        "TOO_LONG");
    assertFieldError(
        post(team.member(), team.general(), UUID.randomUUID(), " \n　"), "body", "REQUIRED");
    assertFieldError(
        post(team.member(), team.general(), UUID.randomUUID(), "a\0b"), "body", "INVALID_FORMAT");
    assertThat(lastSeq(team.general())).isEqualTo(1);
  }

  @Test
  void clientPostIdがなければ400_形が違えば本文を読めない400() {
    Team team = team();

    assertFieldError(
        team.member().post(path(team.general()), Map.of("body", "a")), "clientPostId", "REQUIRED");
    assertCode(
        team.member().post(path(team.general()), Map.of("clientPostId", "not-a-uuid", "body", "a")),
        400,
        "VALIDATION_ERROR");
  }

  @Test
  void AC_F30_4_同じclientPostIdで送り直すと_先にできた投稿を200で返し_1件だけになる() {
    Team team = team();
    UUID id = UUID.randomUUID();
    Response first = post(team.member(), team.general(), id, "はじめ");

    Response again = post(team.member(), team.general(), id, "はじめ");

    assertThat(again.status()).isEqualTo(200);
    assertThat(again.json()).isEqualTo(first.json());
    assertThat(bodies(list(team.member(), team.general(), ""))).containsExactly("はじめ");
    // 取り消した分の番号は進まない（進むと、画面が抜けたと見て差分を取りに来る）
    assertThat(lastSeq(team.general())).isEqualTo(1);
    // 別の人が同じ ID を使っても、別の投稿になる
    assertThat(post(team.owner(), team.general(), id, "別の人").status()).isEqualTo(201);
  }

  @Test
  void AC_F30_4_同じclientPostIdを同時に送っても_1件だけになる() {
    Team team = team();
    UUID id = UUID.randomUUID();

    List<CompletableFuture<Response>> sending =
        IntStream.range(0, 8)
            .mapToObj(i ->
                CompletableFuture.supplyAsync(() -> post(team.member(), team.general(), id, "はじめ")))
            .toList();

    List<Integer> statuses = sending.stream().map(f -> f.join().status()).sorted().toList();
    assertThat(statuses).containsExactly(200, 200, 200, 200, 200, 200, 200, 201);
    assertThat(seqs(list(team.member(), team.general(), ""))).containsExactly(1L);
    assertThat(lastSeq(team.general())).isEqualTo(1);
  }

  @Test
  void 別の会話で使ったclientPostIdは_409で断り_その投稿を返さない() {
    Team team = team();
    long dev = createChannel(team, "dev", false);
    UUID id = UUID.randomUUID();
    assertThat(post(team.owner(), dev, id, "dev の投稿").status()).isEqualTo(201);

    assertCode(post(team.owner(), team.general(), id, "general の投稿"), 409, "CONFLICT");

    assertThat(lastSeq(team.general())).isZero();
  }

  @Test
  void AC_F30_5_2人が同時に投稿しても_番号は抜けも重複もなく_全員に同じ順で出る() {
    Team team = team();

    List<CompletableFuture<Void>> sending =
        IntStream.range(0, 8)
            .mapToObj(i ->
                CompletableFuture.runAsync(() -> {
                  for (int n = 0; n < 5; n++) {
                    posted(i % 2 == 0 ? team.owner() : team.member(), team.general(), i + "-" + n);
                  }
                }))
            .toList();
    sending.forEach(CompletableFuture::join);

    JsonNode seenByOwner = list(team.owner(), team.general(), "");
    assertThat(seqs(seenByOwner)).isEqualTo(range(1, 40));
    JsonNode seenByMember = list(team.member(), team.general(), "");
    assertThat(seenByMember.get("posts")).isEqualTo(seenByOwner.get("posts"));
    assertThat(seenByMember.get("users")).isEqualTo(seenByOwner.get("users"));
    assertThat(lastSeq(team.general())).isEqualTo(40);
    // 日時も、番号の順から戻らない（ロックを待っても、書いた時刻を入れる）
    List<Instant> times = new ArrayList<>();
    seenByOwner.get("posts").forEach(p -> times.add(Instant.parse(p.get("createdAt").asString())));
    assertThat(times).isSorted();
    // 会話の最後の投稿の日時も、前に戻らない（最後の投稿の番号を振ったときの時刻になる）
    OffsetDateTime lastPostAt =
        (OffsetDateTime)
            db.fetchValue("SELECT last_post_at FROM conversations WHERE id = ?", team.general());
    assertThat(lastPostAt.toInstant()).isBetween(times.get(38), times.get(39));
  }

  @Test
  void AC_F39_1_最新の50件が古い順に出て_上へ進むと最初の投稿まで抜けも重複もない() {
    Team team = team();
    fill(team.general(), userId(team.owner()), 120);

    JsonNode latest = list(team.member(), team.general(), "");
    assertThat(seqs(latest)).isEqualTo(range(71, 120));
    assertThat(latest.get("lastSeq").asLong()).isEqualTo(120);
    assertThat(latest.get("hasBefore").asBoolean()).isTrue();
    assertThat(latest.get("hasAfter").asBoolean()).isFalse();

    JsonNode second = list(team.member(), team.general(), "?before=71");
    assertThat(seqs(second)).isEqualTo(range(21, 70));
    assertThat(second.get("hasBefore").asBoolean()).isTrue();
    assertThat(second.get("hasAfter").asBoolean()).isTrue();

    JsonNode first = list(team.member(), team.general(), "?before=21");
    assertThat(seqs(first)).isEqualTo(range(1, 20));
    assertThat(first.get("hasBefore").asBoolean()).isFalse();
  }

  @Test
  void AC_F39_1_ちょうど50件なら_続きはない() {
    Team team = team();
    fill(team.general(), userId(team.owner()), 50);

    JsonNode latest = list(team.member(), team.general(), "");
    assertThat(seqs(latest)).isEqualTo(range(1, 50));
    assertThat(latest.get("hasBefore").asBoolean()).isFalse();
    JsonNode after = list(team.member(), team.general(), "?after=0");
    assertThat(seqs(after)).isEqualTo(range(1, 50));
    assertThat(after.get("hasBefore").asBoolean()).isFalse();
    assertThat(after.get("hasAfter").asBoolean()).isFalse();
  }

  @Test
  void AC_F39_3_古い投稿を開くと前後が出て_上にも下にも読み進められる() {
    Team team = team();
    fill(team.general(), userId(team.owner()), 120);

    JsonNode around = list(team.member(), team.general(), "?around=60");
    assertThat(seqs(around)).isEqualTo(range(36, 85));
    assertThat(around.get("hasBefore").asBoolean()).isTrue();
    assertThat(around.get("hasAfter").asBoolean()).isTrue();

    JsonNode below = list(team.member(), team.general(), "?after=85");
    assertThat(seqs(below)).isEqualTo(range(86, 120));
    assertThat(below.get("hasBefore").asBoolean()).isTrue();
    assertThat(below.get("hasAfter").asBoolean()).isFalse();
    assertThat(seqs(list(team.member(), team.general(), "?before=36"))).isEqualTo(range(1, 35));

    // 端の投稿を開いたときは、ある分だけ
    JsonNode top = list(team.member(), team.general(), "?around=1");
    assertThat(seqs(top)).isEqualTo(range(1, 26));
    assertThat(top.get("hasBefore").asBoolean()).isFalse();
    JsonNode bottom = list(team.member(), team.general(), "?around=120");
    assertThat(seqs(bottom)).isEqualTo(range(96, 120));
    assertThat(bottom.get("hasAfter").asBoolean()).isFalse();
  }

  @Test
  void 投稿がなければ_空の一覧と0番() {
    Team team = team();

    JsonNode empty = list(team.member(), team.general(), "");

    assertThat(empty.get("posts").isEmpty()).isTrue();
    assertThat(empty.get("users").isEmpty()).isTrue();
    assertThat(empty.get("lastSeq").asLong()).isZero();
    assertThat(empty.get("hasBefore").asBoolean()).isFalse();
  }

  @Test
  void 本体の一覧に_返信と_返信のない消えた投稿は出ず_返信のある消えた投稿は本文なしで出る() {
    // 返信・削除の API は、あとの PR で作る。ここでは行を直接変える
    Team team = team();
    fill(team.general(), userId(team.owner()), 5);
    db.execute(
        "UPDATE posts SET parent_id = (SELECT id FROM posts WHERE conversation_id = ? AND seq = 1)"
            + " WHERE conversation_id = ? AND seq = 2",
        team.general(),
        team.general());
    db.execute(
        "UPDATE posts SET body = NULL, deleted_at = now(), reply_count = CASE seq WHEN 1 THEN 1"
            + " ELSE 0 END WHERE conversation_id = ? AND seq IN (1, 3)",
        team.general());

    JsonNode list = list(team.member(), team.general(), "");

    assertThat(seqs(list)).containsExactly(1L, 4L, 5L);
    assertThat(list.get("posts").get(0).get("body").isNull()).isTrue();
    assertThat(list.get("posts").get(0).get("deletedAt").isNull()).isFalse();
  }

  @ParameterizedTest
  @ValueSource(strings = {"?before=1&after=1", "?after=1&around=1", "?before=1&around=1"})
  void 基準の番号を2つ以上送ると_400(String query) {
    Team team = team();

    assertCode(team.member().get(path(team.general()) + query), 400, "VALIDATION_ERROR");
  }

  @Test
  void 基準の番号が数字でなければ_400() {
    Team team = team();

    assertFieldError(
        team.member().get(path(team.general()) + "?before=abc"), "before", "INVALID_FORMAT");
  }

  private static Response changes(TestBrowser browser, long conversation, long since) {
    return browser.get("/api/conversations/" + conversation + "/changes?since=" + since);
  }

  /** 取得も投稿も、ない会話と同じ 404 になる（応答の違いは requestId だけ） */
  private static void assertInvisible(TestBrowser browser, long conversation) {
    long missing = Long.MAX_VALUE;
    Response read = browser.get(path(conversation));
    Response written = post(browser, conversation, UUID.randomUUID(), "見えないはず");
    assertCode(read, 404, "NOT_FOUND");
    assertCode(written, 404, "NOT_FOUND");
    assertThat(withoutRequestId(read)).isEqualTo(withoutRequestId(browser.get(path(missing))));
    Response changes = changes(browser, conversation, 0);
    assertCode(changes, 404, "NOT_FOUND");
    assertThat(withoutRequestId(changes)).isEqualTo(withoutRequestId(changes(browser, missing, 0)));
    assertThat(withoutRequestId(written))
        .isEqualTo(withoutRequestId(post(browser, missing, UUID.randomUUID(), "見えないはず")));
  }

  private static Map<String, String> withoutRequestId(Response response) {
    Map<String, String> fields = new TreeMap<>();
    response.json().properties().forEach(e -> fields.put(e.getKey(), e.getValue().toString()));
    fields.remove("requestId");
    // どの URL を開いたかは、違って当たり前
    fields.remove("instance");
    return fields;
  }

  @Test
  void AC_C_2_参加していないチャンネルは_パブリックもプライベートも_ないものと同じ404() {
    Team team = team();
    TestBrowser stranger = signedUp();
    long open = createChannel(team, "open", false);
    long secret = createChannel(team, "secret", true);
    posted(team.owner(), open, "o");
    posted(team.owner(), secret, "s");

    assertInvisible(team.member(), open);
    assertInvisible(team.member(), secret);
    assertInvisible(stranger, team.general());
    assertThat(lastSeq(open)).isEqualTo(1);
    assertThat(lastSeq(secret)).isEqualTo(1);
    assertThat(lastSeq(team.general())).isZero();
  }

  @Test
  void AC_C_2_ワークスペースのメンバーでなくなった人は_会話の参加の行が残っていても404() {
    Team team = team();
    db.execute(
        "DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        team.workspace(),
        userId(team.member()));

    assertInvisible(team.member(), team.general());
  }

  @Test
  void AC_C_2_DMは_2人だけが読み書きでき_オーナーにも404() {
    Team team = team();
    TestBrowser partner = signedUp();
    TestWorkspaces.join(team.owner(), team.workspace(), partner);
    long dm = TestWorkspaces.openDm(team.member(), team.workspace(), partner);

    posted(team.member(), dm, "2人だけの話");

    assertThat(bodies(list(partner, dm, ""))).containsExactly("2人だけの話");
    assertInvisible(team.owner(), dm);
    // DM の並べ替えに使う、最後の投稿の日時も進む（docs/database.md 5章）
    assertThat(db.fetchValue("SELECT last_post_at FROM conversations WHERE id = ?", dm))
        .isNotNull();
  }

  @Test
  void AC_F22_2_パブリックに参加すると_過去の投稿を読めて投稿できる() {
    Team team = team();
    long open = createChannel(team, "open", false);
    posted(team.owner(), open, "参加する前の投稿");
    assertInvisible(team.member(), open);

    assertThat(team.member().post("/api/channels/" + open + "/join").status()).isEqualTo(204);
    posted(team.member(), open, "参加しました");

    assertThat(bodies(list(team.member(), open, ""))).containsExactly("参加する前の投稿", "参加しました");
  }

  @Test
  void AC_F23_1_招待された人は_過去の投稿も読める() {
    Team team = team();
    long secret = createChannel(team, "secret", true);
    posted(team.owner(), secret, "招待する前の投稿");

    assertThat(
            team.owner()
                .post(
                    "/api/channels/" + secret + "/members",
                    Map.of("userIds", List.of(userId(team.member()))))
                .status())
        .isEqualTo(204);

    assertThat(bodies(list(team.member(), secret, ""))).containsExactly("招待する前の投稿");
  }

  @Test
  void AC_F15_5_キックされた人の投稿は_ほかの人にはそのまま見える() {
    Team team = team();
    long member = userId(team.member());
    String name = team.member().get("/api/me").json().get("displayName").asString();
    posted(team.member(), team.general(), "残る投稿");

    assertThat(
            team.owner()
                .delete("/api/workspaces/" + team.workspace() + "/members/" + member)
                .status())
        .isEqualTo(204);

    JsonNode list = list(team.owner(), team.general(), "");
    assertThat(bodies(list)).containsExactly("残る投稿");
    assertThat(list.get("users").get(String.valueOf(member)).get("displayName").asString())
        .isEqualTo(name);
    assertInvisible(team.member(), team.general());
  }

  @Test
  void AC_F04_5_退会した人の投稿は_退会したユーザーの名前で残る() {
    Team team = team();
    long member = userId(team.member());
    posted(team.member(), team.general(), "残る投稿");
    list(team.owner(), team.general(), "");

    assertThat(team.member().post("/api/me/withdrawal", Map.of("password", PASSWORD)).status())
        .isEqualTo(204);

    JsonNode list = list(team.owner(), team.general(), "");
    assertThat(bodies(list)).containsExactly("残る投稿");
    JsonNode user = list.get("users").get(String.valueOf(member));
    assertThat(user.get("displayName").asString()).isEqualTo("退会したユーザー");
    assertThat(user.get("deleted").asBoolean()).isTrue();
  }

  @Test
  void チャンネルを消すと_投稿も消える() {
    Team team = team();
    long dev = createChannel(team, "dev", false);
    posted(team.owner(), dev, "消える投稿");

    assertThat(team.owner().delete("/api/channels/" + dev).status()).isEqualTo(204);

    assertThat(
            ((Number) db.fetchValue("SELECT count(*) FROM posts WHERE conversation_id = ?", dev))
                .longValue())
        .isZero();
  }

  @Test
  void チャンネルから外されるのと同時に投稿しても_外すほうが先に確定すれば投稿できない() throws Exception {
    // 外す操作と同じく、会話の行を押さえて参加の行を消す接続を、別のスレッドで開いておく
    Team team = team();
    long member = userId(team.member());
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> removing =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", team.general());
              tx.execute(
                  "DELETE FROM conversation_members WHERE conversation_id = ? AND user_id" + " = ?",
                  team.general(),
                  member);
              locked.countDown();
              release.await();
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> posting =
        CompletableFuture.supplyAsync(
            () -> post(team.member(), team.general(), UUID.randomUUID(), "間に合わない"));
    awaitLockWait("%conversations%");
    release.countDown();

    removing.get(10, TimeUnit.SECONDS);
    assertCode(posting.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(lastSeq(team.general())).isZero();
  }

  @Test
  void 退会と同時に投稿しても_互いに待ち合わず_退会が先なら投稿できない() throws Exception {
    // 退会と同じ順（人の行 → 会話の行）で押さえる接続を、別のスレッドで開いておく
    Team team = team();
    long member = userId(team.member());
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch release = new CountDownLatch(1);
    CompletableFuture<Void> withdrawing =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM users WHERE id = ? FOR UPDATE", member);
              locked.countDown();
              release.await();
              tx.execute("DELETE FROM workspace_members WHERE user_id = ?", member);
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", team.general());
              tx.execute("DELETE FROM conversation_members WHERE user_id = ?", member);
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();

    CompletableFuture<Response> posting =
        CompletableFuture.supplyAsync(
            () -> post(team.member(), team.general(), UUID.randomUUID(), "間に合わない"));
    awaitLockWait("%");
    release.countDown();

    withdrawing.get(10, TimeUnit.SECONDS);
    assertCode(posting.get(10, TimeUnit.SECONDS), 404, "NOT_FOUND");
    assertThat(lastSeq(team.general())).isZero();
  }

  @Test
  void 一覧のSQLの数は_投稿の件数を変えても同じ() {
    Team team = team();
    long viewer = userId(team.member());
    AtomicInteger queries = new AtomicInteger();
    ExecuteListener counter =
        new ExecuteListener() {
          @Override
          public void executeStart(ExecuteContext context) {
            queries.incrementAndGet();
          }
        };
    PostRepository posts =
        new PostRepository(
            db.configuration().derive(new DefaultExecuteListenerProvider(counter)).dsl());
    PostRange latest = new PostRange(From.LATEST, 0);

    fill(team.general(), viewer, 1);
    assertThat(posts.page(team.general(), viewer, latest, 50).orElseThrow().posts()).hasSize(1);
    int one = queries.getAndSet(0);
    db.execute("DELETE FROM posts WHERE conversation_id = ?", team.general());
    fill(team.general(), viewer, 50);
    assertThat(posts.page(team.general(), viewer, latest, 50).orElseThrow().posts()).hasSize(50);

    assertThat(queries.get()).isEqualTo(one).isPositive();
  }

  @Test
  void 一覧を読む間に投稿が入っても_一覧にない投稿を_反映済みの番号に含めない() {
    // 2つ目からの SQL の直前に毎回、別の接続で投稿を1件入れる。含めてしまうと、画面はその投稿の抜けに気づけない（docs/api.md 5章）
    Team team = team();
    long viewer = userId(team.member());
    fill(team.general(), viewer, 1);
    AtomicInteger queries = new AtomicInteger();
    ExecuteListener interrupting =
        new ExecuteListener() {
          @Override
          public void executeStart(ExecuteContext context) {
            if (queries.incrementAndGet() > 1) {
              posted(team.owner(), team.general(), "間に入った投稿");
            }
          }
        };
    PostRepository posts =
        new PostRepository(
            db.configuration().derive(new DefaultExecuteListenerProvider(interrupting)).dsl());

    var page = posts.page(team.general(), viewer, new PostRange(From.LATEST, 0), 50).orElseThrow();

    assertThat(lastSeq(team.general())).isGreaterThan(1);
    assertThat(page.posts().getLast().seq()).isGreaterThanOrEqualTo(page.lastSeq());
  }

  @Test
  void AC_F40_1_差分を読む間に投稿が入っても_差分にない投稿を_反映済みの番号に含めない() {
    Team team = team();
    long viewer = userId(team.member());
    fill(team.general(), viewer, 1);
    AtomicInteger queries = new AtomicInteger();
    ExecuteListener interrupting =
        new ExecuteListener() {
          @Override
          public void executeStart(ExecuteContext context) {
            if (queries.incrementAndGet() > 1) {
              posted(team.owner(), team.general(), "間に入った投稿");
            }
          }
        };
    PostRepository posts =
        new PostRepository(
            db.configuration().derive(new DefaultExecuteListenerProvider(interrupting)).dsl());

    var changes = posts.changes(team.general(), viewer, 0, 200).orElseThrow();

    assertThat(lastSeq(team.general())).isGreaterThan(1);
    assertThat(changes.posts().getLast().changeSeq()).isGreaterThanOrEqualTo(changes.lastSeq());
  }

  @Test
  void AC_F40_1_差分は200件まで返し_201件なら_多すぎることだけを返す() {
    Team team = team();
    fill(team.general(), userId(team.owner()), 201);

    JsonNode fits = changes(team.member(), team.general(), 1).json();
    assertThat(fits.get("tooMany").asBoolean()).isFalse();
    assertThat(seqs(fits)).isEqualTo(range(2, 201));
    assertThat(fits.get("lastSeq").asLong()).isEqualTo(201);

    JsonNode tooMany = changes(team.member(), team.general(), 0).json();
    assertThat(tooMany.get("tooMany").asBoolean()).isTrue();
    assertThat(tooMany.get("posts").isEmpty()).isTrue();
    assertThat(tooMany.get("users").isEmpty()).isTrue();
  }

  @ParameterizedTest
  @ValueSource(strings = {"", "?since=", "?since=abc"})
  void 差分の起点の番号がない_数字でないときは_400(String query) {
    Team team = team();

    Response response =
        team.member().get("/api/conversations/" + team.general() + "/changes" + query);

    assertThat(response.status()).isEqualTo(400);
  }

  @Test
  void AC_C_1_ログインしていなければ401_CSRFの値がなければ403() {
    Team team = team();
    TestBrowser anonymous = new TestBrowser(port);

    assertCode(anonymous.get(path(team.general())), 401, "UNAUTHENTICATED");
    assertCode(changes(anonymous, team.general(), 0), 401, "UNAUTHENTICATED");
    assertCode(post(anonymous, team.general(), UUID.randomUUID(), "a"), 401, "UNAUTHENTICATED");
    assertCode(
        team.member()
            .postWithoutCsrf(
                path(team.general()),
                Map.of("clientPostId", UUID.randomUUID().toString(), "body", "a")),
        403,
        "CSRF");
  }

  /** ほかの接続が、{@code pattern} に合う SQL で行のロックを待つまで待つ */
  private void awaitLockWait(String pattern) {
    await()
        .atMost(Duration.ofSeconds(10))
        .until(() ->
            ((Number)
                        db.fetchValue(
                            "SELECT count(*) FROM pg_stat_activity"
                                + " WHERE wait_event_type = 'Lock' AND query LIKE ?",
                            pattern))
                    .longValue()
                > 0);
  }
}
