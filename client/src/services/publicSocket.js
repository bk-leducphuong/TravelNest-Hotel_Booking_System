import { io } from 'socket.io-client';

const API_PREFIX = '/api/v1';
const configuredHost = (import.meta.env.VITE_SERVER_HOST || '').replace(/\/$/, '');
const socketHost = configuredHost.endsWith(API_PREFIX)
  ? configuredHost.slice(0, -API_PREFIX.length)
  : configuredHost;

let publicSocket;

/**
 * Unauthenticated realtime channel for public hotel pages.
 *
 * Only availability/announcement hints are delivered here; the REST API stays
 * authoritative for prices and room counts.
 */
export function getPublicSocket() {
  if (!publicSocket) {
    publicSocket = io(`${socketHost}/public`, {
      withCredentials: false,
      transports: ['websocket', 'polling'],
    });
  }
  return publicSocket;
}
