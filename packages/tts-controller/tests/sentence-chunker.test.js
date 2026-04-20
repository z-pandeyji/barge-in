import { describe, it, expect } from '@jest/globals';
import { SentenceChunker } from '../src/sentence-chunker.js';

function collect(chunker) {
  const chunks = [];
  chunker.on('chunk', (c) => chunks.push(c));
  return chunks;
}

describe('SentenceChunker', () => {
  it('SC-01: buffers tokens until sentence end', () => {
    const ch     = new SentenceChunker();
    const chunks = collect(ch);
    ch.push('Hello');
    ch.push(', world');
    expect(chunks).toHaveLength(0); // no flush yet
    ch.push('.');
    ch.push(' '); // whitespace triggers flush
    expect(chunks).toEqual(['Hello, world.']);
  });

  it('SC-02: flush() emits remaining text without punctuation', () => {
    const ch     = new SentenceChunker();
    const chunks = collect(ch);
    ch.push('Partial text');
    ch.flush();
    expect(chunks).toEqual(['Partial text']);
    expect(ch.buffer).toBe('');
  });

  it('SC-03: multiple sentences in a stream', () => {
    const ch     = new SentenceChunker();
    const chunks = collect(ch);
    ch.push('Hello. How are you? I am fine.');
    ch.push(' ');
    expect(chunks).toEqual(['Hello.', 'How are you?', 'I am fine.']);
  });

  it('SC-04: exclamation and question marks trigger flush', () => {
    const ch     = new SentenceChunker();
    const chunks = collect(ch);
    ch.push('Wow! Great? Yes.');
    ch.push(' ');
    expect(chunks).toEqual(['Wow!', 'Great?', 'Yes.']);
  });

  it('SC-05: flush() returns the flushed text', () => {
    const ch  = new SentenceChunker();
    ch.push('partial');
    const txt = ch.flush();
    expect(txt).toBe('partial');
  });

  it('SC-06: flush() returns empty string when buffer is empty', () => {
    const ch  = new SentenceChunker();
    const txt = ch.flush();
    expect(txt).toBe('');
  });

  it('SC-07: hasContent reflects buffer state', () => {
    const ch = new SentenceChunker();
    expect(ch.hasContent).toBe(false);
    ch.push('text');
    expect(ch.hasContent).toBe(true);
    ch.flush();
    expect(ch.hasContent).toBe(false);
  });

  it('SC-08: pauseOnComma flushes long clauses at comma', () => {
    const ch     = new SentenceChunker({ pauseOnComma: true, pauseMinLen: 10 });
    const chunks = collect(ch);
    ch.push('This is a long clause, and here is more.');
    ch.push(' ');
    // Comma flush at >10 chars, then period flush for remainder
    expect(chunks[0]).toBe('This is a long clause,');
    expect(chunks[chunks.length - 1]).toBe('and here is more.');
  });

  it('SC-09: comma does NOT flush short buffers', () => {
    const ch     = new SentenceChunker({ pauseOnComma: true, pauseMinLen: 50 });
    const chunks = collect(ch);
    ch.push('Hi, there.');
    ch.push(' ');
    expect(chunks).toEqual(['Hi, there.']); // comma not triggered — too short
  });

  it('SC-10: consecutive flush() calls do not duplicate', () => {
    const ch     = new SentenceChunker();
    const chunks = collect(ch);
    ch.push('text');
    ch.flush();
    ch.flush();
    expect(chunks).toHaveLength(1);
  });
});
