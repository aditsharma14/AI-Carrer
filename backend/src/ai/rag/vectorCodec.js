// Vectors are stored as Float32 buffers and compared by cosine similarity.
/**
 * @param {Iterable<number>} vector
 */
function encodeVector(vector) {
  const f32 = Float32Array.from(vector);
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

// Accepts what MongoDB hands back: a Buffer, a Uint8Array or a BSON Binary (whose bytes are in
// `.buffer`). The bytes may not be 4-byte aligned, so they are copied before being viewed.
/**
 * @param {{ buffer: any; }} stored
 */
function decodeVector(stored) {
  const bytes = stored instanceof Uint8Array ? stored : stored.buffer instanceof Uint8Array ? stored.buffer : Buffer.from(stored);
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Float32Array(copy);
}

/**
 * @param {string | any[]} a
 * @param {string | any[]} b
 */
function cosine(a, b) {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denominator = Math.sqrt(magA) * Math.sqrt(magB);
  return denominator === 0 ? 0 : dot / denominator;
}

module.exports = { encodeVector, decodeVector, cosine };
