export class RingBuffer {
  constructor(capacity = 30) {
    this._cap = capacity;
    this._buf = new Array(capacity).fill(null);
    this._read = 0;
    this._write = 0;
    this._size = 0;
  }

  push(chunk) {
    this._buf[this._write] = chunk;
    this._write = (this._write + 1) % this._cap;
    if (this._size < this._cap) {
      this._size++;
    } else {
      // overflow: advance read pointer (oldest evicted)
      this._read = (this._read + 1) % this._cap;
    }
  }

  drain() {
    this._read = this._write;
    this._size = 0;
  }

  pop() {
    if (this._size === 0) return null;
    const chunk = this._buf[this._read];
    this._read = (this._read + 1) % this._cap;
    this._size--;
    return chunk;
  }

  get size() { return this._size; }
  get isFull() { return this._size === this._cap; }
  get isEmpty() { return this._size === 0; }
}
