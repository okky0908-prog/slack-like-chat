package com.okimoto.chat.attachment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

import com.okimoto.chat.attachment.service.AttachmentService;
import com.okimoto.chat.common.repository.FileStorage;
import com.okimoto.chat.common.service.FileDeletions;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import software.amazon.awssdk.services.s3.model.S3Exception;
import tools.jackson.databind.JsonNode;

/** 添付（docs/api.md 2.5、docs/features.md F-35）を、本物の DB・LocalStack で確かめる */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class AttachmentApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3};

  @LocalServerPort private int port;
  @Autowired private DSLContext db;
  @Autowired private FileDeletions fileDeletions;
  @Autowired private AttachmentService attachments;
  @Autowired private FileStorage storage;

  private final HttpClient http = HttpClient.newHttpClient();

  private record Person(TestBrowser browser, long id) {}

  private Person signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "f" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    assertThat(
            browser
                .post("/api/auth/signup", Map.of("username", username, "password", "correct horse"))
                .status())
        .isEqualTo(201);
    return new Person(browser, browser.get("/api/me").json().get("id").asLong());
  }

  /** 3人のワークスペース。全員が #general に、オーナーとアリスだけが dev に参加している */
  private record Team(
      long workspace, long general, long dev, Person owner, Person alice, Person bob) {}

  private Team team() {
    Person owner = signedUp();
    Person alice = signedUp();
    Person bob = signedUp();
    JsonNode created = owner.browser().post("/api/workspaces", Map.of("name", "開発")).json();
    long workspace = created.get("id").asLong();
    TestWorkspaces.join(owner.browser(), workspace, alice.browser());
    TestWorkspaces.join(owner.browser(), workspace, bob.browser());
    long dev =
        owner
            .browser()
            .post("/api/workspaces/" + workspace + "/channels", Map.of("name", "dev"))
            .json()
            .get("conversationId")
            .asLong();
    alice.browser().post("/api/channels/" + dev + "/join");
    return new Team(workspace, created.get("generalChannelId").asLong(), dev, owner, alice, bob);
  }

  private static Response issue(
      Person person, long conversation, String name, String type, long size) {
    return person
        .browser()
        .post(
            "/api/conversations/" + conversation + "/attachments",
            Map.of(
                "fileName",
                name,
                "contentType",
                type,
                "byteSize",
                size,
                "width",
                80,
                "height",
                60));
  }

  private int put(String url, String type, byte[] content) {
    try {
      return http.send(
              HttpRequest.newBuilder(URI.create(url))
                  .header("Content-Type", type)
                  .PUT(HttpRequest.BodyPublishers.ofByteArray(content))
                  .build(),
              HttpResponse.BodyHandlers.discarding())
          .statusCode();
    } catch (IOException | InterruptedException e) {
      throw new IllegalStateException(e);
    }
  }

  private HttpResponse<byte[]> fetch(String url) {
    try {
      return http.send(
          HttpRequest.newBuilder(URI.create(url)).build(), HttpResponse.BodyHandlers.ofByteArray());
    } catch (IOException | InterruptedException e) {
      throw new IllegalStateException(e);
    }
  }

  private static Response complete(Person person, long id) {
    return person.browser().post("/api/attachments/" + id + "/completion");
  }

  /** 送って確かめ終えた、まだ投稿していない添付 */
  private long uploaded(Person person, long conversation) {
    JsonNode issued = issue(person, conversation, "図.png", "image/png", PNG.length).json();
    assertThat(put(issued.get("uploadUrl").asString(), "image/png", PNG)).isEqualTo(200);
    long id = issued.get("id").asLong();
    assertThat(complete(person, id).status()).isEqualTo(200);
    return id;
  }

  private static Map<String, Object> newPost(String body, Long... attachmentIds) {
    Map<String, Object> sent = new HashMap<>();
    sent.put("clientPostId", UUID.randomUUID().toString());
    sent.put("body", body);
    sent.put("attachmentIds", List.of(attachmentIds));
    return sent;
  }

  private static Response send(Person person, long conversation, Map<String, ?> post) {
    return person.browser().post("/api/conversations/" + conversation + "/posts", post);
  }

  private static JsonNode posted(Person person, long conversation, String body, Long... ids) {
    Response response = send(person, conversation, newPost(body, ids));
    assertThat(response.status()).isEqualTo(201);
    return response.json().get("post");
  }

  private static Response file(Person person, long id) {
    return person.browser().get("/api/attachments/" + id + "/file");
  }

  private static String link(Person person, long id) {
    Response response = file(person, id);
    assertThat(response.status()).isEqualTo(302);
    return response.header("Location");
  }

  private static void assertInvalid(Response response, String field, String code) {
    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"" + field + "\",\"code\":\"" + code + "\"}]");
  }

  /** 確かめる前のファイルの置き場所 */
  private static String uploadKey(JsonNode issued) {
    String path = URI.create(issued.get("uploadUrl").asString()).getPath();
    return path.substring(path.indexOf("uploads/"));
  }

  /** 予定表をすべて片付ける（ほかのテストの分も混ざる） */
  private void cleanUp() {
    while (fileDeletions.runOnce() > 0) {}
  }

  @Test
  void AC_F35_1_画像を付けて本文なしで投稿でき_ほかの参加者が同じファイルを読める() {
    Team team = team();
    long id = uploaded(team.alice(), team.general());

    JsonNode post = posted(team.alice(), team.general(), "", id);

    assertThat(post.get("attachments").toString())
        .isEqualTo(
            "[{\"id\":%d,\"kind\":\"image\",\"fileName\":\"図.png\",\"byteSize\":%d,\"width\":80,\"height\":60}]"
                .formatted(id, PNG.length));
    JsonNode seen =
        team.bob().browser().get("/api/conversations/" + team.general() + "/posts").json();
    assertThat(seen.get("posts").get(0)).isEqualTo(post);
    Response redirect = file(team.bob(), id);
    assertThat(redirect.status()).isEqualTo(302);
    assertThat(redirect.header("Cache-Control")).contains("private").contains("max-age=600");
    // AC-F35-4：発行された URL は15分で切れる
    assertThat(redirect.header("Location")).contains("X-Amz-Expires=900");
    HttpResponse<byte[]> read = fetch(redirect.header("Location"));
    assertThat(read.body()).isEqualTo(PNG);
    assertThat(read.headers().firstValue("Content-Type")).contains("image/png");
  }

  @Test
  void AC_F35_2_4件は選んだ順に付き_5件と_同じものを2回は_送れない() {
    Team team = team();
    Long[] ids = new Long[4];
    for (int i = 3; i >= 0; i--) {
      ids[i] = uploaded(team.alice(), team.general());
    }

    assertInvalid(
        send(team.alice(), team.general(), newPost("a", 1L, 2L, 3L, 4L, 5L)),
        "attachmentIds",
        "TOO_MANY");
    assertInvalid(
        send(team.alice(), team.general(), newPost("a", ids[0], ids[0])),
        "attachmentIds",
        "INVALID");

    JsonNode attachments = posted(team.alice(), team.general(), "a", ids).get("attachments");
    assertThat(attachments.valueStream().map(a -> a.get("id").asLong()).toList())
        .containsExactly(ids);
  }

  @Test
  void AC_F35_2_使えない形式と大きすぎるファイルには_送る先を発行しない() {
    Team team = team();

    assertInvalid(
        issue(team.alice(), team.general(), "a.svg", "image/svg+xml", 10),
        "contentType",
        "UNSUPPORTED_TYPE");
    assertInvalid(
        issue(team.alice(), team.general(), "a.png", "image/png", 10L * 1024 * 1024 + 1),
        "byteSize",
        "TOO_LARGE");
    // 送る先の URL は、申告した大きさと形式でしか使えない
    String url =
        issue(team.alice(), team.general(), "a.mp4", "video/mp4", 100L * 1024 * 1024)
            .json()
            .get("uploadUrl")
            .asString();
    assertThat(url)
        .contains("X-Amz-SignedHeaders=content-length%3Bcontent-type%3Bhost")
        .contains("X-Amz-Expires=900");
  }

  @Test
  void AC_F35_3_中身が違う形式や_申告と違う大きさや_送っていないファイルは_付けられず_消える() {
    Team team = team();
    JsonNode fake = issue(team.alice(), team.general(), "a.png", "image/png", 6).json();
    put(fake.get("uploadUrl").asString(), "image/png", "<html>".getBytes(StandardCharsets.UTF_8));
    long fakeId = fake.get("id").asLong();
    assertInvalid(
        send(team.alice(), team.general(), newPost("a", fakeId)), "attachmentIds", "INVALID");
    assertInvalid(complete(team.alice(), fakeId), "file", "UNSUPPORTED_TYPE");

    JsonNode other = issue(team.alice(), team.general(), "a.png", "image/png", 999).json();
    put(other.get("uploadUrl").asString(), "image/png", PNG);
    assertInvalid(complete(team.alice(), other.get("id").asLong()), "file", "SIZE_MISMATCH");

    JsonNode nothing = issue(team.alice(), team.general(), "a.png", "image/png", 999).json();
    assertInvalid(complete(team.alice(), nothing.get("id").asLong()), "file", "SIZE_MISMATCH");

    assertThat(complete(team.alice(), fakeId).status()).isEqualTo(404);
    assertThat(storage.head(uploadKey(fake), 1)).isPresent();
    cleanUp();
    assertThat(storage.head(uploadKey(fake), 1)).isEmpty();
    assertThat(
            db.fetchValue(
                "SELECT count(*) FROM attachments WHERE conversation_id = ?", team.general()))
        .isEqualTo(0L);
  }

  @Test
  void AC_F35_3_確かめたあとに_同じ送る先へ別の中身を送っても_変わらない() {
    Team team = team();
    JsonNode issued = issue(team.alice(), team.general(), "a.png", "image/png", PNG.length).json();
    String url = issued.get("uploadUrl").asString();
    long id = issued.get("id").asLong();
    put(url, "image/png", PNG);
    assertThat(complete(team.alice(), id).status()).isEqualTo(200);

    put(url, "image/png", Arrays.copyOf("<script>".getBytes(), PNG.length));
    // 応答を受け取れずに、もう一度確かめても同じ
    assertThat(complete(team.alice(), id).status()).isEqualTo(200);
    posted(team.alice(), team.general(), "a", id);

    assertThat(fetch(link(team.bob(), id)).body()).isEqualTo(PNG);
  }

  @Test
  void AC_F35_3_確かめてから写すまでの間に中身が変わったら_写さない() {
    String from = "uploads/" + UUID.randomUUID();
    String to = from.replace("uploads/", "files/");
    storage.put(from, PNG, "image/png");
    String checked = storage.head(from, 8).orElseThrow().etag();
    storage.put(from, "<script>".getBytes(StandardCharsets.UTF_8), "image/png");

    assertThatThrownBy(() -> storage.copy(from, checked, to, "image/png"))
        .isInstanceOf(S3Exception.class);

    assertThat(storage.head(to, 1)).isEmpty();
  }

  @Test
  void AC_F35_4_AC_C_2_AC_F15_2_参加していない人と外された人は_送れず_見られない() {
    Team team = team();
    Person stranger = signedUp();
    assertThat(issue(team.bob(), team.dev(), "a.png", "image/png", 9).status()).isEqualTo(404);
    assertThat(issue(stranger, team.dev(), "a.png", "image/png", 9).status()).isEqualTo(404);

    long id = uploaded(team.alice(), team.dev());
    // 投稿する前は、送った人だけ
    assertThat(file(team.owner(), id).status()).isEqualTo(404);
    assertThat(file(team.alice(), id).status()).isEqualTo(302);

    posted(team.alice(), team.dev(), "a", id);
    assertThat(file(team.owner(), id).status()).isEqualTo(302);
    assertThat(file(team.bob(), id).status()).isEqualTo(404);
    assertThat(file(stranger, id).status()).isEqualTo(404);
    assertThat(new TestBrowser(port).get("/api/attachments/" + id + "/file").status())
        .isEqualTo(401);

    long pending = uploaded(team.alice(), team.dev());
    assertThat(
            team.owner()
                .browser()
                .delete("/api/workspaces/" + team.workspace() + "/members/" + team.alice().id())
                .status())
        .isEqualTo(204);
    assertThat(file(team.alice(), id).status()).isEqualTo(404);
    assertThat(file(team.alice(), pending).status()).isEqualTo(404);
    assertThat(complete(team.alice(), pending).status()).isEqualTo(404);
  }

  @Test
  void AC_F35_6_ほかの人のもの_ほかの会話のもの_使ったものは_付けられない() {
    Team team = team();
    long alices = uploaded(team.alice(), team.general());
    long inDev = uploaded(team.alice(), team.dev());

    assertInvalid(
        send(team.bob(), team.general(), newPost("a", alices)), "attachmentIds", "INVALID");
    assertThat(complete(team.bob(), alices).status()).isEqualTo(404);
    assertThat(team.bob().browser().delete("/api/attachments/" + alices).status()).isEqualTo(404);
    assertInvalid(
        send(team.alice(), team.general(), newPost("a", inDev)), "attachmentIds", "INVALID");

    Map<String, Object> post = newPost("a", alices);
    JsonNode first = send(team.alice(), team.general(), post).json().get("post");
    assertInvalid(
        send(team.alice(), team.general(), newPost("a", alices)), "attachmentIds", "INVALID");
    // 送り直しは、先にできた投稿が返る
    Response again = send(team.alice(), team.general(), post);
    assertThat(again.status()).isEqualTo(200);
    assertThat(again.json().get("post")).isEqualTo(first);
    // 付けられなかった投稿は残らず、番号も進まない
    assertThat(
            team.bob()
                .browser()
                .get("/api/conversations/" + team.general() + "/posts")
                .json()
                .get("lastSeq")
                .asLong())
        .isEqualTo(1);
  }

  @Test
  void 投稿する前に取り消すと_消える_投稿したものは取り消せない() {
    Team team = team();
    long id = uploaded(team.alice(), team.general());
    String url = link(team.alice(), id);

    assertThat(team.alice().browser().delete("/api/attachments/" + id).status()).isEqualTo(204);

    assertThat(file(team.alice(), id).status()).isEqualTo(404);
    assertThat(team.alice().browser().delete("/api/attachments/" + id).status()).isEqualTo(404);
    cleanUp();
    assertThat(fetch(url).statusCode()).isEqualTo(404);

    long used = uploaded(team.alice(), team.general());
    posted(team.alice(), team.general(), "a", used);
    assertThat(team.alice().browser().delete("/api/attachments/" + used).status()).isEqualTo(404);
    assertThat(file(team.alice(), used).status()).isEqualTo(302);
  }

  @Test
  void AC_F32_2_AC_F33_3_返信にも付けられ_投稿を消すと_ファイルも残らない() {
    Team team = team();
    long root = posted(team.alice(), team.general(), "a").get("id").asLong();
    long id = uploaded(team.bob(), team.general());
    Map<String, Object> reply = newPost("", id);
    reply.put("parentId", root);
    long replyId = send(team.bob(), team.general(), reply).json().get("post").get("id").asLong();
    String url = link(team.alice(), id);
    assertThat(fetch(url).statusCode()).isEqualTo(200);

    JsonNode deleted = team.bob().browser().delete("/api/posts/" + replyId).json().get("post");

    assertThat(deleted.get("attachments").isEmpty()).isTrue();
    assertThat(file(team.alice(), id).status()).isEqualTo(404);
    cleanUp();
    assertThat(fetch(url).statusCode()).isEqualTo(404);
  }

  @Test
  void AC_F21_1_AC_F21_2_AC_F16_2_チャンネルとワークスペースを消すと_ファイルも残らない() {
    Team team = team();
    long inDev = uploaded(team.alice(), team.dev());
    posted(team.alice(), team.dev(), "a", inDev);
    long inGeneral = uploaded(team.alice(), team.general());
    posted(team.alice(), team.general(), "a", inGeneral);
    long pending = uploaded(team.alice(), team.general());
    String devUrl = link(team.alice(), inDev);
    String generalUrl = link(team.alice(), inGeneral);
    String pendingUrl = link(team.alice(), pending);

    assertThat(team.owner().browser().delete("/api/channels/" + team.dev()).status())
        .isEqualTo(204);
    cleanUp();
    assertThat(fetch(devUrl).statusCode()).isEqualTo(404);
    assertThat(fetch(generalUrl).statusCode()).isEqualTo(200);

    assertThat(
            team.owner()
                .browser()
                .post("/api/workspaces/" + team.workspace() + "/deletion", Map.of("name", "開発"))
                .status())
        .isEqualTo(204);
    cleanUp();
    assertThat(fetch(generalUrl).statusCode()).isEqualTo(404);
    assertThat(fetch(pendingUrl).statusCode()).isEqualTo(404);
  }

  @Test
  void AC_F32_1_添付があれば本文を空にでき_添付は残る_なければ空にできない() {
    Team team = team();
    long id = uploaded(team.alice(), team.general());
    long with = posted(team.alice(), team.general(), "a", id).get("id").asLong();
    long without = posted(team.alice(), team.general(), "a").get("id").asLong();

    JsonNode edited =
        team.alice().browser().patch("/api/posts/" + with, Map.of("body", "")).json().get("post");
    assertThat(edited.get("body").asString()).isEmpty();
    assertThat(edited.get("attachments")).hasSize(1);
    assertInvalid(
        team.alice().browser().patch("/api/posts/" + without, Map.of("body", " ")),
        "body",
        "REQUIRED");
    // 変えてよい人かを先に見る
    assertThat(team.bob().browser().patch("/api/posts/" + without, Map.of("body", "")).status())
        .isEqualTo(403);
  }

  /** 作られてからの時間を変える */
  private void age(long id, Duration age) {
    db.execute(
        "UPDATE attachments SET created_at = now() - make_interval(secs => ?) WHERE id = ?",
        age.toSeconds(),
        id);
  }

  @Test
  void AC_F35_7_投稿に使われないまま24時間たったものだけが消え_ほかの1台が片付けている行は飛ばす() throws Exception {
    Team team = team();
    long old = uploaded(team.alice(), team.general());
    long recent = uploaded(team.alice(), team.general());
    long used = uploaded(team.alice(), team.general());
    long unverified =
        issue(team.alice(), team.general(), "a.png", "image/png", 9).json().get("id").asLong();
    posted(team.alice(), team.general(), "a", used);
    String url = link(team.alice(), old);
    for (long id : new long[] {old, used, unverified}) {
      age(id, Duration.ofHours(24).plusSeconds(5));
    }
    age(recent, Duration.ofHours(24).minusMinutes(1));

    db.transaction(configuration -> {
      configuration.dsl().execute("SELECT 1 FROM attachments WHERE id = ? FOR UPDATE", old);
      CompletableFuture.runAsync(attachments::deleteUnused).get(10, TimeUnit.SECONDS);
      assertThat(db.fetchExists(db.selectOne().from("attachments").where("id = " + old))).isTrue();
    });
    assertThat(db.fetchExists(db.selectOne().from("attachments").where("id = " + unverified)))
        .isFalse();
    attachments.deleteUnused();

    cleanUp();
    assertThat(fetch(url).statusCode()).isEqualTo(404);
    assertThat(file(team.alice(), recent).status()).isEqualTo(302);
    assertThat(fetch(link(team.bob(), used)).statusCode()).isEqualTo(200);
  }

  @Test
  void 同じ添付を2つの投稿へ同時に付けても_1つにだけ付く() throws Exception {
    Team team = team();
    long id = uploaded(team.alice(), team.general());

    List<CompletableFuture<Integer>> sending =
        List.of(1, 2, 3, 4).stream()
            .map(i ->
                CompletableFuture.supplyAsync(
                    () -> send(team.alice(), team.general(), newPost("a", id)).status()))
            .toList();
    CompletableFuture.allOf(sending.toArray(CompletableFuture[]::new)).get(20, TimeUnit.SECONDS);

    assertThat(sending.stream().map(CompletableFuture::join).sorted())
        .containsExactly(201, 400, 400, 400);
  }

  /** 退会は「人 → 会話」の順に行をロックする。会話を先に押さえると、互いに待ち合って片方が失敗する */
  @Test
  void 送る先の発行は_本人の同時の退会と互いに待ち合わない() throws Exception {
    Team team = team();
    CountDownLatch locked = new CountDownLatch(1);
    CountDownLatch waiting = new CountDownLatch(1);
    CompletableFuture<Void> withdrawing =
        CompletableFuture.runAsync(() ->
            db.transaction(configuration -> {
              DSLContext tx = configuration.dsl();
              tx.execute("SELECT 1 FROM users WHERE id = ? FOR UPDATE", team.alice().id());
              locked.countDown();
              waiting.await(20, TimeUnit.SECONDS);
              tx.execute("SELECT 1 FROM conversations WHERE id = ? FOR UPDATE", team.general());
              tx.execute("DELETE FROM conversation_members WHERE user_id = ?", team.alice().id());
            }));
    assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
    CompletableFuture<Response> issuing =
        CompletableFuture.supplyAsync(
            () -> issue(team.alice(), team.general(), "a.png", "image/png", 9));
    try {
      await()
          .atMost(Duration.ofSeconds(10))
          .until(() ->
              ((Number)
                          db.fetchValue(
                              "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"))
                      .longValue()
                  >= 1);
    } finally {
      waiting.countDown();
    }

    withdrawing.get(10, TimeUnit.SECONDS);
    assertThat(issuing.get(10, TimeUnit.SECONDS).status()).isEqualTo(404);
  }
}
