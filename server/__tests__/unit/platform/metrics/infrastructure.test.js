const { EventEmitter } = require('events');
const { createMetrics } = require('@platform/metrics');
const {
  acquisitionFailureReason,
  createPoolGauges,
  instrumentSequelizeAcquisition,
} = require('@platform/metrics/infrastructure/pool.metrics');
const { instrumentWorker } = require('@platform/metrics/infrastructure/queue.metrics');
const {
  QUEUE_STATES,
  createQueueGauges,
} = require('@platform/metrics/infrastructure/queue-depth.metrics');

function registry() {
  return createMetrics({ collectDefault: false }).registry;
}

describe('platform/metrics pool gauges', () => {
  it('renders the pool state from the live getter', async () => {
    const reg = registry();
    const pool = { using: 3, available: 2, waiting: 1, maxSize: 10 };
    createPoolGauges(reg, () => pool);

    const body = await reg.metrics();
    expect(body).toContain('db_pool_connections{state="used"} 3');
    expect(body).toContain('db_pool_connections{state="idle"} 2');
    expect(body).toContain('db_pool_connections{state="waiting"} 1');
    expect(body).toContain('db_pool_connections_max 10');
  });

  it('omits series while the pool is not created yet', async () => {
    const reg = registry();
    createPoolGauges(reg, () => undefined);

    const body = await reg.metrics();
    expect(body).not.toContain('db_pool_connections{state=');
  });
});

describe('platform/metrics pool acquisition latency', () => {
  function fakeSequelize(getConnection) {
    return { connectionManager: { getConnection } };
  }

  it('times successful acquisitions without changing what the caller receives', async () => {
    const metrics = createMetrics({ collectDefault: false });
    const connection = { id: 'conn-1' };
    const sequelize = fakeSequelize(async () => connection);
    instrumentSequelizeAcquisition(sequelize, { metrics });

    await expect(sequelize.connectionManager.getConnection({ type: 'read' })).resolves.toBe(
      connection
    );

    const body = await metrics.registry.metrics();
    expect(body).toContain('db_pool_acquisition_duration_seconds_count 1');
    expect(body).not.toContain('db_pool_acquisition_errors_total{');
  });

  it('records failed acquisitions by bounded reason and rethrows the same error', async () => {
    const metrics = createMetrics({ collectDefault: false });
    const timeout = Object.assign(new Error('ResourceRequest timed out'), {
      name: 'TimeoutError',
    });
    const sequelize = fakeSequelize(async () => {
      throw timeout;
    });
    instrumentSequelizeAcquisition(sequelize, { metrics });

    await expect(sequelize.connectionManager.getConnection()).rejects.toBe(timeout);

    const body = await metrics.registry.metrics();
    expect(body).toContain('db_pool_acquisition_duration_seconds_count 1');
    expect(body).toContain('db_pool_acquisition_errors_total{reason="timeout"} 1');
  });

  it('wraps getConnection once per Sequelize instance', async () => {
    const metrics = createMetrics({ collectDefault: false });
    let calls = 0;
    const sequelize = fakeSequelize(async () => {
      calls += 1;
      return 'conn';
    });

    instrumentSequelizeAcquisition(sequelize, { metrics });
    instrumentSequelizeAcquisition(sequelize, { metrics });
    await sequelize.connectionManager.getConnection();

    expect(calls).toBe(1);
    const body = await metrics.registry.metrics();
    expect(body).toContain('db_pool_acquisition_duration_seconds_count 1');
  });

  it('maps error text into a small reason set', () => {
    expect(acquisitionFailureReason(new Error('ResourceRequest timed out'))).toBe('timeout');
    expect(
      acquisitionFailureReason({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' })
    ).toBe('connection');
    expect(acquisitionFailureReason(new Error('something odd'))).toBe('other');
  });
});

describe('platform/metrics worker instrumentation', () => {
  it('separates queue wait from attempt duration and counts outcomes', async () => {
    const metrics = createMetrics({ collectDefault: false });
    const worker = new EventEmitter();
    worker.name = 'holdExpiry';
    instrumentWorker(worker, undefined, metrics);

    const job = {
      name: 'scan-expired-holds',
      timestamp: 1000,
      processedOn: 4000,
      finishedOn: 4500,
    };
    worker.emit('completed', job);
    worker.emit('failed', { ...job, finishedOn: 5000 });
    worker.emit('stalled', 'job-1');

    const body = await metrics.registry.metrics();
    expect(body).toContain(
      'bullmq_job_wait_seconds_count{queue="holdExpiry",job_name="scan-expired-holds"} 2'
    );
    expect(body).toContain(
      'job_duration_seconds_count{queue="holdExpiry",job_name="scan-expired-holds",status="completed"} 1'
    );
    expect(body).toContain(
      'job_duration_seconds_count{queue="holdExpiry",job_name="scan-expired-holds",status="failed"} 1'
    );
    expect(body).toContain('bullmq_job_outcomes_total{queue="holdExpiry",status="completed"} 1');
    expect(body).toContain('bullmq_job_outcomes_total{queue="holdExpiry",status="failed"} 1');
    expect(body).toContain('bullmq_job_outcomes_total{queue="holdExpiry",status="stalled"} 1');
  });
});

describe('platform/metrics queue depth gauges', () => {
  it('does not track the ever-growing completed bucket', () => {
    expect(QUEUE_STATES).not.toContain('completed');
    expect(QUEUE_STATES).toContain('failed');
  });

  it('exports job counts by queue and state', async () => {
    const reg = registry();
    const queue = {
      name: 'holdExpiry',
      getJobCounts: async () => ({
        waiting: 4,
        active: 1,
        delayed: 2,
        failed: 3,
        paused: 0,
        completed: 999,
      }),
    };
    createQueueGauges(reg, () => [queue]);

    const body = await reg.metrics();
    expect(body).toContain('bullmq_queue_jobs{queue="holdExpiry",state="waiting"} 4');
    expect(body).toContain('bullmq_queue_jobs{queue="holdExpiry",state="active"} 1');
    expect(body).toContain('bullmq_queue_jobs{queue="holdExpiry",state="delayed"} 2');
    expect(body).toContain('bullmq_queue_jobs{queue="holdExpiry",state="failed"} 3');
    expect(body).toContain('bullmq_queue_jobs{queue="holdExpiry",state="paused"} 0');
    expect(body).not.toContain('state="completed"');
  });

  it('keeps scraping when one queue fails', async () => {
    const reg = registry();
    const queues = [
      { name: 'broken', getJobCounts: async () => Promise.reject(new Error('redis down')) },
      { name: 'healthy', getJobCounts: async () => ({ waiting: 2 }) },
    ];
    createQueueGauges(reg, () => queues);

    const body = await reg.metrics();
    expect(body).not.toContain('queue="broken"');
    expect(body).toContain('bullmq_queue_jobs{queue="healthy",state="waiting"} 2');
  });
});
