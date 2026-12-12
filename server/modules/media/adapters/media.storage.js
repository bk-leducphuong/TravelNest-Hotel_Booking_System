const { minioClient, presignClient, bucketName } = require('@platform/storage/client');

const PUBLIC_OBJECT_BASE_URL = (process.env.PUBLIC_OBJECT_BASE_URL || '').replace(/\/$/, '');
const PRESIGN_EXPIRY_SECONDS = 24 * 60 * 60;

function escapeObjectKey(objectKey) {
  return objectKey
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

/**
 * Object storage adapter for media.
 *
 * Wraps the shared MinIO/S3 client so image code never talks to the SDK
 * directly. Public URLs prefer `PUBLIC_OBJECT_BASE_URL` (the R2 custom domain
 * in production); when it is unset, a 24h presigned URL keeps local and
 * non-public buckets working without extra configuration.
 */
async function putObject(objectKey, buffer, contentType = 'application/octet-stream') {
  const info = await minioClient.putObject(bucketName, objectKey, buffer, buffer.length, {
    'Content-Type': contentType,
  });

  return {
    bucketName,
    objectKey,
    size: Number(info.size ?? buffer.length),
    etag: info.etag || null,
  };
}

async function getObjectBuffer(bucket, objectKey) {
  const stream = await minioClient.getObject(bucket || bucketName, objectKey);

  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

async function removeObject(objectKey) {
  await minioClient.removeObject(bucketName, objectKey);
}

async function statObject(objectKey) {
  const stat = await minioClient.statObject(bucketName, objectKey);
  return {
    size: Number(stat.size),
    contentType: String(stat.metaData?.['content-type'] || '').toLowerCase(),
  };
}

async function presignedUrl(objectKey, ttlSeconds = PRESIGN_EXPIRY_SECONDS) {
  return presignClient.presignedGetObject(bucketName, objectKey, ttlSeconds);
}

async function publicUrl(objectKey) {
  if (PUBLIC_OBJECT_BASE_URL) {
    return `${PUBLIC_OBJECT_BASE_URL}/${escapeObjectKey(objectKey)}`;
  }

  return presignClient.presignedGetObject(bucketName, objectKey, PRESIGN_EXPIRY_SECONDS);
}

module.exports = {
  getObjectBuffer,
  presignedUrl,
  publicUrl,
  putObject,
  removeObject,
  statObject,
  bucketName,
};
