import { describe, it, expect } from '@jest/globals';
import { RingBuffer } from '../src/ring-buffer.js';

describe('RingBuffer', () => {
  it('RB-01: fills 30 slots and drains atomically in <1ms', () => {
    const rb = new RingBuffer(30);
    for (let i = 0; i < 30; i++) rb.push(Buffer.alloc(640, i));
    expect(rb.size).toBe(30);
    expect(rb.isFull).toBe(true);
    const t0 = performance.now();
    rb.drain();
    expect(performance.now() - t0).toBeLessThan(1);
    expect(rb.size).toBe(0);
    expect(rb.isEmpty).toBe(true);
    expect(rb.pop()).toBeNull();
  });

  it('RB-02: write after drain queues correctly', () => {
    const rb = new RingBuffer(5);
    rb.push(Buffer.alloc(10, 1));
    rb.push(Buffer.alloc(10, 2));
    rb.drain();
    rb.push(Buffer.alloc(10, 3));
    expect(rb.size).toBe(1);
    expect(rb.pop()[0]).toBe(3);
    expect(rb.pop()).toBeNull();
  });

  it('RB-03: overflow — keeps newest 30, evicts oldest', () => {
    const rb = new RingBuffer(30);
    for (let i = 0; i < 40; i++) rb.push(Buffer.alloc(1, i));
    expect(rb.size).toBe(30);
    // chunks 0-9 were evicted; first readable is chunk 10
    expect(rb.pop()[0]).toBe(10);
    expect(rb.pop()[0]).toBe(11);
  });

  it('RB-04: drain latency p99 < 2ms over 1000 iterations', () => {
    const rb = new RingBuffer(30);
    const latencies = [];
    for (let iter = 0; iter < 1000; iter++) {
      for (let i = 0; i < 30; i++) rb.push(Buffer.alloc(640));
      const t0 = performance.now();
      rb.drain();
      latencies.push(performance.now() - t0);
    }
    latencies.sort((a, b) => a - b);
    const p99 = latencies[Math.floor(latencies.length * 0.99)];
    expect(p99).toBeLessThan(2);
  });
});
