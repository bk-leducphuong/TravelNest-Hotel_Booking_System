/**
 * OpenAPI documentation extracted from the media image routes.
 *
 * Kept separate from the router so route files read as routing. swagger-jsdoc
 * discovers this file through the `apis` glob in config/swagger.config.js.
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     ImageVariant:
 *       type: object
 *       properties:
 *         url:
 *           type: string
 *           description: |
 *             Variant object key. Clients prepend the media base URL
 *             (VITE_MINIO_URL / NUXT_PUBLIC_MEDIA_BASE).
 *           example: "hotel/123/image_medium.webp"
 *         width:
 *           type: integer
 *           description: Image width in pixels
 *           example: 150
 *         height:
 *           type: integer
 *           description: Image height in pixels
 *           example: 150
 *         fileSize:
 *           type: integer
 *           description: File size in bytes
 *           example: 12345
 *     Image:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *           description: Unique image identifier (UUIDv7)
 *           example: "019c7c18-a27e-71f6-839e-5998c2dc8976"
 *         originalFilename:
 *           type: string
 *           description: Original filename of uploaded image
 *           example: "hotel_lobby.jpg"
 *         fileSize:
 *           type: integer
 *           description: Original file size in bytes
 *           example: 2457600
 *         mimeType:
 *           type: string
 *           description: MIME type of the image
 *           example: "image/jpeg"
 *         width:
 *           type: integer
 *           nullable: true
 *           description: Original image width in pixels
 *           example: 1920
 *         height:
 *           type: integer
 *           nullable: true
 *           description: Original image height in pixels
 *           example: 1080
 *         isPrimary:
 *           type: boolean
 *           description: Whether this is the primary image for the entity
 *           example: true
 *         displayOrder:
 *           type: integer
 *           description: Display order (lower numbers displayed first)
 *           example: 0
 *         status:
 *           type: string
 *           enum: [processing, active, deleted]
 *           description: |
 *             Image processing status:
 *             - `processing`: Image is being processed (generating variants)
 *             - `active`: Image is ready and available
 *             - `deleted`: Image has been soft deleted
 *           example: "active"
 *         uploadedAt:
 *           type: string
 *           format: date-time
 *           description: Timestamp when image was uploaded
 *           example: "2026-02-21T00:28:35.214Z"
 *         url:
 *           type: string
 *           description: |
 *             Original image object key. Clients prepend the media base URL
 *             (VITE_MINIO_URL / NUXT_PUBLIC_MEDIA_BASE).
 *           example: "hotel/123/image.jpg"
 *         variants:
 *           type: object
 *           description: |
 *             Image variants keyed by type. Media v1 generates only
 *             `medium_webp` (800px max, WebP q80).
 *           properties:
 *             medium_webp:
 *               $ref: '#/components/schemas/ImageVariant'
 *     ImageUploadResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *           example: "Image uploaded successfully"
 *         data:
 *           type: object
 *           properties:
 *             id:
 *               type: string
 *               format: uuid
 *               example: "019c7c18-a27e-71f6-839e-5998c2dc8976"
 *             entityType:
 *               type: string
 *               enum: [hotel, room, review, user_avatar, city, country]
 *               example: "hotel"
 *             entityId:
 *               type: string
 *               format: uuid
 *               example: "019c4592-457b-7872-9e2f-2a50ff6b9bbf"
 *             originalFilename:
 *               type: string
 *               example: "hotel_lobby.jpg"
 *             fileSize:
 *               type: integer
 *               example: 2457600
 *             mimeType:
 *               type: string
 *               example: "image/jpeg"
 *             isPrimary:
 *               type: boolean
 *               example: true
 *             status:
 *               type: string
 *               enum: [processing]
 *               example: "processing"
 *             message:
 *               type: string
 *               example: "Image uploaded and queued for processing"
 *     ImagesListResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *           example: "Images retrieved successfully"
 *         data:
 *           type: object
 *           properties:
 *             count:
 *               type: integer
 *               description: Total number of images for this entity
 *               example: 5
 *             images:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Image'
 *     ImageDeleteResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *           example: "Image deleted successfully"
 *         data:
 *           type: object
 *           properties:
 *             id:
 *               type: string
 *               format: uuid
 *               example: "019c7c18-a27e-71f6-839e-5998c2dc8976"
 *             message:
 *               type: string
 *               example: "Image deleted successfully"
 *     SetPrimaryImageResponse:
 *       type: object
 *       properties:
 *         success:
 *           type: boolean
 *           example: true
 *         message:
 *           type: string
 *           example: "Primary image set successfully"
 *         data:
 *           type: object
 *           properties:
 *             id:
 *               type: string
 *               format: uuid
 *               example: "019c7c18-a27e-71f6-839e-5998c2dc8976"
 *             message:
 *               type: string
 *               example: "Primary image set successfully"
 */

/**
 * @swagger
 * /images/{entityType}/{entityId}:
 *   get:
 *     summary: Get all images for an entity
 *     description: |
 *       Retrieve all active images for a specific entity (hotel, room, review, or user avatar).
 *       `url` and variant `url` values are object keys; clients prepend the media base URL.
 *
 *       **Image Variants:**
 *       Media v1 generates one variant, `medium_webp` (800px max, WebP q80). More
 *       variants are a follow-up, not part of the current contract.
 *     tags:
 *       - Images
 *     parameters:
 *       - in: path
 *         name: entityType
 *         required: true
 *         schema:
 *           type: string
 *           enum: [hotel, room, review, user_avatar, city, country]
 *         description: Type of entity to get images for
 *         example: hotel
 *       - in: path
 *         name: entityId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: ID of the entity
 *         example: "019c4592-457b-7872-9e2f-2a50ff6b9bbf"
 *     responses:
 *       200:
 *         description: Images retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ImagesListResponse'
 *       400:
 *         description: Invalid entity type or entity ID
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         description: Failed to retrieve images
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */

/**
 * @swagger
 * /images/{entityType}/{entityId}:
 *   post:
 *     summary: Upload an image for an entity
 *     description: |
 *       Upload a new image for a specific entity. The image will be:
 *       1. Validated and inspected with sharp
 *       2. Uploaded to MinIO/S3 storage
 *       3. Saved to database with status `processing`
 *       4. Enqueued on BullMQ for background processing
 *       5. Worker generates the `medium_webp` variant and sets status to `active`
 *
 *       **Supported Formats:**
 *       - JPEG (.jpg, .jpeg)
 *       - PNG (.png)
 *       - WebP (.webp)
 *       - GIF (.gif)
 *       - AVIF (.avif)
 *
 *       **Primary Image:**
 *       Set `is_primary: true` to designate this as the main image. Only one image per entity can be primary.
 *
 *       **Processing Time:**
 *       Background processing typically takes a few seconds per image. A
 *       reconcile sweep retries anything stuck in `processing`.
 *     tags:
 *       - Images
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: entityType
 *         required: true
 *         schema:
 *           type: string
 *           enum: [hotel, room, review, user_avatar, city, country]
 *         description: Type of entity to upload image for
 *         example: hotel
 *       - in: path
 *         name: entityId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: ID of the entity
 *         example: "019c4592-457b-7872-9e2f-2a50ff6b9bbf"
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - file
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: Image file to upload (JPEG, PNG, WebP, GIF, or AVIF)
 *               is_primary:
 *                 type: boolean
 *                 default: false
 *                 description: Set this image as the primary image for the entity
 *                 example: true
 *           encoding:
 *             file:
 *               contentType: image/jpeg, image/png, image/webp, image/gif, image/avif
 *     responses:
 *       201:
 *         description: Image uploaded successfully and queued for processing
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ImageUploadResponse'
 *       400:
 *         description: Invalid request (no file, invalid entity type, etc.)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Unauthorized - authentication required
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *       403:
 *         description: You do not have permission to manage images for this entity
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *       500:
 *         description: Upload failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */

/**
 * @swagger
 * /images/{entityType}/{entityId}/primary/{imageId}:
 *   put:
 *     summary: Set an image as primary for an entity
 *     description: |
 *       Designate a specific image as the primary (main) image for an entity.
 *       This will automatically unset any previously primary image for the same entity.
 *
 *       **Requirements:**
 *       - Image must exist and belong to the specified entity
 *       - Image status must be `active` (not `processing` or `deleted`)
 *       - Only one image per entity can be primary at a time
 *
 *       **Use Cases:**
 *       - Hotel: Main photo displayed in search results
 *       - Room: Featured room photo
 *       - Review: Main review photo
 *       - User Avatar: Profile picture
 *     tags:
 *       - Images
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: entityType
 *         required: true
 *         schema:
 *           type: string
 *           enum: [hotel, room, review, user_avatar, city, country]
 *         description: Type of entity
 *         example: hotel
 *       - in: path
 *         name: entityId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: ID of the entity
 *         example: "019c4592-457b-7872-9e2f-2a50ff6b9bbf"
 *       - in: path
 *         name: imageId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: ID of the image to set as primary
 *         example: "019c7c18-a27e-71f6-839e-5998c2dc8976"
 *     responses:
 *       200:
 *         description: Primary image set successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SetPrimaryImageResponse'
 *       400:
 *         description: Invalid request (image not active, etc.)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Unauthorized - authentication required
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *       403:
 *         description: You do not have permission to manage images for this entity
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *       404:
 *         description: Image not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         description: Failed to set primary image
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */

/**
 * @swagger
 * /images/{id}:
 *   delete:
 *     summary: Delete an image (soft delete)
 *     description: |
 *       Soft delete an image by setting its status to `deleted`.
 *       The image and its variants remain in MinIO and the database but are no longer accessible via the API.
 *
 *       **Soft Delete vs Hard Delete:**
 *       - **Soft Delete** (this endpoint): Status set to `deleted`, files remain in storage
 *       - **Hard Delete** (admin only): Permanently removes files from MinIO and database records
 *
 *       **Note:**
 *       - Deleted images can be recovered by updating the status back to `active` (admin operation)
 *       - A cleanup job may permanently delete old soft-deleted images after a retention period
 *       - Variants are not deleted from storage but become inaccessible
 *     tags:
 *       - Images
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: ID of the image to delete
 *         example: "019c7c18-a27e-71f6-839e-5998c2dc8976"
 *     responses:
 *       200:
 *         description: Image deleted successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ImageDeleteResponse'
 *       400:
 *         description: Image already deleted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       401:
 *         description: Unauthorized - authentication required
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *       403:
 *         description: You do not have permission to manage images for this entity
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 *       404:
 *         description: Image not found
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 *       500:
 *         description: Failed to delete image
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
