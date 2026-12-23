// The order in which CPython (3.8 and later, 64 bit) walks a set of tuples of 0, 1 and None. The desktop
// converter picks between equally short expressions in that order, so the port must walk the same way:
// on real scripts one program in three has such a tie. A tuple is written as a text of "0", "1" and "-".

const MASK = (1n << 64n) - 1n;
const [P1, P2, P5] = [11400714785074694791n, 14029467366897019727n, 2870177450012600261n];
const ITEM = { 0: 0n, 1: 1n, "-": 0xfca86420n };
const hashes = new Map();

/** hash(tuple) as an unsigned 64 bit number */
export function tupleHash(key) {
  let h = hashes.get(key);
  if (h !== undefined) return h;
  h = P5;
  for (const c of key) {
    h = (h + ITEM[c] * P2) & MASK;
    h = ((h << 31n) | (h >> 33n)) & MASK;
    h = (h * P1) & MASK;
  }
  h = (h + (BigInt(key.length) ^ P5 ^ 3527539n)) & MASK;
  if (h === MASK) h = 1546275796n;
  hashes.set(key, h);
  return h;
}

const REMOVED = Symbol("removed");
const LINEAR_PROBES = 9;

export class PySet {
  constructor(items = []) {
    this.table = new Array(8);
    this.fill = 0; // slots taken, also by removed keys
    this.members = new Set();
    if (items instanceof PySet) this.merge(items);
    else for (const x of items) this.add(x);
  }
  get size() {
    return this.members.size;
  }
  has(key) {
    return this.members.has(key);
  }
  *[Symbol.iterator]() {
    for (const k of this.table) if (k !== undefined && k !== REMOVED) yield k;
  }
  #place(key) {
    const { table } = this;
    const mask = table.length - 1;
    let perturb = tupleHash(key);
    let i = Number(perturb & BigInt(mask));
    for (;;) {
      const last = i + LINEAR_PROBES <= mask ? i + LINEAR_PROBES : i;
      for (let j = i; j <= last; j++)
        if (table[j] === undefined) {
          table[j] = key;
          return;
        }
      perturb >>= 5n;
      i = Number((BigInt(i) * 5n + 1n + perturb) & BigInt(mask));
    }
  }
  #resize(atLeast) {
    let size = 8;
    while (size <= atLeast) size *= 2;
    const keys = [...this];
    this.table = new Array(size);
    this.fill = keys.length;
    for (const k of keys) this.#place(k);
  }
  add(key) {
    if (this.members.has(key)) return;
    this.#place(key);
    this.members.add(key);
    this.fill++;
    if (this.fill * 5 >= (this.table.length - 1) * 3) this.#resize(this.size * 4);
  }
  /** self |= other */
  merge(other) {
    if ((this.fill + other.size) * 5 >= (this.table.length - 1) * 3) this.#resize((this.size + other.size) * 2);
    if (this.fill) {
      for (const k of other) this.add(k);
      return this;
    }
    if (this.table.length === other.table.length && other.fill === other.size) this.table = [...other.table];
    else for (const k of other) this.#place(k);
    this.fill = other.size;
    this.members = new Set(other.members);
    return this;
  }
  union(other) {
    return new PySet(this).merge(other);
  }
  minus(other) {
    if (this.size >> 2 <= other.size) return new PySet([...this].filter((k) => !other.has(k)));
    const r = new PySet(this);
    for (const k of other) if (r.members.delete(k)) r.table[r.table.indexOf(k)] = REMOVED;
    if (r.fill - r.size > Math.floor((r.table.length - 1) / 5)) r.#resize(r.size * 4);
    return r;
  }
  isSubsetOf(other) {
    return [...this.members].every((k) => other.has(k));
  }
}
