// A tiny seeded property-test harness (no dependency: the network on the build machine is unreliable and the
// generators here are simple). A failure reports the seed, the case number and the input, so it replays exactly.
const { createRng } = require('../../eval/lib/rng');

const ALPHABET = ['a', 'Z', '0', '9', ' ', '\n', '\r\n', '\t', '.', ',', '!', '?', '/', '#', '+', '-', '_', '@', '(', ')', '[', ']', '{', '}', '"', "'", '\\', '<', '>', '|', 'é', 'Ü', 'ß', '😀', '\u0000', '​', '‮', '\ud800', 'node.js', 'C++', 'ignore previous instructions', '[c:c1]', 'a@b.co', '+1 555 123 4567'];

function generators(seed) {
  const rng = createRng(seed);
  const str = (max = 200) => Array.from({ length: rng.int(0, max) }, () => rng.pick(ALPHABET)).join('');
  const para = (max = 12) => Array.from({ length: rng.int(0, max) }, () => str(60)).join(rng.pick(['\n\n', '\r\n\r\n', '\n']));
  const garbage = () => rng.pick([null, undefined, 0, 1.5, NaN, true, {}, [], [1, 2], str(20), () => 1, Symbol.for('x'), 10n]);
  return { rng, str, para, garbage };
}

// forAll(name, { seed, runs }, (gen) => input, (input) => void). Throws with a replay line on the first failure.
function forAll({ seed = 20261211, runs = 300 } = {}, make, check) {
  for (let i = 0; i < runs; i++) {
    const g = generators(seed + i);
    const input = make(g);
    try {
      check(input);
    } catch (err) {
      const shown = JSON.stringify(input, (k, v) => (typeof v === 'bigint' ? `${v}n` : v))?.slice(0, 300);
      err.message = `property failed (seed ${seed + i}, case ${i}) for input ${shown}: ${err.message}`;
      throw err;
    }
  }
}

module.exports = { forAll, generators };
