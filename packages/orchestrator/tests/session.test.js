import { describe, it, expect } from '@jest/globals';
import { SessionStateMachine, States, TransitionError } from '../src/session.js';

describe('SessionStateMachine', () => {
  it('SM-01: initial state is IDLE', () => {
    const sm = new SessionStateMachine('s1');
    expect(sm.state).toBe(States.IDLE);
  });

  it('SM-02: legal transition IDLE → LISTENING succeeds', () => {
    const sm = new SessionStateMachine('s1');
    sm.transition(States.LISTENING);
    expect(sm.state).toBe(States.LISTENING);
  });

  it('SM-03: illegal transition IDLE → TTS_STREAMING throws TransitionError', () => {
    const sm = new SessionStateMachine('s1');
    expect(() => sm.transition(States.TTS_STREAMING)).toThrow(TransitionError);
  });

  it('SM-04: full happy path IDLE→LISTENING→LLM_STREAMING→TTS_STREAMING→IDLE', () => {
    const sm = new SessionStateMachine('s1');
    sm.transition(States.LISTENING);
    sm.transition(States.LLM_STREAMING);
    sm.transition(States.TTS_STREAMING);
    sm.transition(States.IDLE);
    expect(sm.state).toBe(States.IDLE);
  });

  it('SM-05: barge-in path LLM_STREAMING→INTERRUPTED→LISTENING', () => {
    const sm = new SessionStateMachine('s1');
    sm.transition(States.LISTENING);
    sm.transition(States.LLM_STREAMING);
    sm.transition(States.INTERRUPTED);
    sm.transition(States.LISTENING);
    expect(sm.state).toBe(States.LISTENING);
  });

  it('SM-06: barge-in path TTS_STREAMING→INTERRUPTED→LISTENING', () => {
    const sm = new SessionStateMachine('s1');
    sm.transition(States.LISTENING);
    sm.transition(States.LLM_STREAMING);
    sm.transition(States.TTS_STREAMING);
    sm.transition(States.INTERRUPTED);
    sm.transition(States.LISTENING);
    expect(sm.state).toBe(States.LISTENING);
  });

  it('SM-07: emits transition event with from/to/ts', () => {
    const sm = new SessionStateMachine('s1');
    const events = [];
    sm.on('transition', (ev) => events.push(ev));
    sm.transition(States.LISTENING);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ from: States.IDLE, to: States.LISTENING, sessionId: 's1' });
    expect(typeof events[0].ts).toBe('number');
  });

  it('SM-08: tryTransition returns false on illegal transition without throwing', () => {
    const sm = new SessionStateMachine('s1');
    const ok = sm.tryTransition(States.INTERRUPTED);
    expect(ok).toBe(false);
    expect(sm.state).toBe(States.IDLE); // state unchanged
  });

  it('SM-09: tryTransition returns true on legal transition', () => {
    const sm = new SessionStateMachine('s1');
    const ok = sm.tryTransition(States.LISTENING);
    expect(ok).toBe(true);
    expect(sm.state).toBe(States.LISTENING);
  });

  it('SM-10: reset returns to IDLE from any state and emits reset event', () => {
    const sm = new SessionStateMachine('s1');
    sm.transition(States.LISTENING);
    sm.transition(States.LLM_STREAMING);
    const resets = [];
    sm.on('reset', (ev) => resets.push(ev));
    sm.reset();
    expect(sm.state).toBe(States.IDLE);
    expect(resets).toHaveLength(1);
    expect(resets[0].from).toBe(States.LLM_STREAMING);
  });

  it('SM-11: history records all transitions in order', () => {
    const sm = new SessionStateMachine('s1');
    sm.transition(States.LISTENING);
    sm.transition(States.LLM_STREAMING);
    const h = sm.history;
    expect(h.map((e) => e.state)).toEqual([States.IDLE, States.LISTENING, States.LLM_STREAMING]);
  });

  it('SM-12: TransitionError has correct from/to properties', () => {
    const sm = new SessionStateMachine('s1');
    try {
      sm.transition(States.INTERRUPTED);
      expect(true).toBe(false); // should not reach here
    } catch (err) {
      expect(err).toBeInstanceOf(TransitionError);
      expect(err.from).toBe(States.IDLE);
      expect(err.to).toBe(States.INTERRUPTED);
    }
  });
});
