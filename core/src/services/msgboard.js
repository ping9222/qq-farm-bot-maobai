const { sendMsgAsync, getUserState } = require('../utils/network');
const { types } = require('../utils/proto');

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeEntry(entry, index, profile, profileIndex = 0) {
  const time = numberValue(entry?.time);
  const base = numberValue(profile?.created_time) || numberValue(profile?.update_time) || 0;
  return {
    id: String(profileIndex) + '-' + String(base) + '-' + String(time || index),
    authorName: String(entry?.author || '').trim() || '未知用户',
    content: String(entry?.content || ''),
    time,
  };
}

function normalizeListEntry(entry, index, ownerName, targetGid) {
  const time = numberValue(entry?.time);
  const fromGid = numberValue(entry?.from_gid);
  const authorName = String(entry?.author || '').trim()
    || (fromGid > 0 && fromGid === targetGid ? ownerName : '')
    || '未知用户';
  const id = String(entry?.id || '').trim() || `message-${time || index}`;
  return {
    id,
    authorName,
    content: String(entry?.content || ''),
    time,
    replies: Array.isArray(entry?.replies)
      ? entry.replies.map((reply, replyIndex) => normalizeListEntry(reply, replyIndex, ownerName, targetGid))
      : [],
  };
}

function dedupeMessages(entries) {
  return Array.from(
    new Map(
      entries
        .filter(entry => entry.content)
        .map(entry => [
          entry.authorName + '\u0000' + entry.time + '\u0000' + entry.content,
          entry,
        ]),
    ).values(),
  );
}

async function getProfileSnapshot(targetGid) {
  const request = types.GetMsgBoardProfileRequest.create({ gid: targetGid });
  const { body } = await sendMsgAsync(
    'msgboardpb.MsgBoardService',
    'GetMsgBoardProfile',
    Buffer.from(types.GetMsgBoardProfileRequest.encode(request).finish()),
    15000,
  );
  const reply = types.GetMsgBoardProfileReply.decode(body);
  const profiles = Array.isArray(reply.profiles)
    ? reply.profiles
    : reply.profiles
      ? [reply.profiles]
      : [];
  // The live response stores the board welcome text in profile.owner. The
  // nested profile message content is often only an internal welcome_* key.
  const welcomeMessages = profiles.flatMap((profile, profileIndex) => {
    const content = String(profile?.owner || '').trim();
    if (!content || content.startsWith('welcome_')) return [];
    return [{
      id: `profile-${profileIndex}-${numberValue(profile?.update_time)}`,
      authorName: '农场主',
      content,
      time: numberValue(profile?.update_time),
    }];
  });
  const profileMessages = profiles.flatMap((profile, profileIndex) => {
    const entries = Array.isArray(profile?.messages) ? profile.messages : [];
    return entries
      .map((entry, index) => normalizeEntry(entry, index, profile, profileIndex))
      .filter(entry => !entry.content.startsWith('welcome_'));
  });
  const updatedAt = profiles.reduce(
    (latest, profile) => Math.max(latest, numberValue(profile?.update_time)),
    0,
  );
  return {
    ownerName: '',
    profileMessage: welcomeMessages[0] || profileMessages[0] || null,
    profileMessages: [...welcomeMessages, ...profileMessages],
    updatedAt,
  };
}

async function getMessageList(targetGid, ownerName) {
  const request = types.GetMessageListRequest.create({
    gid: targetGid,
    page: 1,
    page_size: 50,
  });
  const { body } = await sendMsgAsync(
    'msgboardpb.MsgBoardService',
    'GetMessageList',
    Buffer.from(types.GetMessageListRequest.encode(request).finish()),
    15000,
  );
  const reply = types.GetMessageListReply.decode(body);
  const entries = Array.isArray(reply.messages) ? reply.messages : [];
  return {
    messages: entries.map((entry, index) => normalizeListEntry(entry, index, ownerName, targetGid)),
    updatedAt: numberValue(reply.profile?.update_time),
  };
}

async function getMsgBoardProfile(gid = 0) {
  const targetGid = numberValue(gid) || numberValue(getUserState().gid);
  if (targetGid <= 0) throw new Error('缺少留言板 GID');

  const profile = await getProfileSnapshot(targetGid);
  let list = { messages: [], updatedAt: 0 };
  try {
    // The profile RPC only contains the board preview. The list RPC contains
    // messages left by friends and is the authoritative view for this page.
    list = await getMessageList(targetGid, profile.ownerName);
  }
  catch {
    // Keep the preview usable if the optional list request is temporarily unavailable.
  }
  const messages = dedupeMessages(list.messages.length ? list.messages : profile.profileMessages);
  const updatedAt = Math.max(
    profile.updatedAt,
    list.updatedAt,
    ...messages.map(message => numberValue(message.time)),
  );
  return {
    gid: targetGid,
    ownerName: profile.ownerName,
    profileMessage: profile.profileMessage,
    updatedAt,
    messages,
  };
}

async function postMsgBoardMessage(content, gid = 0) {
  const targetGid = numberValue(gid) || numberValue(getUserState().gid);
  if (targetGid <= 0) throw new Error('缺少留言板 GID');
  const text = String(content || '').trim();
  if (!text) throw new Error('留言内容不能为空');
  if (text.length > 120) throw new Error('留言内容不能超过 120 个字符');

  const fromGid = numberValue(getUserState().gid) || targetGid;
  const request = types.PostMessageRequest.create({
    gid: targetGid,
    from_gid: fromGid,
    content: text,
    message_type: 1,
  });
  const { body } = await sendMsgAsync(
    'msgboardpb.MsgBoardService',
    'PostMessage',
    Buffer.from(types.PostMessageRequest.encode(request).finish()),
    15000,
  );
  let message = null;
  if (body?.length) {
    try {
      message = types.PostMessageReply.decode(body).message || null;
    }
    catch {
      // The server may return a newer message shape; the successful RPC is enough.
    }
  }
  return { gid: targetGid, content: text, message };
}

async function setMsgBoardProfile(content, gid = 0) {
  const targetGid = numberValue(gid) || numberValue(getUserState().gid);
  if (targetGid <= 0) throw new Error('缺少留言板 GID');
  const text = String(content || '').trim();
  if (!text) throw new Error('欢迎语不能为空');
  if (text.length > 120) throw new Error('欢迎语不能超过 120 个字符');

  const request = types.SetMsgBoardProfileRequest.create({ gid: targetGid, content: text });
  const { body } = await sendMsgAsync(
    'msgboardpb.MsgBoardService',
    'SetMsgBoardProfile',
    Buffer.from(types.SetMsgBoardProfileRequest.encode(request).finish()),
    15000,
  );
  let profile = null;
  if (body?.length) {
    try {
      profile = types.SetMsgBoardProfileReply.decode(body).profile || null;
    }
    catch {
      // The server may return a newer profile shape; the successful RPC is enough.
    }
  }
  return { gid: targetGid, content: text, profile };
}

async function postMsgBoardReply(messageId, content, replyId = '', gid = 0) {
  const targetGid = numberValue(gid) || numberValue(getUserState().gid);
  if (targetGid <= 0) throw new Error('缺少留言板 GID');
  const targetMessageId = String(messageId || '').trim();
  if (!targetMessageId) throw new Error('缺少留言 ID');
  const text = String(content || '').trim();
  if (!text) throw new Error('回复内容不能为空');
  if (text.length > 120) throw new Error('回复内容不能超过 120 个字符');

  const request = types.PostReplyRequest.create({
    message_id: targetMessageId,
    gid: targetGid,
    content: text,
    reply_id: String(replyId || '').trim(),
  });
  const { body } = await sendMsgAsync(
    'msgboardpb.MsgBoardService',
    'PostReply',
    Buffer.from(types.PostReplyRequest.encode(request).finish()),
    15000,
  );
  let reply = null;
  if (body?.length) {
    try {
      reply = types.PostReplyReply.decode(body).reply || null;
    }
    catch {
      // The server may return a newer reply shape; the successful RPC is enough.
    }
  }
  return { gid: targetGid, messageId: targetMessageId, content: text, reply };
}

module.exports = { getMsgBoardProfile, postMsgBoardMessage, setMsgBoardProfile, postMsgBoardReply };
