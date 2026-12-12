/** Close only resources this suite loaded, without initializing new clients. */
async function closeAppResources() {
  const loaded = (specifier) => require.cache[require.resolve(specifier)]?.exports;
  const resources = new Set();

  for (const [file, module] of Object.entries(require.cache)) {
    if (file.includes('/modules/') && file.includes('/jobs/')) {
      const resource = module.exports;
      if (typeof resource?.closeQueues === 'function' || typeof resource?.close === 'function') {
        resources.add(resource);
      }
    }
  }

  await Promise.all(
    Array.from(resources, (resource) =>
      resource.closeQueues ? resource.closeQueues() : resource.close()
    )
  );

  loaded('@modules/notification/adapters/email-adapter')?.closeTransport?.();

  const redis = loaded('@platform/redis');
  if (redis?.isOpen) await redis.close();

  const db = loaded('@platform/database');
  if (db?.sequelize) await db.sequelize.close();
}

module.exports = { closeAppResources };
