// Forwarding a message: it is read with the source conversation's key and sealed
// again, text and files, for the destination. The server only sees ciphertext on
// both sides.
import { api } from '@/lib/client';
import { newIdempotencyKey } from '@/lib/idempotency';
import { openAttachment, uploadAttachment, type SealedAttachment } from '@/lib/attachments';
import { getCachedConversationKey } from '@/lib/e2e';
import { encryptForChannel } from '@/lib/e2eSession';
import { listChannelMembers } from '@/lib/endpoints';
import { t } from '@/lib/i18n';

export interface ForwardSource {
  channelId: string;
  postId: string;
  senderId: string;
  text: string;
  attachments?: SealedAttachment[];
}

export async function forwardMessage(source: ForwardSource, targetId: string, viewerId: string): Promise<void> {
  // Open the files first: if one cannot be read, nothing is posted.
  const sourceKey = await getCachedConversationKey(source.channelId);
  const files = [];
  for (const attachment of source.attachments ?? []) {
    if (!sourceKey) throw new Error(t('community.noEncryptionKey'));
    const opened = await openAttachment(attachment, sourceKey, {
      channelId: source.channelId, senderId: source.senderId, postId: source.postId,
    });
    files.push({ uri: opened.url, mime: opened.mime, name: opened.name });
  }

  const members = (await listChannelMembers(targetId)).data.map((m) => m.id);
  const messageId = newIdempotencyKey();
  const envelope = await encryptForChannel(targetId, viewerId, messageId, source.text, 'post', members);
  if (!envelope) throw new Error(t('community.noEncryptionKey'));
  const post = await api.post<{ id: string }>(`/channels/${targetId}/posts`, {
    kind: 'text', clientId: messageId, ciphertext: envelope.ciphertext, encryptionMeta: envelope.encryptionMeta,
  });

  if (!files.length) return;
  try {
    const key = await getCachedConversationKey(targetId);
    if (!key) throw new Error(t('community.noEncryptionKey'));
    for (const file of files) await uploadAttachment(file, key, { channelId: targetId, senderId: viewerId, postId: post.id });
  } catch (e) {
    // A forwarded message that lost its files and has no words is nothing.
    if (!source.text) await api.del(`/posts/${post.id}`).catch(() => undefined);
    throw e;
  }
}
