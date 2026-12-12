/**
 * Formatting helpers for health checks (pure).
 */

/**
 * Format a byte count as a human-readable string.
 */
function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';

  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return `${Math.round((bytes / Math.pow(k, i)) * 100) / 100} ${sizes[i]}`;
}

/**
 * Normalize a `Promise.allSettled` result into a check result.
 */
function formatCheckResult(result) {
  if (result.status === 'fulfilled') {
    return result.value;
  }

  return {
    status: 'unhealthy',
    message: 'Health check failed',
    error: result.reason?.message || 'Unknown error',
  };
}

/**
 * Process uptime. Captured at module load, which matches the previous
 * per-process service instance.
 */
const START_TIME = Date.now();

function getUptime() {
  const uptimeSeconds = Math.floor((Date.now() - START_TIME) / 1000);
  const days = Math.floor(uptimeSeconds / 86400);
  const hours = Math.floor((uptimeSeconds % 86400) / 3600);
  const minutes = Math.floor((uptimeSeconds % 3600) / 60);
  const seconds = uptimeSeconds % 60;

  return {
    seconds: uptimeSeconds,
    formatted: `${days}d ${hours}h ${minutes}m ${seconds}s`,
  };
}

module.exports = { formatBytes, formatCheckResult, getUptime };
