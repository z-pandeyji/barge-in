import { describe, it, expect, jest } from '@jest/globals';
import { InterruptBus, INTERRUPT_CHANNEL } from '../src/interrupt-bus.js';

const mockLogger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

describe('InterruptBus', () => {
  it('IB-01: triggerInterrupt emits interrupt event in-process', () => {
    const bus = new InterruptBus(null, mockLogger);
    const received = [];
    bus.on('interrupt', (ev) => received.push(ev));
    bus.triggerInterrupt('sess-a');
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ sessionId: 'sess-a' });
    expect(typeof received[0].ts).toBe('number');
  });

  it('IB-02: Redis message fires interrupt with correct sessionId', async () => {
    let messageHandler;
    const mockRedis = {
      subscribe: jest.fn(async () => {}),
      on: jest.fn((event, handler) => {
        if (event === 'message') messageHandler = handler;
      }),
      unsubscribe: jest.fn(async () => {}),
    };

    const bus = new InterruptBus(mockRedis, mockLogger);
    const received = [];
    bus.on('interrupt', (ev) => received.push(ev));
    await bus.start();

    const payload = JSON.stringify({ sessionId: 'sess-b', ts: 1234, source: 'vad' });
    messageHandler(INTERRUPT_CHANNEL, payload);

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ sessionId: 'sess-b', ts: 1234 });
  });

  it('IB-03: message on wrong channel is ignored', async () => {
    let messageHandler;
    const mockRedis = {
      subscribe: jest.fn(async () => {}),
      on: jest.fn((event, handler) => {
        if (event === 'message') messageHandler = handler;
      }),
      unsubscribe: jest.fn(async () => {}),
    };

    const bus = new InterruptBus(mockRedis, mockLogger);
    const received = [];
    bus.on('interrupt', (ev) => received.push(ev));
    await bus.start();

    messageHandler('some:other:channel', JSON.stringify({ sessionId: 'x' }));
    expect(received).toHaveLength(0);
  });

  it('IB-04: malformed JSON logs warning and does not throw', async () => {
    let messageHandler;
    const mockRedis = {
      subscribe: jest.fn(async () => {}),
      on: jest.fn((event, handler) => {
        if (event === 'message') messageHandler = handler;
      }),
      unsubscribe: jest.fn(async () => {}),
    };

    const localLogger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    const bus = new InterruptBus(mockRedis, localLogger);
    await bus.start();

    expect(() => messageHandler(INTERRUPT_CHANNEL, 'not-json{')).not.toThrow();
    expect(localLogger.warn).toHaveBeenCalled();
  });

  it('IB-05: start() is idempotent — only subscribes once', async () => {
    const mockRedis = {
      subscribe: jest.fn(async () => {}),
      on: jest.fn(),
      unsubscribe: jest.fn(async () => {}),
    };
    const bus = new InterruptBus(mockRedis, mockLogger);
    await bus.start();
    await bus.start();
    expect(mockRedis.subscribe).toHaveBeenCalledTimes(1);
  });

  it('IB-06: INTERRUPT_CHANNEL constant is correct', () => {
    expect(INTERRUPT_CHANNEL).toBe('barge-in:interrupt');
  });
});
