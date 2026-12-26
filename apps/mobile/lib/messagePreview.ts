// The line under a conversation on the notification screen. The server only has
// ciphertext; it is opened here, on the device that holds the key.
import { threadAad } from '@/lib/e2e';
import { decryptRow } from '@/lib/e2eSession';
import type { FeedConversation } from '@/lib/endpoints';

/** The message text, or null when this device cannot read it. */
export async function openPreview({ channelId, last }: FeedConversation): Promise<string | null> {
  if (!last.ciphertext) return last.body;
  try {
    return await decryptRow(
      channelId,
      { id: last.clientId ?? last.postId, senderId: last.senderId, ciphertext: last.ciphertext },
      'post',
      [],
      last.parentId ? threadAad(last.parentId) : undefined,
    );
  } catch {
    return null;
  }
}
