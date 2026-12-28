package com.okimoto.chat.auth;

import static org.assertj.core.api.Assertions.assertThat;

import com.okimoto.chat.support.TestcontainersConfiguration;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse.BodyHandlers;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/** AWS では、サーバーに http で届いても、Cookie に Secure を付ける（docs/api.md 1章。{@code COOKIE_SECURE}） */
@Import(TestcontainersConfiguration.class)
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = "COOKIE_SECURE=true")
@ActiveProfiles("test")
class SecureCookieTest {

  @LocalServerPort private int port;

  @Test
  void ログインとCSRFのCookieに_Secureを付ける() throws Exception {
    // Secure の Cookie は http では送り返されないので、CSRF の Cookie は手で入れる
    String csrf = "11111111-2222-3333-4444-555555555555";
    try (var client = HttpClient.newHttpClient()) {
      var health = client.send(request("/api/health").GET().build(), BodyHandlers.discarding());
      var signup =
          client.send(
              request("/api/auth/signup")
                  .header("Content-Type", "application/json")
                  .header("Cookie", "XSRF-TOKEN=" + csrf)
                  .header("X-XSRF-TOKEN", csrf)
                  .POST(
                      BodyPublishers.ofString(
                          "{\"username\":\"u%s\",\"password\":\"correct horse\"}"
                              .formatted(Long.toString(System.nanoTime(), 36))))
                  .build(),
              BodyHandlers.discarding());

      assertThat(health.headers().allValues("Set-Cookie"))
          .filteredOn(value -> value.startsWith("XSRF-TOKEN="))
          .isNotEmpty()
          .allMatch(value -> value.contains("; Secure"));
      assertThat(signup.statusCode()).isEqualTo(201);
      assertThat(signup.headers().allValues("Set-Cookie"))
          .filteredOn(value -> value.startsWith("SESSION="))
          .isNotEmpty()
          .allMatch(value -> value.contains("; Secure"));
    }
  }

  private HttpRequest.Builder request(String path) {
    return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
  }
}
