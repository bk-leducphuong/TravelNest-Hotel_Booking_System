import { describe, it, expect, vi } from 'vitest';

const { ioMock } = vi.hoisted(() => ({
  ioMock: vi.fn(() => ({ id: 'public-socket' })),
}));

vi.mock('socket.io-client', () => ({ io: ioMock }));

import { getPublicSocket } from '@/services/publicSocket';

describe('public socket service', () => {
  it('creates a single unauthenticated /public connection', () => {
    const first = getPublicSocket();
    const second = getPublicSocket();

    expect(first).toBe(second);
    expect(ioMock).toHaveBeenCalledTimes(1);
    expect(ioMock).toHaveBeenCalledWith(
      expect.stringContaining('/public'),
      expect.objectContaining({
        withCredentials: false,
        transports: ['websocket', 'polling'],
      })
    );
  });
});
