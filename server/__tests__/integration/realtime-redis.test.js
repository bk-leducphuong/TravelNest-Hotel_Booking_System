const http = require('http');

const { io: createSocketClient } = require('socket.io-client');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const { Emitter } = require('@socket.io/redis-emitter');

const redisClient = require('@platform/redis');

const KEY = `travelnest:test:${Date.now()}`;
const ROOM = 'room_1';

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function listen(server) {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function closeSocketIo(io) {
  return new Promise((resolve) => io.close(resolve));
}

function connectClient(port) {
  return new Promise((resolve, reject) => {
    const client = createSocketClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      reconnection: false,
      timeout: 5000,
    });
    client.once('connect', () => resolve(client));
    client.once('connect_error', reject);
  });
}

async function waitForRedis() {
  if (redisClient.isReady) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Redis did not become ready')), 5000);
    redisClient.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function buildServer() {
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  const pubClient = redisClient.duplicate();
  const subClient = redisClient.duplicate();

  pubClient.on('error', () => {});
  subClient.on('error', () => {});
  await Promise.all([pubClient.connect(), subClient.connect()]);
  io.adapter(createAdapter(pubClient, subClient, { key: KEY }));
  io.on('connection', (socket) => {
    socket.join(ROOM);
  });

  const port = await listen(httpServer);
  return { httpServer, io, pubClient, subClient, port };
}

describe('realtime Redis fanout (live Redis)', () => {
  jest.setTimeout(20000);

  let serverA;
  let serverB;
  let clientA;
  let clientB;
  let emitterClient;

  beforeAll(async () => {
    await waitForRedis();
    serverA = await buildServer();
    serverB = await buildServer();
    clientA = await connectClient(serverA.port);
    clientB = await connectClient(serverB.port);
    emitterClient = redisClient.duplicate();
    await emitterClient.connect();
  });

  afterAll(async () => {
    if (clientA) clientA.close();
    if (clientB) clientB.close();
    if (serverA) {
      await closeSocketIo(serverA.io);
      await Promise.allSettled([serverA.pubClient.quit(), serverA.subClient.quit()]);
    }
    if (serverB) {
      await closeSocketIo(serverB.io);
      await Promise.allSettled([serverB.pubClient.quit(), serverB.subClient.quit()]);
    }
    if (emitterClient) {
      await emitterClient.quit().catch(() => {});
    }
  });

  it('delivers an API emit once to clients on both replicas', async () => {
    const receivedA = [];
    const receivedB = [];
    clientA.on('fanout:test', (payload) => receivedA.push(payload));
    clientB.on('fanout:test', (payload) => receivedB.push(payload));

    serverA.io.to(ROOM).emit('fanout:test', { source: 'api' });

    for (
      let attempt = 0;
      attempt < 100 && (receivedA.length < 1 || receivedB.length < 1);
      attempt += 1
    ) {
      await wait(20);
    }
    await wait(150);

    expect(receivedA).toEqual([{ source: 'api' }]);
    expect(receivedB).toEqual([{ source: 'api' }]);
  });

  it('delivers a worker emitter event exactly once per connected client', async () => {
    const receivedA = [];
    const receivedB = [];
    clientA.on('worker:test', (payload) => receivedA.push(payload));
    clientB.on('worker:test', (payload) => receivedB.push(payload));

    const emitter = new Emitter(emitterClient, { key: KEY });
    emitter.to(ROOM).emit('worker:test', { source: 'worker' });

    for (
      let attempt = 0;
      attempt < 100 && (receivedA.length < 1 || receivedB.length < 1);
      attempt += 1
    ) {
      await wait(20);
    }
    await wait(150);

    expect(receivedA).toEqual([{ source: 'worker' }]);
    expect(receivedB).toEqual([{ source: 'worker' }]);
  });
});

afterAll(require('./cleanup').closeAppResources);
