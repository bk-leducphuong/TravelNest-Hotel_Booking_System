#!/usr/bin/env node
/**
 * Operational delivery replay.
 *
 * Defaults to a dry run and always excludes completed deliveries. Content is
 * the rendered snapshot pinned on the row, never a re-render with a newer
 * template.
 *
 * Usage:
 *   node scripts/notification/replay.js [--status dead] [--channel email]
 *     [--template-key payment.failed.guest] [--since 2026-11-01]
 *     [--until 2026-11-30] [--limit 100] [--apply]
 */
require('../../register-aliases');

const sequelize = require('@platform/database/connection');
const logger = require('@platform/logging');
const deliveryRepository = require('@modules/notification/repositories/delivery.repository');

function parseArgs(argv) {
  const args = { statuses: ['dead'], dryRun: true };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--apply') {
      args.dryRun = false;
    } else if (value === '--status') {
      args.statuses = [argv[index + 1]].filter(Boolean);
      index += 1;
    } else if (value === '--channel') {
      args.channel = argv[index + 1];
      index += 1;
    } else if (value === '--template-key') {
      args.templateKey = argv[index + 1];
      index += 1;
    } else if (value === '--since') {
      args.since = argv[index + 1];
      index += 1;
    } else if (value === '--until') {
      args.until = argv[index + 1];
      index += 1;
    } else if (value === '--limit') {
      args.limit = Number(argv[index + 1]);
      index += 1;
    }
  }

  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await deliveryRepository.replay(
    {
      statuses: args.statuses,
      channel: args.channel,
      templateKey: args.templateKey,
      since: args.since,
      until: args.until,
      limit: args.limit,
    },
    { dryRun: args.dryRun }
  );

  logger.info(
    { dryRun: args.dryRun, statuses: args.statuses, count: result.count },
    args.dryRun
      ? 'Notification replay dry run complete (pass --apply to enqueue)'
      : 'Notification deliveries queued for replay'
  );

  process.stdout.write(`${JSON.stringify({ dryRun: args.dryRun, ...result })}\n`);
}

main()
  .finally(async () => {
    await sequelize.close().catch(() => {});
  })
  .catch((error) => {
    logger.error({ error: error.message }, 'Notification replay failed');
    process.exitCode = 1;
  });
