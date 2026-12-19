package com.okimoto.chat.profile.calc;

/** アバターに使える画像の形式（docs/features.md F-03）。名前や Content-Type ではなく、中身の先頭で見分ける */
public enum ImageType {
  JPEG("image/jpeg"),
  PNG("image/png"),
  WEBP("image/webp");

  private final String contentType;

  ImageType(String contentType) {
    this.contentType = contentType;
  }

  public String contentType() {
    return contentType;
  }
}
