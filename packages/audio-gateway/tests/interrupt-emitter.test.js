import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { InterruptEmitter, INTERRUPT_CHANNEL } from '../src/interrupt-emitter.js';

describe('InterruptEmitter', () => {
  let mockLogger;

  beforeEach(() => {
    mockLogger = { debug: jest.fn(), info: jest.fn(), error: jest.fn() };
  });

  it('IE-01: emits interrupt event in-process when no Redis', async () => {
    const emitter = new InterruptEmitter(null, mockLogger);
    const received = [];
    emitter.on('interrupt', (ev) => received.push(ev));
    await emitter.emit_interrupt('sess-001');
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ sessionId: 'sess-001' });
  });

  it('IE-02: publishes to Redis channel with correct payload', async () => {
    const publishCalls = [];
    const mockRedis = {
      publish: jest.fn(async (channel, payload) => {
        publishCalls.push({ channel, payload: JSON.parse(payload) });
      }),
    };
    const emitter = new InterruptEmitter(mockRedis, mockLogger);
    await emitter.emit_interrupt('sess-002');
    expect(mockRedis.publish).toHaveBeenCalledTimes(1);
    expect(publishCalls[0].channel).toBe(INTERRUPT_CHANNEL);
    expect(publishCalls[0].payload).toMatchObject({
      sessionId: 'sess-002',
      source: 'vad',
    });
    expect(typeof publishCalls[0].payload.ts).toBe('number');
  });

  it('IE-03: Redis publish failure does not throw — falls back to local', async () => {
    const mockRedis = {
      publish: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    };
    const emitter = new InterruptEmitter(mockRedis, mockLogger);
    const received = [];
    emitter.on('interrupt', (ev) => received.push(ev));
    await expect(emitter.emit_interrupt('sess-003')).resolves.toBeUndefined();
    expect(received).toHaveLength(1); // local emit still works
    expect(mockLogger.error).toHaveBeenCalled();
  });

  it('IE-04: INTERRUPT_CHANNEL constant is the expected string', () => {
    expect(INTERRUPT_CHANNEL).toBe('barge-in:interrupt');
  });
});
