package com.okimoto.chat.auth.redis;

import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;

/**
 * ログイン試行の制限（docs/redis.md 4章、docs/features.md F-05）。同じユーザーID で、決めた時間のうちに決めた回数失敗したら、その時間止める。
 *
 * <p>パスワードを確かめる<b>前に</b>数え（{@link #begin}）、正しければ消す（{@link #succeeded}）。確かめたあとに数えると、同時に大量に送られたときに、
 * 決めた回数を超えて試せてしまうため。パスワードの変更・退会（F-04）の、今のパスワードの確認も、同じ手順で数える。
 *
 * <ul>
 *   <li>{@code chat:login:fail:{ユーザーID}}：失敗の記録（並び替えつきの集合。点数は Redis の時計のミリ秒）
 *   <li>{@code chat:login:lock:{ユーザーID}}：止めている印（期限つき）
 * </ul>
 *
 * <p>時刻は Redis の時計を使う（サーバーごとの時計のずれで、数え方が変わらないように）。Redis に書けないときは、{@code DataAccessException}
 * をそのまま投げる（呼ぶ側がログインを断る）
 */
public class LoginAttempts {

  /**
   * 止めていれば断り、そうでなければ今回の分を数える。メモリが一杯でも数えられるよう、最初の書き込みは古い記録を消す命令にする（docs/redis.md 10章。消す命令は
   * メモリが一杯でも通り、そのあとの書き込みも許される）
   *
   * <p>KEYS：失敗の記録、止めている印。ARGV：決めた時間（ミリ秒）、決めた回数、今回の記録の名前。 返すもの：{試せるなら1・断るなら0,
   * 試せるなら今回を含めた回数・断るなら残りのミリ秒}
   */
  private static final RedisScript<List> BEGIN =
      RedisScript.of(
          """
          local window = tonumber(ARGV[1])
          local max = tonumber(ARGV[2])
          local time = redis.call('TIME')
          local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
          redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
          local locked = redis.call('PTTL', KEYS[2])
          if locked > 0 then
            return {0, locked}
          end
          local count = redis.call('ZCARD', KEYS[1])
          if count >= max then
            local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
            return {0, math.max(1, tonumber(oldest[2]) + window - now)}
          end
          redis.call('ZADD', KEYS[1], now, ARGV[3])
          redis.call('PEXPIRE', KEYS[1], window)
          return {1, count + 1}
          """,
          List.class);

  private final StringRedisTemplate redis;
  private final int maxFailures;
  private final Duration window;

  public LoginAttempts(StringRedisTemplate redis, int maxFailures, Duration window) {
    this.redis = redis;
    this.maxFailures = maxFailures;
    this.window = window;
  }

  /** 試してよいか。試せるなら、今回の分を失敗として先に数える（正しければ {@link #succeeded} で消す） */
  public Attempt begin(String username) {
    List<?> result =
        redis.execute(
            BEGIN,
            List.of(failKey(username), lockKey(username)),
            String.valueOf(window.toMillis()),
            String.valueOf(maxFailures),
            UUID.randomUUID().toString());
    long value = ((Number) result.get(1)).longValue();
    if (((Number) result.get(0)).longValue() == 1) {
      return new Attempt(true, Duration.ZERO, value);
    }
    return new Attempt(false, Duration.ofMillis(value), maxFailures);
  }

  /** 正しかった。失敗の記録を消し、回数を0に戻す */
  public void succeeded(String username) {
    redis.delete(failKey(username));
  }

  /**
   * 違っていた（{@link #begin} で数えてある）。決めた回数に達したら止める印を付け、<b>付けられたあとに</b>失敗の記録を消す。付けられなければ（メモリが一杯など）、
   * 失敗の記録が残るので、次の {@link #begin} で断れる
   */
  public void failed(String username, Attempt attempt) {
    if (attempt.count() < maxFailures) {
      return;
    }
    redis.opsForValue().set(lockKey(username), "1", window);
    redis.delete(failKey(username));
  }

  private static String failKey(String username) {
    return "chat:login:fail:" + username;
  }

  private static String lockKey(String username) {
    return "chat:login:lock:" + username;
  }

  /**
   * 試してよいかの答え
   *
   * @param allowed 試してよい
   * @param retryAfter 断るとき、あとどのくらいで試せるか
   * @param count 試せるとき、今回を含めた失敗の回数（正しければ消す）
   */
  public record Attempt(boolean allowed, Duration retryAfter, long count) {}
}
