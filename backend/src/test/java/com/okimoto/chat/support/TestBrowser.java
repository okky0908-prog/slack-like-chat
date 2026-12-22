package com.okimoto.chat.support;

import java.io.IOException;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.Map;
import org.jspecify.annotations.Nullable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * テスト用のブラウザ。本物の HTTP でサーバーにつなぎ、Cookie（ログインの状態の {@code SESSION} と {@code XSRF-TOKEN}）を覚えて送る。
 *
 * <ul>
 *   <li>変更する操作（POST など）では、画面と同じく Cookie {@code XSRF-TOKEN} の値をヘッダー {@code X-XSRF-TOKEN}
 *       に入れる（docs/api.md 1章）。まだ Cookie がなければ、先に {@code GET /api/health} を開いて受け取る
 *   <li>Cookie はポートで分けない（ブラウザと同じ）。{@link #useServer(int)} で2台のうちの別のサーバーに切り替えても、同じログインのまま使える
 * </ul>
 */
public final class TestBrowser {

  private static final JsonMapper JSON = JsonMapper.builder().build();

  private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
  private final HttpClient http = HttpClient.newBuilder().cookieHandler(cookies).build();
  private int port;

  public TestBrowser(int port) {
    this.port = port;
  }

  /** 同じ Cookie のまま、別のサーバー（振り分け役の後ろの別の1台）につなぐ */
  public TestBrowser useServer(int port) {
    this.port = port;
    return this;
  }

  public Response get(String path) {
    return send(request(path).GET());
  }

  public Response post(String path) {
    return post(path, null);
  }

  /** JSON を送る。CSRF の値をヘッダーに入れる */
  public Response post(String path, @Nullable Map<String, ?> body) {
    return sendWithCsrf("POST", path, body);
  }

  /** JSON を PATCH で送る。CSRF の値をヘッダーに入れる */
  public Response patch(String path, @Nullable Map<String, ?> body) {
    return sendWithCsrf("PATCH", path, body);
  }

  /** JSON を PUT で送る。CSRF の値をヘッダーに入れる */
  public Response put(String path, @Nullable Map<String, ?> body) {
    return sendWithCsrf("PUT", path, body);
  }

  /** CSRF の値を入れずに送る（ほかのサイトから送らされた操作と同じ） */
  public Response postWithoutCsrf(String path, @Nullable Map<String, ?> body) {
    return send(withBody(request(path), "POST", body));
  }

  /** CSRF の値を入れずに PATCH で送る */
  public Response patchWithoutCsrf(String path, @Nullable Map<String, ?> body) {
    return send(withBody(request(path), "PATCH", body));
  }

  private Response sendWithCsrf(String method, String path, @Nullable Map<String, ?> body) {
    return send(withCsrf(withBody(request(path), method, body)));
  }

  /** 中身のない DELETE。CSRF の値をヘッダーに入れる */
  public Response delete(String path) {
    return send(withCsrf(request(path).DELETE()));
  }

  /** ファイルを1つ、multipart/form-data の PUT で送る。CSRF の値をヘッダーに入れる */
  public Response putFile(String path, String field, FilePart file) {
    return send(withCsrf(multipart(request(path), field, file)));
  }

  /** CSRF の値を入れずに、ファイルを送る */
  public Response putFileWithoutCsrf(String path, String field, FilePart file) {
    return send(multipart(request(path), field, file));
  }

  /** 送るファイル。名前と Content-Type は、送る側が自由に付けられる（中身と合っているとは限らない） */
  public record FilePart(String fileName, String contentType, byte[] content) {}

  private HttpRequest.Builder withCsrf(HttpRequest.Builder request) {
    if (cookie("XSRF-TOKEN") == null) {
      get("/api/health");
    }
    String token = cookie("XSRF-TOKEN");
    return request.header("X-XSRF-TOKEN", token == null ? "" : token);
  }

  private static HttpRequest.Builder multipart(
      HttpRequest.Builder request, String field, FilePart file) {
    String boundary = "----test" + System.nanoTime();
    String head =
        "--"
            + boundary
            + "\r\nContent-Disposition: form-data; name=\""
            + field
            + "\"; filename=\""
            + file.fileName()
            + "\"\r\nContent-Type: "
            + file.contentType()
            + "\r\n\r\n";
    String tail = "\r\n--" + boundary + "--\r\n";
    return request
        .header("Content-Type", "multipart/form-data; boundary=" + boundary)
        .PUT(
            BodyPublishers.concat(
                BodyPublishers.ofString(head),
                BodyPublishers.ofByteArray(file.content()),
                BodyPublishers.ofString(tail)));
  }

  /** 覚えている Cookie の値。なければ null */
  public @Nullable String cookie(String name) {
    return cookies.getCookieStore().getCookies().stream()
        .filter(cookie -> cookie.getName().equals(name))
        .map(HttpCookie::getValue)
        .findFirst()
        .orElse(null);
  }

  /** Cookie をすべて写した、別のブラウザ（同じログインの Cookie を盗んで使う場合など） */
  public TestBrowser copy() {
    TestBrowser copy = new TestBrowser(port);
    URI uri = URI.create("http://localhost:" + port + "/");
    cookies.getCookieStore().getCookies().forEach(c -> copy.cookies.getCookieStore().add(uri, c));
    return copy;
  }

  private HttpRequest.Builder request(String path) {
    return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
  }

  private static HttpRequest.Builder withBody(
      HttpRequest.Builder request, String method, @Nullable Map<String, ?> body) {
    String text = body == null ? "" : JSON.writeValueAsString(body);
    return request
        .header("Content-Type", "application/json")
        .method(method, BodyPublishers.ofString(text));
  }

  private Response send(HttpRequest.Builder request) {
    try {
      HttpResponse<String> response = http.send(request.build(), BodyHandlers.ofString());
      return new Response(response.statusCode(), response.body(), response);
    } catch (IOException e) {
      throw new IllegalStateException(e);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new IllegalStateException(e);
    }
  }

  /** 応答。本文は JSON として読める */
  public record Response(int status, String body, HttpResponse<String> raw) {

    public JsonNode json() {
      return JSON.readTree(body);
    }

    public @Nullable String header(String name) {
      return raw.headers().firstValue(name).orElse(null);
    }
  }
}
