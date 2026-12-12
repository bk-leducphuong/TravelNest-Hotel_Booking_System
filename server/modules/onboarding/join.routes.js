const express = require('express');
const { authenticate } = require('@platform/auth/auth.middleware');
const upload = require('@platform/http/upload');
const validate = require('@platform/http/validate.middleware');
const mediaModule = require('@modules/media');
const joinSchema = require('./guest.schema');
const { submitJoinForm, uploadPhotos } = require('./join.controller');
const router = express.Router();

const MAX_JOIN_PHOTOS = mediaModule.MAX_JOIN_PHOTOS;
const MAX_JOIN_UPLOAD_BYTES = mediaModule.MAX_JOIN_UPLOAD_BYTES;

/** Reject an oversized multipart body before multer buffers it. */
function limitJoinUploadSize(req, res, next) {
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > MAX_JOIN_UPLOAD_BYTES) {
    return res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: `Join photo upload exceeds ${Math.round(
          MAX_JOIN_UPLOAD_BYTES / (1024 * 1024)
        )} MB`,
      },
    });
  }

  return next();
}

// root route: /api/join
// All routes require authentication (admin/partner)
router.use(authenticate);

/**
 * POST /api/join
 * Submit join form (become a partner)
 * Creates or updates hotel, creates room, and initializes room inventory
 */
router.post('/', validate(joinSchema.submitJoinForm), submitJoinForm);

/**
 * POST /api/join/photos
 * Upload and process hotel/room photos
 */
router.post(
  '/photos',
  limitJoinUploadSize,
  upload.array('images', MAX_JOIN_PHOTOS),
  validate(joinSchema.uploadPhotos),
  uploadPhotos
);

module.exports = router;
