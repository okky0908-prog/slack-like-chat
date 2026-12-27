package com.okimoto.chat.profile.service;

import com.okimoto.chat.common.calc.FieldError;
import com.okimoto.chat.common.repository.FileDeletionRepository;
import com.okimoto.chat.common.repository.FileStorage;
import com.okimoto.chat.common.service.ApiException;
import com.okimoto.chat.profile.calc.AvatarRules;
import com.okimoto.chat.profile.calc.ImageType;
import com.okimoto.chat.profile.calc.Profile;
import com.okimoto.chat.profile.calc.UserSummary;
import com.okimoto.chat.profile.repository.ProfileRepository;
import com.okimoto.chat.realtime.service.Announcer;
import java.net.URI;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.core.exception.SdkException;

/** アバターを付ける・外す・見る（docs/features.md F-03、docs/api.md 2.1） */
@Service
public class AvatarService {

  private static final Logger log = LoggerFactory.getLogger(AvatarService.class);

  private final ProfileRepository repository;
  private final ProfileService profiles;
  private final FileStorage storage;
  private final FileDeletionRepository deletions;
  private final Announcer announcer;

  public AvatarService(
      ProfileRepository repository,
      ProfileService profiles,
      FileStorage storage,
      FileDeletionRepository deletions,
      Announcer announcer) {
    this.repository = repository;
    this.profiles = profiles;
    this.storage = storage;
    this.deletions = deletions;
    this.announcer = announcer;
  }

  /**
   * アバターを付ける（差し替える）。新しいファイルを S3 に置いてから DB を変え、前のファイルは消す予定表に入れる
   *
   * <p>置き場所は毎回新しくする（{@code avatars/{人の ID}/{乱数}}）。同じ場所に上書きすると、ブラウザや画面が古い画像を使い続けるため
   *
   * @throws ApiException 決まりの外（400）。S3 に置けない（503 {@code UNAVAILABLE}）。退会した（401）
   */
  public Profile upload(long userId, byte @Nullable [] content) {
    List<FieldError> errors = AvatarRules.check(content);
    // ファイルがなければ、決まりの確かめが REQUIRED を返している
    if (content == null || !errors.isEmpty()) {
      throw ApiException.validation(errors);
    }
    List<Long> peers = announcer.before().peers(userId);
    ImageType type = Objects.requireNonNull(AvatarRules.detect(content));
    String key = "avatars/" + userId + "/" + UUID.randomUUID();
    try {
      storage.put(key, content, type.contentType());
    } catch (SdkException e) {
      log.warn("アバターを S3 に置けなかった", e);
      throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "UNAVAILABLE");
    }
    Optional<Profile> changed;
    try {
      changed = repository.setAvatar(userId, key);
    } catch (DataAccessException e) {
      // 確定したのに応答だけ失われた（接続が切れた）場合も、この失敗になる。消すと、使っているアバターが消えて直せないので、
      // 結果が分からないときは消さず、どこからも使われないファイルが残るのを許す
      log.warn("アバターの置き場所を DB に書けたか分からない（{}）", key, e);
      throw e;
    }
    if (changed.isEmpty()) {
      // 退会していて、DB は変えていない。置いたファイルは確かに使われない
      forget(key);
      throw unauthenticated();
    }
    profiles.remember(changed.get());
    announcer.userChanged(userId, UserSummary.of(changed.get()), peers);
    return changed.get();
  }

  /** アバターを外す。前のファイルは消す予定表に入れる */
  public Profile remove(long userId) {
    List<Long> peers = announcer.before().peers(userId);
    Profile changed =
        repository.setAvatar(userId, null).orElseThrow(AvatarService::unauthenticated);
    profiles.remember(changed);
    announcer.userChanged(userId, UserSummary.of(changed), peers);
    return changed;
  }

  /**
   * アバターの画像を読める、期限つきの URL。見られるのは、本人と、同じワークスペースのメンバー（docs/api.md 2.1）
   *
   * @throws ApiException 見られない人、アバターのない人、退会した人（404 {@code NOT_FOUND}。見られないのか、ないのかは教えない）
   */
  public URI link(long viewerId, long userId) {
    String key = repository.visibleAvatarKey(viewerId, userId).orElseThrow(AvatarService::notFound);
    return storage.link(key);
  }

  private void forget(String key) {
    try {
      deletions.add(key);
    } catch (DataAccessException e) {
      log.warn("使われないアバターを、消す予定表に入れられなかった（{}）", key, e);
    }
  }

  private static ApiException unauthenticated() {
    return new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED");
  }

  private static ApiException notFound() {
    return new ApiException(HttpStatus.NOT_FOUND, "NOT_FOUND");
  }
}
