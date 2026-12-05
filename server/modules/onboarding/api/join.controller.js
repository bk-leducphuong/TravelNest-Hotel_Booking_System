const logger = require('@config/logger.config');
const joinService = require('../application/join.service');

/**
 * Join Controller - HTTP ↔ business mapping
 * Follows RESTful API standards
 * Handles partner registration (become a partner)
 */

/**
 * POST /api/join
 * Submit join form (become a partner)
 */
const submitJoinForm = async (req, res) => {
  const ownerId = req.user.id;
  const { joinFormData } = req.body;

  // Support both nested joinFormData and flat structure
  const formData = joinFormData || req.body;

  const result = await joinService.submitJoinForm(ownerId, formData);

  res.status(201).json({
    data: {
      hotel_id: result.hotel_id,
      room_id: result.room_id,
      message: 'Join form submitted successfully',
    },
  });
};

/**
 * POST /api/join/photos
 * Upload and process hotel/room photos
 */
const uploadPhotos = async (req, res) => {
  const { hotel_id, room_id } = req.body;

  if (!hotel_id || !room_id) {
    return res.status(400).json({
      error: {
        code: 'MISSING_PARAMETERS',
        message: 'hotel_id and room_id are required',
      },
    });
  }

  if (!req.files || req.files.length === 0) {
    return res.status(400).json({
      error: {
        code: 'NO_FILES_UPLOADED',
        message: 'No files uploaded',
      },
    });
  }

  const result = await joinService.uploadPhotos(req.user.id, hotel_id, room_id, req.files);

  res.status(201).json({
    data: {
      message: 'Photos uploaded and queued for AVIF processing',
      imageUrls: result.imageUrls,
      imageIds: result.imageIds,
      count: result.count,
      status: result.status,
    },
  });
};

module.exports = {
  submitJoinForm,
  uploadPhotos,
};
