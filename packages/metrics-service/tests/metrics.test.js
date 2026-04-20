import { describe, it, expect, beforeEach } from '@jest/globals';
import { registry, recordBargeIn, bargeInTotal, bargeInLatency } from '../src/metrics.js';
import { TranscriptStore } from '../src/transcript-store.js';

// Reset registry between tests to avoid counter accumulation
beforeEach(async () => {
  registry.resetMetrics();
});

describe('Prometheus metrics', () => {
  it('MET-01: recordBargeIn increments barge_in_total', async () => {
    recordBargeIn('sess-1', 120);
    const metrics = await registry.getMetricsAsJSON();
    const counter = metrics.find((m) => m.name === 'barge_in_total');
    expect(counter).toBeDefined();
    const val = counter.values.find((v) => v.labels.session_id === 'sess-1');
    expect(val?.value).toBe(1);
  });

  it('MET-02: recordBargeIn observes latency in histogram', async () => {
    recordBargeIn('sess-2', 200);
    const metrics = await registry.getMetricsAsJSON();
    const hist = metrics.find((m) => m.name === 'barge_in_latency_ms');
    expect(hist).toBeDefined();
    const sum = hist.values.find((v) => v.metricName === 'barge_in_latency_ms_sum');
    expect(sum?.value).toBe(200);
  });

  it('MET-03: multiple barge-ins accumulate', async () => {
    recordBargeIn('sess-3', 100);
    recordBargeIn('sess-3', 150);
    const metrics = await registry.getMetricsAsJSON();
    const counter = metrics.find((m) => m.name === 'barge_in_total');
    const val = counter.values.find((v) => v.labels.session_id === 'sess-3');
    expect(val?.value).toBe(2);
  });

  it('MET-04: /metrics endpoint returns Prometheus text format', async () => {
    // Verify the registry exports valid Prometheus text
    recordBargeIn('sess-4', 80);
    const text = await registry.metrics();
    expect(text).toContain('barge_in_total');
    expect(text).toContain('barge_in_latency_ms');
  });
});

describe('TranscriptStore', () => {
  it('TS-01: add() stores entries in order', () => {
    const store = new TranscriptStore();
    store.add({ sessionId: 'a', text: 'hello' });
    store.add({ sessionId: 'a', text: 'world' });
    const all = store.getAll();
    expect(all).toHaveLength(2);
    expect(all[0].text).toBe('hello');
    expect(all[1].text).toBe('world');
  });

  it('TS-02: getAll(sessionId) filters by session', () => {
    const store = new TranscriptStore();
    store.add({ sessionId: 'a', text: 'from a' });
    store.add({ sessionId: 'b', text: 'from b' });
    expect(store.getAll('a')).toHaveLength(1);
    expect(store.getAll('b')[0].text).toBe('from b');
  });

  it('TS-03: evicts oldest entries when maxEntries exceeded', () => {
    const store = new TranscriptStore(3);
    store.add({ sessionId: 'x', text: '1' });
    store.add({ sessionId: 'x', text: '2' });
    store.add({ sessionId: 'x', text: '3' });
    store.add({ sessionId: 'x', text: '4' });
    expect(store.size).toBe(3);
    expect(store.getAll()[0].text).toBe('2'); // oldest evicted
  });

  it('TS-04: entry has ts field', () => {
    const store = new TranscriptStore();
    const entry = store.add({ sessionId: 'z', text: 'hi' });
    expect(typeof entry.ts).toBe('number');
  });

  it('TS-05: clear() removes all entries', () => {
    const store = new TranscriptStore();
    store.add({ sessionId: 'a', text: 'x' });
    store.clear();
    expect(store.size).toBe(0);
  });
});
