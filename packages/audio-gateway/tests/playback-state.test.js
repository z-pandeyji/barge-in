import { describe, it, expect } from '@jest/globals';
import { PlaybackState } from '../src/playback-state.js';

describe('PlaybackState', () => {
  it('PS-01: initial state is inactive', () => {
    const ps = new PlaybackState();
    expect(ps.isActive).toBe(false);
    expect(ps.durationMs).toBeNull();
  });

  it('PS-02: start() sets active=true and emits change(true)', () => {
    const ps = new PlaybackState();
    const events = [];
    ps.on('change', (v) => events.push(v));
    ps.start();
    expect(ps.isActive).toBe(true);
    expect(events).toEqual([true]);
  });

  it('PS-03: stop() sets active=false and emits change(false)', () => {
    const ps = new PlaybackState();
    const events = [];
    ps.on('change', (v) => events.push(v));
    ps.start();
    ps.stop();
    expect(ps.isActive).toBe(false);
    expect(events).toEqual([true, false]);
  });

  it('PS-04: start() is idempotent — only one change event emitted', () => {
    const ps = new PlaybackState();
    const events = [];
    ps.on('change', (v) => events.push(v));
    ps.start();
    ps.start();
    expect(events).toEqual([true]);
  });

  it('PS-05: stop() is idempotent — no event if already stopped', () => {
    const ps = new PlaybackState();
    const events = [];
    ps.on('change', (v) => events.push(v));
    ps.stop(); // no-op
    expect(events).toHaveLength(0);
  });

  it('PS-06: durationMs increases while active', async () => {
    const ps = new PlaybackState();
    ps.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(ps.durationMs).toBeGreaterThanOrEqual(15);
    ps.stop();
    expect(ps.durationMs).toBeNull();
  });
});
