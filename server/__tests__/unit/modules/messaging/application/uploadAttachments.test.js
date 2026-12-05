jest.mock('@modules/media', () => ({
  uploadConversationAttachment: jest.fn(),
  removeObject: jest.fn(),
  statObject: jest.fn(),
}));

jest.mock('@modules/messaging/infrastructure/conversation.repository', () => ({
  findAccessContext: jest.fn(),
}));

jest.mock('@modules/messaging/infrastructure/message.repository', () => ({
  findExistingAttachmentKeys: jest.fn(),
}));

const mediaModule = require('@modules/media');
const messageRepository = require('@modules/messaging/infrastructure/message.repository');
const {
  storeImages,
  resolveAttachmentKeys,
} = require('@modules/messaging/application/uploadAttachments');

const CONVERSATION_ID = '33333333-3333-7333-8333-333333333333';
const SENDER_ID = '11111111-1111-7111-8111-111111111111';
const PREFIX = `messaging/${CONVERSATION_ID}/${SENDER_ID}/`;

function imageFile(overrides = {}) {
  return { buffer: Buffer.from('image-bytes'), size: 11, ...overrides };
}

function expectApiError(promise, code) {
  return expect(promise).rejects.toMatchObject({ code });
}

beforeEach(() => {
  jest.clearAllMocks();
  let uploadIndex = 0;
  mediaModule.uploadConversationAttachment.mockImplementation(async ({ file }) => {
    uploadIndex += 1;
    return {
      objectKey: `${PREFIX}upload-${uploadIndex}.png`,
      mimeType: 'image/png',
      sizeBytes: file.size,
    };
  });
  mediaModule.removeObject.mockResolvedValue();
  messageRepository.findExistingAttachmentKeys.mockResolvedValue([]);
});

describe('storeImages', () => {
  it('stores up to five images under the conversation/uploader prefix', async () => {
    const result = await storeImages({
      conversationId: CONVERSATION_ID,
      senderUserId: SENDER_ID,
      files: [imageFile(), imageFile({ size: 12 })],
    });

    expect(result).toHaveLength(2);
    expect(result[0].objectKey).toMatch(new RegExp(`^${PREFIX}upload-1\\.png$`, 'i'));
    expect(result[0]).toMatchObject({ mimeType: 'image/png', sizeBytes: 11 });
    expect(mediaModule.uploadConversationAttachment).toHaveBeenCalledTimes(2);
  });

  it('rejects more than five images', async () => {
    await expectApiError(
      storeImages({
        conversationId: CONVERSATION_ID,
        senderUserId: SENDER_ID,
        files: Array.from({ length: 6 }, () => imageFile()),
      }),
      'TOO_MANY_ATTACHMENTS'
    );
    expect(mediaModule.uploadConversationAttachment).not.toHaveBeenCalled();
  });

  it('rejects unsupported formats and removes images already stored', async () => {
    mediaModule.uploadConversationAttachment
      .mockImplementationOnce(async ({ file }) => ({
        objectKey: `${PREFIX}upload-1.png`,
        mimeType: 'image/png',
        sizeBytes: file.size,
      }))
      .mockImplementationOnce(async () => {
        const error = new Error('unsupported');
        error.code = 'UNSUPPORTED_IMAGE_FORMAT';
        throw error;
      });

    await expectApiError(
      storeImages({
        conversationId: CONVERSATION_ID,
        senderUserId: SENDER_ID,
        files: [imageFile(), imageFile()],
      }),
      'ATTACHMENT_TYPE_UNSUPPORTED'
    );
    expect(mediaModule.removeObject).toHaveBeenCalledTimes(1);
  });
});

describe('resolveAttachmentKeys', () => {
  it('accepts keys owned by the conversation/uploader', async () => {
    mediaModule.statObject.mockResolvedValue({
      size: 20,
      contentType: 'image/png',
    });

    const result = await resolveAttachmentKeys({
      conversationId: CONVERSATION_ID,
      senderUserId: SENDER_ID,
      attachmentKeys: [`${PREFIX}one.png`],
    });

    expect(result).toEqual([
      { objectKey: `${PREFIX}one.png`, mimeType: 'image/png', sizeBytes: 20 },
    ]);
  });

  it('rejects keys from another conversation', async () => {
    await expectApiError(
      resolveAttachmentKeys({
        conversationId: CONVERSATION_ID,
        senderUserId: SENDER_ID,
        attachmentKeys: ['messaging/other/user/one.png'],
      }),
      'ATTACHMENT_INVALID'
    );
  });

  it('rejects missing objects', async () => {
    mediaModule.statObject.mockRejectedValue(new Error('not found'));

    await expectApiError(
      resolveAttachmentKeys({
        conversationId: CONVERSATION_ID,
        senderUserId: SENDER_ID,
        attachmentKeys: [`${PREFIX}missing.png`],
      }),
      'ATTACHMENT_NOT_FOUND'
    );
  });

  it('rejects keys already claimed by a message', async () => {
    mediaModule.statObject.mockResolvedValue({
      size: 20,
      contentType: 'image/png',
    });
    messageRepository.findExistingAttachmentKeys.mockResolvedValue([`${PREFIX}used.png`]);

    await expectApiError(
      resolveAttachmentKeys({
        conversationId: CONVERSATION_ID,
        senderUserId: SENDER_ID,
        attachmentKeys: [`${PREFIX}used.png`],
      }),
      'ATTACHMENT_ALREADY_USED'
    );
  });
});
