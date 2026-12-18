// 初期データ。形は docs/database.md の表に合わせる（列名はキャメルケース）。
// 日時は ISO 8601 の UTC。表示は日本時間にする。
'use strict';

const REACTIONS = ['👍', '❤️', '😂', '🎉', '😮', '🙏'];
// データの形を変えたら上げる（古いデータは初期データに戻す）
const DATA_VERSION = 3;

/** 添付の見本の画像（外のサーバーを使わないよう、SVG をその場で作る） */
function sampleImage(label, color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="${color}"/><text x="320" y="210" font-size="40" text-anchor="middle" fill="#fff" font-family="sans-serif">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function createInitialData() {
  const now = Date.now();
  const minutesAgo = (m) => new Date(now - m * 60 * 1000).toISOString();

  const users = [
    { id: 1, username: 'tanaka', displayName: '田中', statusText: '企画を担当しています', avatarColor: '#b45309', deletedAt: null },
    { id: 2, username: 'sato', displayName: '佐藤', statusText: '', avatarColor: '#0f766e', deletedAt: null },
    { id: 3, username: 'suzuki', displayName: '鈴木', statusText: '今週は在宅です', avatarColor: '#7c3aed', deletedAt: null },
    { id: 4, username: 'takahashi', displayName: '高橋', statusText: '', avatarColor: '#be123c', deletedAt: null },
    { id: 5, username: 'ito', displayName: '伊藤', statusText: '', avatarColor: '#1d4ed8', deletedAt: null },
  ].map((u) => ({
    ...u,
    // モックだけ：パスワードをそのまま持つ（本実装は BCrypt）。sessionEpoch はパスワードの変更でほかのタブをログアウトさせるため
    password: DEMO_PASSWORD,
    avatarUrl: null,
    sessionEpoch: 0,
  }));

  const workspaces = [
    { id: 1, name: '開発チーム', ownerId: 1 },
    { id: 2, name: '読書会', ownerId: 3 },
  ];
  const workspaceMembers = [
    [1, 1], [1, 2], [1, 3], [1, 4], [2, 3], [2, 1],
  ].map(([workspaceId, userId]) => ({ workspaceId, userId }));
  const workspaceInvites = [
    { workspaceId: 1, token: 'demo-invite-token', expiresAt: new Date(now + 6 * 86400000).toISOString() },
  ];

  // 会話：チャンネルと DM を conversations にまとめる
  const conversations = [
    { id: 1, workspaceId: 1, kind: 'channel', lastSeq: 0, lastPostAt: null },
    { id: 2, workspaceId: 1, kind: 'channel', lastSeq: 0, lastPostAt: null },
    { id: 3, workspaceId: 1, kind: 'channel', lastSeq: 0, lastPostAt: null },
    { id: 4, workspaceId: 1, kind: 'channel', lastSeq: 0, lastPostAt: null },
    { id: 5, workspaceId: 1, kind: 'dm', lastSeq: 0, lastPostAt: null },
    { id: 6, workspaceId: 1, kind: 'dm', lastSeq: 0, lastPostAt: null },
    { id: 8, workspaceId: 1, kind: 'dm', lastSeq: 0, lastPostAt: null },
    { id: 7, workspaceId: 2, kind: 'channel', lastSeq: 0, lastPostAt: null },
  ];
  const channels = [
    { conversationId: 1, workspaceId: 1, name: 'general', description: '全員が入るチャンネルです', isPrivate: false, isGeneral: true },
    { conversationId: 2, workspaceId: 1, name: '企画', description: '新しい機能の案を出し合う', isPrivate: false, isGeneral: false },
    { conversationId: 3, workspaceId: 1, name: '採用', description: '面接の日程と結果', isPrivate: true, isGeneral: false },
    { conversationId: 4, workspaceId: 1, name: '雑談', description: '', isPrivate: false, isGeneral: false },
    { conversationId: 7, workspaceId: 2, name: 'general', description: '', isPrivate: false, isGeneral: true },
  ];
  const dms = [
    { conversationId: 5, workspaceId: 1, userLowId: 1, userHighId: 2 },
    { conversationId: 6, workspaceId: 1, userLowId: 1, userHighId: 3 },
    // 伊藤は開発チームから抜けた（過去のやり取りは読めるが、新しい投稿はできない）
    { conversationId: 8, workspaceId: 1, userLowId: 1, userHighId: 5 },
  ];

  // 参加。readSeq は posts を入れたあとで決める
  const memberships = [
    [1, 1], [1, 2], [1, 3], [1, 4],
    [2, 1], [2, 2], [2, 3],
    [3, 1], [3, 2],
    [4, 1], [4, 2], [4, 4],
    [5, 1], [5, 2],
    [6, 1], [6, 3],
    [8, 1], [8, 5],
    [7, 3], [7, 1],
  ];

  const posts = [];
  const reactions = [];
  let postId = 0;
  const addPost = (conversationId, authorId, body, minutes, extra = {}) => {
    const conv = conversations.find((c) => c.id === conversationId);
    conv.lastSeq += 1;
    const post = {
      id: ++postId,
      conversationId,
      parentId: extra.parentId ?? null,
      authorId,
      body,
      seq: conv.lastSeq,
      changeSeq: conv.lastSeq,
      replyCount: 0,
      lastReplyAt: null,
      createdAt: minutesAgo(minutes),
      editedAt: extra.edited ? minutesAgo(minutes - 1) : null,
      deletedAt: null,
      attachments: extra.attachments ?? [],
    };
    posts.push(post);
    if (post.parentId) {
      const root = posts.find((p) => p.id === post.parentId);
      root.replyCount += 1;
      root.lastReplyAt = post.createdAt;
    } else {
      conv.lastPostAt = post.createdAt;
    }
    return post;
  };

  // #general
  addPost(1, 1, 'ようこそ！ このワークスペースでは、開発の連絡をします。', 60 * 24 * 3);
  addPost(1, 3, '鈴木です。よろしくお願いします。', 60 * 24 * 3 - 5);
  addPost(1, 4, '高橋です。今週から参加します。', 60 * 24 - 30);
  // #企画（スレッド・リアクション・メンション・マークダウン）
  const idea = addPost(2, 1, '**次の機能の案**を出しました。\n- 検索の絞り込み\n- 下書きの自動保存\n\n詳しくは `docs/features.md` を見てください。', 180);
  addPost(2, 2, 'いいですね。絞り込みは日付もほしいです', 170, { parentId: idea.id });
  addPost(2, 3, '下書きはブラウザごとでよさそうです', 160, { parentId: idea.id });
  reactions.push({ postId: idea.id, emoji: '👍', userId: 2 }, { postId: idea.id, emoji: '👍', userId: 3 }, { postId: idea.id, emoji: '❤️', userId: 2 });
  addPost(2, 3, '午後の打ち合わせは15時からです', 90, { edited: true });
  addPost(2, 2, '@tanaka 確認お願いします', 20);
  addPost(2, 2, '資料はあとで共有します', 15, {
    attachments: [
      { id: 1, kind: 'image', name: '画面案.png', byteSize: 245760, url: sampleImage('画面案', '#0f766e') },
      { id: 2, kind: 'video', name: '操作の流れ.mp4', byteSize: 18874368, url: null },
    ],
  });
  // #採用（プライベート）
  addPost(3, 1, '来週の面接は3件です', 300);
  // #雑談
  addPost(4, 4, 'おすすめの本があれば教えてください', 400);
  // 返信が残っているので、消えたあとも「この投稿は削除されました」を残す
  const removed = addPost(4, 2, '（消された投稿）', 380);
  addPost(4, 1, 'この話の続きはこちらで', 370, { parentId: removed.id });
  removed.body = null;
  removed.deletedAt = minutesAgo(360);
  // DM
  addPost(5, 2, '明日の資料、少し遅れそうです', 40);
  addPost(5, 2, '夕方までには出します', 39);
  addPost(6, 1, '先日はありがとうございました', 60 * 26);
  addPost(6, 3, 'こちらこそ！', 60 * 25);
  addPost(8, 5, '今までありがとうございました', 60 * 48);
  // 読書会
  addPost(7, 3, '次回は1月10日です', 60 * 30);

  // 既読の位置：田中は #企画・DM(佐藤) に未読を残し、ほかは読み終えている
  const unreadFor = { '2:1': 2, '5:1': 2 }; // 「会話:人」→ 未読にする本体の投稿の数
  const conversationMembers = memberships.map(([conversationId, userId]) => {
    const conv = conversations.find((c) => c.id === conversationId);
    const roots = posts.filter((p) => p.conversationId === conversationId && !p.parentId);
    const unread = unreadFor[`${conversationId}:${userId}`] ?? 0;
    const lastRead = roots[roots.length - unread - 1];
    const readSeq = unread === 0 ? conv.lastSeq : lastRead ? lastRead.seq : 0;
    return { conversationId, userId, joinedSeq: 0, readSeq, maxReadSeq: readSeq, isMuted: conversationId === 4 && userId === 1 };
  });

  // メンションと返信
  const postMentions = [{ postId: posts.find((p) => p.body.startsWith('@tanaka')).id, userId: 1 }];
  const activityItems = [
    { userId: 1, postId: postMentions[0].postId, workspaceId: 1, conversationId: 2, kind: 'mention', readAt: null },
  ];
  const threadMembers = [
    { rootPostId: idea.id, userId: 1, followFromSeq: idea.seq, readSeq: idea.seq + 1 },
  ];
  // 田中はスレッドの2件目の返信を読んでいない
  activityItems.push({ userId: 1, postId: posts.find((p) => p.parentId === idea.id && p.authorId === 3).id, workspaceId: 1, conversationId: 2, kind: 'reply', readAt: null });

  return {
    version: DATA_VERSION,
    users,
    workspaces,
    workspaceMembers,
    workspaceInvites,
    conversations,
    channels,
    dms,
    conversationMembers,
    posts,
    reactions,
    postMentions,
    activityItems,
    threadMembers,
    nextIds: { user: 6, workspace: 3, conversation: 9, post: postId + 1, attachment: 3 },
    // モックだけの状態（タブどうしで共有する）
    mock: { redisDown: false, typing: [] },
  };
}

const DEMO_PASSWORD = 'password123';
