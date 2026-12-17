import { afterEach, describe, expect, it, vi } from 'vitest';
const mocked = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  handlers: {} as Record<string, (...args: unknown[]) => void>,
}));
vi.mock('@microsoft/signalr', () => ({
  HubConnectionBuilder: class {
    withUrl() {
      return this;
    }
    withAutomaticReconnect() {
      return this;
    }
    build() {
      return {
        start: mocked.start,
        stop: mocked.stop,
        on: (_: string, fn: (...args: unknown[]) => void) => (mocked.handlers['changed'] = fn),
        onreconnecting: (fn: () => void) => (mocked.handlers['reconnecting'] = fn),
        onreconnected: (fn: () => void) => (mocked.handlers['reconnected'] = fn),
        onclose: (fn: () => void) => (mocked.handlers['close'] = fn),
      };
    }
  },
}));
import { connectLive } from './live-connection';
describe('live transport recovery', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });
  it('retries initial failure, invalidates every resource after reconnect, and cancels after disposal', async () => {
    vi.useFakeTimers();
    mocked.start.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    mocked.stop.mockResolvedValue(undefined);
    const changed = vi.fn(),
      connected = vi.fn();
    const stop = connectLive(changed, connected);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocked.start).toHaveBeenCalledTimes(2);
    expect(changed).toHaveBeenCalledWith('all');
    mocked.handlers['reconnected']();
    expect(changed).toHaveBeenCalledTimes(2);
    mocked.handlers['close']();
    stop();
    await vi.advanceTimersByTimeAsync(30000);
    expect(mocked.start).toHaveBeenCalledTimes(2);
    mocked.handlers['changed']({ kind: 'applications' });
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
