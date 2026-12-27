package com.okimoto.chat.presence.redis;

import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;

/**
 * オンラインの人の記録（docs/redis.md 5章）。{@code chat:online} に、人の ID と、いつまでオンラインとみなすかの時刻を入れる。
 *
 * <p>時刻は Redis の時計を使う（サーバーごとの時計のずれで、期限が変わらないように）。期限を過ぎても、片づけるまではオンラインとして扱う。片づけたときに知らせるので、
 * 一覧の答えと知らせが食い違わない
 */
public class OnlineUsers {

  private static final String KEY = "chat:online";

  private static final String NOW =
      """
      local time = redis.call('TIME')
      local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
      """;

  /** ARGV：期限までの時間（ミリ秒）、人の ID …。返すもの：新しく入った人 */
  private static final RedisScript<List> EXTEND =
      RedisScript.of(
          NOW
              + """
              local added = {}
              for i = 2, #ARGV do
                if redis.call('ZADD', KEYS[1], now + tonumber(ARGV[1]), ARGV[i]) == 1 then
                  added[#added + 1] = ARGV[i]
                end
              end
              return added
              """,
          List.class);

  /** 返すもの：取り除いた人。読むことと取り除くことを分けないので、2台で同時に行っても、片方だけに返る */
  private static final RedisScript<List> SWEEP =
      RedisScript.of(
          NOW
              + """
              local gone = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now)
              redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
              return gone
              """,
          List.class);

  private final StringRedisTemplate redis;
  private final Duration ttl;

  public OnlineUsers(StringRedisTemplate redis, Duration ttl) {
    this.redis = redis;
    this.ttl = ttl;
  }

  /** 期限を延ばす。新しくオンラインになった人を返す */
  public Set<Long> extend(Collection<Long> userIds) {
    if (userIds.isEmpty()) {
      return Set.of();
    }
    Object[] args =
        Stream.concat(
                Stream.of(String.valueOf(ttl.toMillis())), userIds.stream().map(String::valueOf))
            .toArray();
    return ids(redis.execute(EXTEND, List.of(KEY), args));
  }

  /** 期限を過ぎた人を取り除く。取り除いた人を返す */
  public Set<Long> sweep() {
    return ids(redis.execute(SWEEP, List.of(KEY)));
  }

  /** この中で、オンラインの人 */
  public Set<Long> among(Collection<Long> userIds) {
    if (userIds.isEmpty()) {
      return Set.of();
    }
    List<Long> asked = List.copyOf(userIds);
    List<Double> until =
        redis.opsForZSet().score(KEY, asked.stream().map(String::valueOf).toArray());
    return IntStream.range(0, asked.size())
        .filter(i -> until.get(i) != null)
        .mapToObj(asked::get)
        .collect(Collectors.toSet());
  }

  private static Set<Long> ids(List<?> members) {
    return members.stream().map(m -> Long.valueOf(m.toString())).collect(Collectors.toSet());
  }
}
