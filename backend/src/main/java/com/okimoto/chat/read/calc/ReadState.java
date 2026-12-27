package com.okimoto.chat.read.calc;

/**
 * 本人の読んだ位置と未読（docs/api.md 2.6・4.3）
 *
 * @param lastSeq 未読を数えたときの、会話の変更番号。画面は、これより後の投稿だけを自分で足す
 * @param unreadCount 本体の未読の数（100まで）
 * @param rewound 「ここから未読にする」で変えたか。ほかの画面も、開き直すまで既読を送らない
 */
public record ReadState(
    long workspaceId,
    long conversationId,
    long readSeq,
    long lastSeq,
    int unreadCount,
    boolean rewound) {}
