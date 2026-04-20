import { describe, it, expect } from '@jest/globals';
import { ContextStore } from '../src/context-store.js';

describe('ContextStore', () => {
  it('CS-01: starts empty', () => {
    const cs = new ContextStore();
    expect(cs.length).toBe(0);
    expect(cs.getMessages()).toEqual([]);
  });

  it('CS-02: addUser/addAssistant builds ordered history', () => {
    const cs = new ContextStore();
    cs.addUser('hello').addAssistant('hi there');
    const msgs = cs.getMessages();
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toEqual({ role: 'user', content: 'hello' });
    expect(msgs[1]).toEqual({ role: 'assistant', content: 'hi there' });
  });

  it('CS-03: system prompt is prepended', () => {
    const cs = new ContextStore('You are helpful.');
    cs.addUser('ping');
    const msgs = cs.getMessages();
    expect(msgs[0]).toEqual({ role: 'system', content: 'You are helpful.' });
    expect(msgs[1].role).toBe('user');
  });

  it('CS-04: markInterrupted appends [interrupted] to last assistant message', () => {
    const cs = new ContextStore();
    cs.addUser('tell me a story').addAssistant('Once upon a time');
    cs.markInterrupted();
    const msgs = cs.getMessages();
    expect(msgs[1].content).toBe('Once upon a time [interrupted]');
  });

  it('CS-05: markInterrupted with no prior assistant turn inserts placeholder', () => {
    const cs = new ContextStore();
    cs.addUser('hello');
    cs.markInterrupted();
    const msgs = cs.getMessages();
    expect(msgs[1]).toEqual({ role: 'assistant', content: '[interrupted]' });
  });

  it('CS-06: markInterrupted on trailing whitespace trims before appending', () => {
    const cs = new ContextStore();
    cs.addAssistant('partial text   ');
    cs.markInterrupted();
    expect(cs.getMessages()[0].content).toBe('partial text [interrupted]');
  });

  it('CS-07: clear resets history but keeps system prompt', () => {
    const cs = new ContextStore('sys');
    cs.addUser('a').addAssistant('b');
    cs.clear();
    expect(cs.length).toBe(0);
    const msgs = cs.getMessages();
    expect(msgs).toHaveLength(1);
    expect(msgs[0].role).toBe('system');
  });

  it('CS-08: setSystemPrompt updates system message', () => {
    const cs = new ContextStore('old');
    cs.setSystemPrompt('new');
    expect(cs.getMessages()[0].content).toBe('new');
  });

  it('CS-09: getMessages returns a snapshot — mutation does not affect store', () => {
    const cs = new ContextStore();
    cs.addUser('a');
    const snap = cs.getMessages();
    snap.push({ role: 'user', content: 'injected' });
    expect(cs.length).toBe(1);
  });

  it('CS-10: multiple [interrupted] markers can be stacked', () => {
    const cs = new ContextStore();
    cs.addAssistant('Starting');
    cs.markInterrupted();
    cs.markInterrupted(); // second interrupt on same message
    expect(cs.getMessages()[0].content).toBe('Starting [interrupted] [interrupted]');
  });
});
