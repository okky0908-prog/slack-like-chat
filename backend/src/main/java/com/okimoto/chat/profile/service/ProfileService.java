package com.okimoto.chat.profile.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.calc.ProfileRules;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.redis.ProfileCache;
import com.okimoto.chat.profile.repository.ProfileRepository;
import com.okimoto.chat.realtime.service.Announcer;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * プロフィールを読む・変える（docs/features.md F-03、docs/redis.md 6章）。
 *
 * <p>キャッシュは速くするためだけのもの。Redis が使えなくても、DB で答える（docs/non-functional.md 5.1）
 */
@Service
public class ProfileService {

  private static final Logger log = LoggerFactory.getLogger(ProfileService.class);

  private final ProfileRepository profiles;
  private final ProfileCache cache;
  private final Announcer announcer;

  public ProfileService(ProfileRepository profiles, ProfileCache cache, Announcer announcer) {
    this.profiles = profiles;
    this.cache = cache;
    this.announcer = announcer;
  }

  /**
   * まとめて読む。キャッシュにない人だけを DB から読み、キャッシュに足す
   *
   * @return 人の ID ごとのプロフィール。退会した人も含み、いない人は含めない
   */
  public Map<Long, Profile> profiles(Collection<Long> ids) {
    Map<Long, Profile> found = new HashMap<>(readCache(ids));
    List<Long> missing = ids.stream().distinct().filter(id -> !found.containsKey(id)).toList();
    if (missing.isEmpty()) {
      return found;
    }
    List<Profile> loaded = profiles.findAll(missing);
    loaded.forEach(profile -> found.put(profile.id(), profile));
    try {
      cache.addIfAbsent(loaded);
    } catch (DataAccessException e) {
      log.warn("プロフィールをキャッシュに足せなかった", e);
    }
    return found;
  }

  public Optional<Profile> profile(long id) {
    return Optional.ofNullable(profiles(List.of(id)).get(id));
  }

  /**
   * キャッシュを通さずに、DB の今の値を読む。退会したかを確かめるとき（自分の情報）に使う。 退会でキャッシュを直せなかった（Valkey に書けなかった）ときも、退会した人を通さないため
   */
  public Optional<Profile> current(long id) {
    return profiles.findAll(List.of(id)).stream().findFirst();
  }

  /**
   * 送った項目（null でないもの）だけを変える
   *
   * @throws ApiException 入力が決まりの外（400）。いない人・退会した人（401 {@code UNAUTHENTICATED}）
   */
  public Profile update(long id, @Nullable String displayName, @Nullable String statusText) {
    List<FieldError> errors = ProfileRules.check(displayName, statusText);
    if (!errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    List<Long> peers = announcer.before().peers(id);
    // 1つの命令なので、返ったときには DB で確定している。キャッシュは、その後に上書きする（docs/redis.md 6.2）。
    // ここにトランザクションを足すときは、キャッシュに書くのを確定のあとに動かす
    Profile updated =
        profiles
            .update(id, displayName, statusText)
            .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED"));
    remember(updated);
    announcer.userChanged(id, UserSummary.of(updated), peers);
    return updated;
  }

  /** DB で変えたあとの値で、キャッシュを上書きする。DB の確定のあとに呼ぶ（docs/redis.md 6.2） */
  public void remember(Profile changed) {
    try {
      cache.put(changed);
    } catch (DataAccessException e) {
      // DB は変わっている。キャッシュの古い値は、期限の10分で消える
      log.warn("変えたプロフィールをキャッシュに書けなかった", e);
    }
  }

  /** DB の今の値で、キャッシュを上書きする。プロフィールの API の外で人の表を変えたとき（退会）に、確定のあとに呼ぶ */
  public void refresh(long id) {
    profiles.findAll(List.of(id)).forEach(this::remember);
  }

  private Map<Long, Profile> readCache(Collection<Long> ids) {
    try {
      return cache.getAll(ids);
    } catch (DataAccessException e) {
      log.warn("プロフィールのキャッシュを読めなかった", e);
      return Map.of();
    }
  }
}
