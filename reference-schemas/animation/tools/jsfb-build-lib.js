'use strict';

/*
 * FlatBuffers builder — a JS port of the C++ Builder growth/alignment rules
 * (buffer grows downward, absolute alignment, vtable dedup by exact bytes).
 *
 * Every method mirrors the C++ semantics literally:
 *   PreAlign(len, align) inserts padding so that (size + len) is a multiple of
 *   `align`, tracked against the ABSOLUTE buffer size, exactly like
 *   flatbuffers::FlatBufferBuilder::PreAlign.
 */

const scratch = new DataView(new ArrayBuffer(8));

class Builder {
  constructor(initial = 1 << 20) {
    this.bytes = new Uint8Array(initial);
    this.head = initial;
    this.minalign = 1;
    this.vtables = new Map();
    this.vtableCount = 0;
    this.objectStart = 0;
    this.vtable = null;
    this.depth = 0;
  }

  size() {
    return this.bytes.length - this.head;
  }

  ensure(n) {
    if (this.head >= n) return;
    const used = this.size();
    let next = this.bytes.length;
    while (next - used < n) next *= 2;
    const nb = new Uint8Array(next);
    nb.set(this.bytes.subarray(this.head, this.head + used), next - used);
    this.bytes = nb;
    this.head = next - used;
  }

  pad(n) {
    if (!n) return;
    this.head -= n;
    this.bytes.fill(0, this.head, this.head + n);
  }

  preAlign(len, alignment) {
    if (alignment > this.minalign) this.minalign = alignment;
    const size = this.size();
    const padding = (-(size + len)) & (alignment - 1);
    if (padding) {
      this.ensure(padding);
      this.pad(padding);
    }
  }

  pushBytes(buf) {
    this.ensure(buf.length);
    this.head -= buf.length;
    this.bytes.set(buf, this.head);
  }

  pushU8(v) {
    this.ensure(1);
    this.head -= 1;
    this.bytes[this.head] = v & 0xff;
  }

  pushU16(v) {
    this.ensure(2);
    this.head -= 2;
    this.bytes[this.head] = v & 0xff;
    this.bytes[this.head + 1] = (v >>> 8) & 0xff;
  }

  pushU32(v) {
    this.ensure(4);
    this.head -= 4;
    scratch.setUint32(0, v >>> 0, true);
    this.bytes.set(new Uint8Array(scratch.buffer, 0, 4), this.head);
  }

  pushI32(v) {
    this.ensure(4);
    this.head -= 4;
    scratch.setInt32(0, v | 0, true);
    this.bytes.set(new Uint8Array(scratch.buffer, 0, 4), this.head);
  }

  pushU64(v) {
    this.ensure(8);
    this.head -= 8;
    let x = BigInt.asUintN(64, BigInt(v));
    for (let i = 0; i < 8; i += 1) {
      this.bytes[this.head + i] = Number(x & 0xffn);
      x >>= 8n;
    }
  }

  patchU32(address, value) {
    scratch.setUint32(0, value >>> 0, true);
    this.bytes.set(new Uint8Array(scratch.buffer, 0, 4), address);
  }

  patchI32(address, value) {
    scratch.setInt32(0, value | 0, true);
    this.bytes.set(new Uint8Array(scratch.buffer, 0, 4), address);
  }

  // ---------------------------------------------------------------- tables

  startObject(nfields) {
    this.objectStart = this.size();
    this.vtable = new Array(nfields).fill(0);
  }

  addScalar(field, width, value) {
    this.preAlign(width, width);
    if (width === 1) this.pushU8(value);
    else if (width === 2) this.pushU16(value);
    else if (width === 4) this.pushU32(value);
    else this.pushU64(value);
    this.vtable[field] = this.size();
  }

  addRawBytes(field, bytes) {
    this.preAlign(bytes.length, 1);
    this.pushBytes(bytes);
    this.vtable[field] = this.size();
  }

  addOffset(field, targetOffset) {    this.preAlign(4, 4);
    const fieldOffset = this.size() + 4;
    this.pushU32(fieldOffset - targetOffset);
    this.vtable[field] = this.size();
  }

  endObject() {
    this.preAlign(4, 4);
    this.pushU32(0);
    const objectOffset = this.size();
    const tableStart = this.bytes.length - objectOffset;

    let last = -1;
    for (let i = 0; i < this.vtable.length; i += 1) if (this.vtable[i]) last = i;
    const numFields = last + 1;
    const vsize = 4 + 2 * numFields;
    const osize = objectOffset - this.objectStart;
    const vt = new Uint8Array(vsize);
    const dv = new DataView(vt.buffer);
    dv.setUint16(0, vsize, true);
    dv.setUint16(2, osize, true);
    for (let i = 0; i < numFields; i += 1) {
      dv.setUint16(4 + 2 * i, this.vtable[i] ? objectOffset - this.vtable[i] : 0, true);
    }
    const key = Buffer.from(vt).toString('hex');
    let vtOffset = this.vtables.get(key);
    if (vtOffset === undefined) {
      this.pushBytes(vt);
      vtOffset = this.size();
      this.vtables.set(key, vtOffset);
      this.vtableCount += 1;
    }
    this.patchI32(tableStart, vtOffset - objectOffset);
    this.vtable = null;
    return objectOffset;
  }

  // --------------------------------------------------------------- vectors

  startVector(count, elemSize, alignment) {
    this.preAlign(count * elemSize, alignment);
  }

  endVector(count) {
    this.pushU32(count);
    return this.size();
  }

  createScalarVector(width, values) {
    const elemSize = width === 8 ? 8 : width;
    this.startVector(values.length, elemSize, elemSize);
    for (let i = values.length - 1; i >= 0; i -= 1) {
      if (width === 1) this.pushU8(values[i]);
      else if (width === 2) this.pushU16(values[i]);
      else if (width === 4) this.pushU32(values[i]);
      else this.pushU64(values[i]);
    }
    return this.endVector(values.length);
  }

  createOffsetVector(offsets) {
    this.startVector(offsets.length, 4, 4);
    for (let i = offsets.length - 1; i >= 0; i -= 1) {
      this.preAlign(4, 4);
      const fieldOffset = this.size() + 4;
      this.pushU32(fieldOffset - offsets[i]);
    }
    return this.endVector(offsets.length);
  }

  // ---------------------------------------------------------------- finish

  finish(rootOffset, ident) {
    const identLen = ident ? ident.length : 0;
    this.preAlign(4 + identLen, this.minalign);
    if (ident) this.pushBytes(Buffer.from(ident, 'ascii'));
    this.preAlign(4, 4);
    const fieldOffset = this.size() + 4;
    this.pushU32(fieldOffset - rootOffset);
    return this.size();
  }

  toBuffer() {
    return Buffer.from(this.bytes.subarray(this.head, this.head + this.size()));
  }
}

module.exports = { Builder };
