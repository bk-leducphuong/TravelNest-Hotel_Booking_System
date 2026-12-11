const logger = require('@config/logger.config');
const { publish } = require('@platform/realtime/publisher');

const { toMessageDto } = require('../application/serializers');
const { withAttachmentUrls } = require('../application/attachmentUrls');

/**
 * Best-effort realtime fanout for messaging.
 *
 * Persistence happens before this is called, so a failure here only means the
 * recipient sees the message on their next fetch - it never loses data. The
 * publisher uses the process's configured transport (Socket.IO in the API,
 * Redis emitter in the worker), so this module does not need to know whether
 * a Socket.IO server exists in the current process.
 */

function messageRoom(conversationId) {
  return `conversation_${conversationId}`;
}

function deliver(event, room, payload, namespace) {
  publish({ targets: [{ namespace, room }], event, payload })
    .then((result) => {
      if (!result.published) {
        logger.warn({ event, room, namespace, reason: result.reason }, 'Chat socket emit dropped');
      }
    })
    .catch((error) => {
      logger.warn({ error: error.message, event, room, namespace }, 'Chat socket emit failed');
    });
}

/**
 * Emit a committed message to both participants' namespaces and raise the
 * recipient's unread badge.
 */
async function emitNewMessage({ conversation, message }) {
  const payload = await withAttachmentUrls(toMessageDto(message));
  if (!payload) {
    return;
  }

  const room = messageRoom(conversation.id);

  deliver('chat:message', room, payload, '/user');
  deliver('chat:message', room, payload, '/property');

  const activity = {
    conversationId: conversation.id,
    lastMessageSeq: payload.seq,
    lastMessagePreview: payload.body.slice(0, 160),
  };

  if (payload.senderSide !== 'guest') {
    deliver('chat:activity', `user_${conversation.guest_user_id}`, activity, '/user');
  }
  if (payload.senderSide !== 'hotel') {
    deliver('chat:activity', `hotel_${conversation.hotel_id}`, activity, '/property');
  }
}

function emitReadReceipt({ conversation, readerUserId, lastReadSeq }) {
  const payload = { conversationId: conversation.id, userId: readerUserId, lastReadSeq };

  const room = messageRoom(conversation.id);
  deliver('chat:read', room, payload, '/user');
  deliver('chat:read', room, payload, '/property');
}

/**
 * Tell the guest's other tabs that a thread left their inbox. `chat:read`
 * refreshes the header badge, which no longer counts the hidden thread.
 */
function emitConversationDeleted({ conversation, guestUserId }) {
  const userRoom = `user_${guestUserId}`;

  deliver('chat:deleted', userRoom, { conversationId: conversation.id }, '/user');
  deliver(
    'chat:read',
    userRoom,
    {
      conversationId: conversation.id,
      userId: guestUserId,
      lastReadSeq: Number(conversation.last_message_seq || 0),
    },
    '/user'
  );
}

module.exports = { emitNewMessage, emitReadReceipt, emitConversationDeleted, messageRoom };
