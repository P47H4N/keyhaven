// 256 words: each word encodes one byte, so 24 words = 192 random bits.
export const WORDS = [
  'acid', 'acorn', 'actor', 'adult', 'agent', 'alarm', 'album', 'alien', 'alpha', 'amber', 'angle', 'apple', 'april', 'arena', 'arrow', 'atlas',
  'audio', 'autumn', 'award', 'bacon', 'badge', 'baker', 'bamboo', 'banana', 'banjo', 'barrel', 'basket', 'beach', 'beard', 'berry', 'bison', 'blade',
  'blanket', 'bloom', 'board', 'bonus', 'border', 'bottle', 'bounce', 'brain', 'brave', 'bread', 'brick', 'bridge', 'bronze', 'brush', 'bubble', 'bucket',
  'buffalo', 'burger', 'butter', 'cabin', 'cactus', 'camel', 'camera', 'candle', 'canoe', 'canyon', 'carbon', 'cargo', 'carpet', 'castle', 'cattle', 'cedar',
  'chalk', 'cherry', 'chess', 'chief', 'cinema', 'circle', 'citrus', 'clock', 'cloud', 'clover', 'coast', 'cobra', 'coconut', 'comet', 'copper', 'coral',
  'cotton', 'cousin', 'coyote', 'crane', 'crayon', 'cricket', 'crystal', 'cupboard', 'curtain', 'cycle', 'dancer', 'delta', 'desert', 'diamond', 'dinner', 'dolphin',
  'donkey', 'dragon', 'drawer', 'dream', 'eagle', 'earth', 'echo', 'eclipse', 'elbow', 'ember', 'empire', 'engine', 'falcon', 'fabric', 'feather', 'fence',
  'ferry', 'fiber', 'field', 'finger', 'flame', 'flute', 'forest', 'fossil', 'fountain', 'fox', 'frost', 'galaxy', 'garden', 'garlic', 'gecko', 'giant',
  'ginger', 'glacier', 'glass', 'globe', 'glove', 'goat', 'gold', 'gorilla', 'grape', 'gravel', 'guitar', 'hammer', 'harbor', 'harvest', 'hazel', 'helmet',
  'hero', 'hockey', 'honey', 'horizon', 'hotel', 'igloo', 'image', 'island', 'ivory', 'jacket', 'jaguar', 'jelly', 'jewel', 'jungle', 'kayak', 'kernel',
  'kettle', 'kitten', 'koala', 'ladder', 'lagoon', 'lantern', 'laptop', 'lava', 'lemon', 'leopard', 'letter', 'lily', 'lion', 'lizard', 'lobster', 'locket',
  'lotus', 'magnet', 'mango', 'maple', 'marble', 'meadow', 'melon', 'mirror', 'monkey', 'morning', 'mountain', 'muffin', 'museum', 'napkin', 'nectar', 'needle',
  'nickel', 'noodle', 'ocean', 'olive', 'onion', 'orange', 'orbit', 'orchid', 'otter', 'oyster', 'paddle', 'palace', 'panda', 'paper', 'parrot', 'peach',
  'pebble', 'pencil', 'pepper', 'piano', 'pigeon', 'pillow', 'pilot', 'planet', 'pocket', 'pony', 'potato', 'puzzle', 'quartz', 'rabbit', 'radio', 'rainbow',
  'raven', 'ribbon', 'river', 'rocket', 'saddle', 'salmon', 'sandal', 'saturn', 'shadow', 'silver', 'spider', 'sponge', 'squirrel', 'stadium', 'summer', 'sunset',
  'tiger', 'tomato', 'tornado', 'trumpet', 'tulip', 'turtle', 'umbrella', 'valley', 'velvet', 'violin', 'volcano', 'walnut', 'whale', 'window', 'winter', 'zebra',
];

export const RECOVERY_WORD_COUNT = 24;

export function bytesToWords(bytes) {
  return Array.from(bytes, (b) => WORDS[b]);
}

/** Parse user-typed recovery words. Throws Error('RECOVERY_FORMAT') if malformed. */
export function wordsToBytes(input) {
  const words = String(input).toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (words.length !== RECOVERY_WORD_COUNT) throw new Error('RECOVERY_FORMAT');
  const out = new Uint8Array(words.length);
  words.forEach((w, i) => {
    const idx = WORDS.indexOf(w);
    if (idx < 0) throw new Error('RECOVERY_FORMAT');
    out[i] = idx;
  });
  return out;
}
