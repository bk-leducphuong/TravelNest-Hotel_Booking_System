const ApiError = require('@utils/ApiError');
const mediaModule = require('@modules/media');

const { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES } = require('../constants');
const conversationRepository = require('../infrastructure/conversation.repository');
const messageRepository = require('../infrastructure/message.repository');

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);

function attachmentPrefix(conversationId, senderUserId) {
  return `messaging/${conversationId}/${senderUserId}/`;
}

function assertOpen(conversation) {
  if (conversation.status !== 'open') {
    throw new ApiError(409, 'CONVERSATION_CLOSED', 'This conversation is closed.');
  }
}

async function accessForGuest({ userId, conversationId }) {
  const conversation = await conversationRepository.findAccessContext(conversationId);
  if (!conversation || String(conversation.guest_user_id) !== String(userId)) {
    throw new ApiError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
  }
  assertOpen(conversation);
  return conversation;
}

async function accessForHotel({ hotelId, conversationId }) {
  const conversation = await conversationRepository.findAccessContext(conversationId);
  if (!conversation || String(conversation.hotel_id) !== String(hotelId)) {
    throw new ApiError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
  }
  assertOpen(conversation);
  return conversation;
}

async function storeImages({ conversationId, senderUserId, files = [] }) {
  if (!files.length) {
    throw new ApiError(400, 'ATTACHMENT_REQUIRED', 'Select at least one image.');
  }
  if (files.length > MAX_ATTACHMENTS) {
    throw new ApiError(
      400,
      'TOO_MANY_ATTACHMENTS',
      `A message can include at most ${MAX_ATTACHMENTS} images.`
    );
  }

  const uploaded = [];

  try {
    for (const file of files) {
      const size = file.buffer?.length || 0;
      if (!size) {
        throw new ApiError(400, 'ATTACHMENT_INVALID', 'The uploaded image is empty.');
      }
      if (size > MAX_ATTACHMENT_BYTES) {
        throw new ApiError(400, 'ATTACHMENT_TOO_LARGE', 'Each image must be 10 MB or smaller.');
      }

      let stored;
      try {
        stored = await mediaModule.uploadConversationAttachment({
          conversationId,
          senderUserId,
          file,
          allowedFormats: ALLOWED_FORMATS,
        });
      } catch (error) {
        if (error.code === 'INVALID_FILE') {
          throw new ApiError(400, 'ATTACHMENT_INVALID', 'The uploaded file is not a valid image.');
        }
        if (error.code === 'UNSUPPORTED_IMAGE_FORMAT') {
          throw new ApiError(
            400,
            'ATTACHMENT_TYPE_UNSUPPORTED',
            'Only JPEG, PNG, WebP and GIF images are supported.'
          );
        }
        throw error;
      }

      uploaded.push({
        objectKey: stored.objectKey,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
      });
    }
  } catch (error) {
    await Promise.all(
      uploaded.map((attachment) => mediaModule.removeObject(attachment.objectKey).catch(() => null))
    );
    throw error;
  }

  return uploaded;
}

async function uploadGuestAttachments({ userId, conversationId, files }) {
  await accessForGuest({ userId, conversationId });
  return storeImages({ conversationId, senderUserId: userId, files });
}

async function uploadHotelAttachments({ hotelId, senderUserId, conversationId, files }) {
  await accessForHotel({ hotelId, conversationId });
  return storeImages({ conversationId, senderUserId, files });
}

/**
 * Validate the keys a client claims when sending a message. Keys are scoped to
 * the conversation and uploader, must still exist in MinIO, and can be used by
 * only one message.
 */
async function resolveAttachmentKeys({ conversationId, senderUserId, attachmentKeys = [] }) {
  const keys = attachmentKeys.map((key) => String(key || '').trim()).filter(Boolean);
  if (!keys.length) {
    return [];
  }
  if (keys.length > MAX_ATTACHMENTS) {
    throw new ApiError(
      400,
      'TOO_MANY_ATTACHMENTS',
      `A message can include at most ${MAX_ATTACHMENTS} images.`
    );
  }
  if (new Set(keys).size !== keys.length) {
    throw new ApiError(400, 'ATTACHMENT_DUPLICATE', 'The same image was attached twice.');
  }

  const prefix = attachmentPrefix(conversationId, senderUserId);
  const resolved = [];

  for (const key of keys) {
    if (!key.startsWith(prefix)) {
      throw new ApiError(400, 'ATTACHMENT_INVALID', 'The attachment does not belong to this chat.');
    }

    const stat = await mediaModule.statObject(key).catch(() => null);
    if (!stat) {
      throw new ApiError(400, 'ATTACHMENT_NOT_FOUND', 'The uploaded image could not be found.');
    }

    const mimeType = stat.contentType;
    if (!mimeType.startsWith('image/')) {
      throw new ApiError(400, 'ATTACHMENT_INVALID', 'The attachment is not an image.');
    }
    if (Number(stat.size) > MAX_ATTACHMENT_BYTES) {
      throw new ApiError(400, 'ATTACHMENT_TOO_LARGE', 'Each image must be 10 MB or smaller.');
    }

    resolved.push({
      objectKey: key,
      mimeType,
      sizeBytes: Number(stat.size),
    });
  }

  const used = await messageRepository.findExistingAttachmentKeys(
    resolved.map((row) => row.objectKey)
  );
  if (used.length) {
    throw new ApiError(400, 'ATTACHMENT_ALREADY_USED', 'That image is already part of a message.');
  }

  return resolved;
}

module.exports = {
  uploadGuestAttachments,
  uploadHotelAttachments,
  resolveAttachmentKeys,
  storeImages,
  attachmentPrefix,
};
