package com.okimoto.chat.profile;

import static com.okimoto.chat.jooq.Tables.USERS;
import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.service.FileDeletions;
import com.okimoto.chat.support.TestBrowser;
import com.okimoto.chat.support.TestBrowser.FilePart;
import com.okimoto.chat.support.TestBrowser.Response;
import com.okimoto.chat.support.TestWorkspaces;
import com.okimoto.chat.support.TestcontainersConfiguration;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/** アバター（docs/api.md 2.1、docs/features.md F-03）を、本物の DB・Valkey・LocalStack で確かめる */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class AvatarApiTest {

  private static final AtomicLong NAMES = new AtomicLong();
  private static final long MAX = 5L * 1024 * 1024;
  private static final byte[] PNG_HEAD = {
    (byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 'I', 'H', 'D', 'R'
  };

  @LocalServerPort private int port;
  @Autowired private DSLContext db;
  @Autowired private FileDeletions fileDeletions;
  @Autowired private FileDeletionRepository deletions;

  private final HttpClient http = HttpClient.newHttpClient();

  private TestBrowser signedUp() {
    TestBrowser browser = new TestBrowser(port);
    String username = "a" + Long.toString(System.nanoTime(), 36) + NAMES.incrementAndGet();
    Response signup =
        browser.post("/api/auth/signup", Map.of("username", username, "password", "correct horse"));
    assertThat(signup.status()).isEqualTo(201);
    return browser;
  }

  private static byte[] png(long size) {
    byte[] content = Arrays.copyOf(PNG_HEAD, Math.toIntExact(size));
    // 中身を毎回変える（差し替えたあとに、前と違う画像が返ることを見分けるため）
    content[content.length - 1] = (byte) System.nanoTime();
    return content;
  }

  private static Response upload(TestBrowser browser, byte[] content) {
    return browser.putFile("/api/me/avatar", "file", new FilePart("me.png", "image/png", content));
  }

  private long userId(TestBrowser browser) {
    return browser.get("/api/me").json().get("id").asLong();
  }

  private String avatarKey(long userId) {
    return db.select(USERS.AVATAR_KEY).from(USERS).where(USERS.ID.eq(userId)).fetchOne().value1();
  }

  /** 転送先（署名付き URL）を、ログインの Cookie を持たない別の通信で読む（S3 は Cookie を見ない） */
  private HttpResponse<byte[]> fetch(URI url) throws IOException, InterruptedException {
    return http.send(HttpRequest.newBuilder(url).build(), HttpResponse.BodyHandlers.ofByteArray());
  }

  @Test
  void AC_F03_2_5MBちょうどのアバターは保存でき_転送先で同じ画像を読める() throws Exception {
    TestBrowser browser = signedUp();
    byte[] content = png(MAX);

    Response response = upload(browser, content);

    assertThat(response.status()).isEqualTo(200);
    String avatarUrl = response.json().get("avatarUrl").asString();
    assertThat(browser.get("/api/me").json().get("avatarUrl").asString()).isEqualTo(avatarUrl);
    Response redirect = browser.get(avatarUrl);
    assertThat(redirect.status()).isEqualTo(302);
    assertThat(redirect.header("Cache-Control")).contains("private").contains("max-age=600");
    HttpResponse<byte[]> image = fetch(URI.create(redirect.header("Location")));
    assertThat(image.statusCode()).isEqualTo(200);
    assertThat(image.headers().firstValue("Content-Type")).contains("image/png");
    assertThat(image.body()).isEqualTo(content);
  }

  @Test
  void AC_F03_2_5MBを1バイト超えると_理由TOO_LARGEの400で_変えない() {
    TestBrowser browser = signedUp();

    Response response = upload(browser, png(MAX + 1));

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"file\",\"code\":\"TOO_LARGE\"}]");
    assertThat(browser.get("/api/me").json().get("avatarUrl").isNull()).isTrue();
  }

  @Test
  void AC_F03_4_名前とContentTypeだけ画像のファイルは_理由UNSUPPORTED_TYPEの400で_変えない() {
    TestBrowser browser = signedUp();

    Response response = upload(browser, "これは文字です".getBytes(StandardCharsets.UTF_8));

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"file\",\"code\":\"UNSUPPORTED_TYPE\"}]");
    assertThat(browser.get("/api/me").json().get("avatarUrl").isNull()).isTrue();
  }

  @Test
  void AC_F03_3_外すと_URLがなくなり_前のURLでも見られない() {
    TestBrowser browser = signedUp();
    String avatarUrl = upload(browser, png(100)).json().get("avatarUrl").asString();

    Response response = browser.delete("/api/me/avatar");

    assertThat(response.status()).isEqualTo(200);
    assertThat(response.json().get("avatarUrl").isNull()).isTrue();
    assertThat(browser.get("/api/me").json().get("avatarUrl").isNull()).isTrue();
    assertThat(browser.get(avatarUrl).status()).isEqualTo(404);
  }

  @Test
  void 差し替えると_URLの版が変わり_前のファイルは片付けるとS3から消える() throws Exception {
    TestBrowser browser = signedUp();
    long id = userId(browser);
    String firstUrl = upload(browser, png(100)).json().get("avatarUrl").asString();
    String firstKey = avatarKey(id);
    URI firstLink = URI.create(browser.get(firstUrl).header("Location"));
    byte[] second = png(200);

    String secondUrl = upload(browser, second).json().get("avatarUrl").asString();

    assertThat(secondUrl).isNotEqualTo(firstUrl);
    assertThat(deletions.contains(firstKey)).isTrue();
    URI secondLink = URI.create(browser.get(secondUrl).header("Location"));
    assertThat(fetch(secondLink).body()).isEqualTo(second);

    fileDeletions.runOnce();

    assertThat(deletions.contains(firstKey)).isFalse();
    assertThat(fetch(firstLink).statusCode()).isEqualTo(404);
    assertThat(fetch(secondLink).statusCode()).isEqualTo(200);
  }

  @Test
  void ファイルを送らなければ_理由REQUIREDの400() {
    TestBrowser browser = signedUp();

    Response response =
        browser.putFile("/api/me/avatar", "other", new FilePart("a.png", "image/png", png(100)));

    assertThat(response.status()).isEqualTo(400);
    assertThat(response.json().get("errors").toString())
        .isEqualTo("[{\"field\":\"file\",\"code\":\"REQUIRED\"}]");
  }

  @Test
  void 同じワークスペースの人はアバターを見られ_同じワークスペースにいない人は見られない() {
    TestBrowser owner = signedUp();
    TestBrowser colleague = signedUp();
    TestBrowser stranger = signedUp();
    String avatarUrl = upload(owner, png(100)).json().get("avatarUrl").asString();
    long workspace = owner.post("/api/workspaces", Map.of("name", "開発")).json().get("id").asLong();
    TestWorkspaces.join(db, workspace, userId(colleague));

    assertThat(colleague.get(avatarUrl).status()).isEqualTo(302);
    assertThat(stranger.get(avatarUrl).status()).isEqualTo(404);
  }

  @Test
  void 退会した人のアバターは_キャッシュが古いままでも_本人にも見られない() {
    // 退会でキャッシュもログインも直せなかったときと同じ状態を作る。退会したかは DB で見る
    TestBrowser owner = signedUp();
    String avatarUrl = upload(owner, png(100)).json().get("avatarUrl").asString();
    long id = userId(owner);
    assertThat(owner.get(avatarUrl).status()).isEqualTo(302);
    db.execute("update users set deleted_at = now(), password_hash = null where id = ?", id);

    assertThat(owner.get(avatarUrl).status()).isEqualTo(404);
  }

  @Test
  void CSRFの値がなければ403で断り_変えない() {
    TestBrowser browser = signedUp();

    Response response =
        browser.putFileWithoutCsrf(
            "/api/me/avatar", "file", new FilePart("me.png", "image/png", png(100)));

    assertThat(response.status()).isEqualTo(403);
    assertThat(browser.get("/api/me").json().get("avatarUrl").isNull()).isTrue();
  }

  @Test
  void ログインしていなければ_送ることも見ることもできない() {
    TestBrowser owner = signedUp();
    String avatarUrl = upload(owner, png(100)).json().get("avatarUrl").asString();
    TestBrowser stranger = new TestBrowser(port);

    assertThat(upload(stranger, png(100)).status()).isEqualTo(401);
    assertThat(stranger.get(avatarUrl).status()).isEqualTo(401);
  }
}
