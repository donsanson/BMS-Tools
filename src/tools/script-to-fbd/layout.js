// Places the blocks in columns and routes the wires with right angles, as in a diagram drawn by hand.
// Sizes and pin positions were measured in the Menta editor (1 unit = 5 pixels at normal zoom).
//   a wire: pin -> lane right of its column -> (a free row past other columns) -> lane left of the target
//   feedback to a block on the left runs in a free row of its own
import { formulaShape } from "../program-tester/formula-shape.js";
import { OUTPUTS } from "../program-tester/points.js";
import { BLOCKS } from "./blocks.js";
import { lettersOf, swapLetters } from "./menta.js";
import { round, sortedBy } from "./python.js";

const LABEL = 3; // room above a block for its name
const GAP = 4; // free rows between blocks in a column
const LANE = 3; // between parallel vertical wires
const APART = 12; // rows between two vertical wires above each other, or they look like one
const MIN_CHANNEL = 16; // between columns
const TOP = 34; // the title is above
const SECTION = 12; // between sections: also room for wires that run back
const LEFT = 6;

/** A value of the cycle before that runs back; `isStep`: one that is only a step on the way (see block-list.js). */
const isPrevious = (b) => !b.isStep && (b.type === "DELB" || b.type === "DELR" || b.type === "DELI");
const isOutput = (b) => OUTPUTS.has(b.type);
const half = (n) => Math.floor(n / 2);
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** Line breaks (@) after operators, so no line is longer than 18 characters. */
export function wrapExpression(text) {
  const WIDTH = 18;
  if (text.length <= WIDTH) return text;
  const pieces = [];
  let piece = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    piece += ch;
    // never between the two stars of a power (the desktop converter 1.3.0 does that)
    if ("|&?:+-*/".includes(ch) && !piece.endsWith("**") && !text.startsWith("**", i)) {
      pieces.push(piece);
      piece = "";
    }
  }
  if (piece) pieces.push(piece);
  const lines = [];
  let line = "";
  for (const p of pieces) {
    if (line && line.length + p.length > WIDTH) {
      lines.push(line);
      line = p;
    } else line += p;
  }
  if (line) lines.push(line);
  return lines.join("@");
}

/** Size and pins: dx (box from x), w, h, ins [[dx, dy]], out [dx, dy] or null, right (room right of it). */
export function shapeOf(b) {
  const known = BLOCKS[b.type];
  if (!known) throw new Error(`no geometry for ${b.type}`);
  if (known.formula) {
    const { w, h, pins, out } = formulaShape(b.params.slice(1, -1), b.inputs.length);
    return { dx: 0, w, h, right: 0, ins: pins.map((y) => [0, y]), out: [w, out] };
  }
  const { dx, w, h, right, pins, out } = known;
  return { dx, w, h, right, ins: pins.map(({ y }) => [0, y + 1]), out: out && [dx + w, out.y + 1] };
}

/**
 * Sets x and y of every block: a section per group of outputs that share logic, one below the other, each read from
 * left to right with its inputs beside the block that uses them, as engineers draw their diagrams. Of a few ways to
 * arrange the blocks, the one with the fewest crossing wires, then the shortest wires, is taken.
 * @returns {{width, height, routes: Map}} routes: source -> its wires
 */
export function layOut(blocks) {
  if (!blocks.length) throw new Error("the program has no inputs and no outputs, there is nothing to draw");
  let best = null;
  const attempt = (way) => {
    const layout = arrange(way.backwards ? [...blocks].reverse() : blocks, way);
    const cost = untidiness(blocks, layout.routes);
    if (best && cost >= best.cost) return false;
    best = { cost, way, layout, places: blocks.map((b) => [b.x, b.y]) };
    return true;
  };
  const either = [false, true];
  const state = () => blocks.map(({ inputs, params, meanings }) => ({ inputs: [...inputs], params, meanings: meanings && [...meanings] }));
  const restore = (saved) => blocks.forEach((b, i) => Object.assign(b, saved[i]));
  let found = []; // the best way for each end of a loop, with the pins it needs
  for (const loopEnd of loopEnds(blocks)) {
    best = null;
    for (const outputsLast of either)
      for (const inSections of either)
        for (const sweeps of [0, 2])
          for (const below of either)
            for (const backwards of either)
              attempt({ outputsLast, inSections, sweeps, loopsBelow: new Set(below ? blocks : []), sectionOrder: [], loopEnd, backwards });
    found.push(best);
  }
  if (blocks.length <= MOST_TO_IMPROVE) {
    const pins = state();
    found = sortedBy(found, (x) => x.cost)
      .slice(0, 3)
      .map((start) => {
        best = start;
        restore(pins.map((x) => ({ ...x, inputs: [...x.inputs], meanings: x.meanings && [...x.meanings] })));
        improve(blocks, () => best, attempt);
        return { ...best, pins: state() };
      });
    [best] = sortedBy(found, (x) => x.cost);
    restore(best.pins);
  }
  blocks.forEach((b, i) => ([b.x, b.y] = best.places[i]));
  return best.layout;
}

/** The blocks that can be the last one of a loop, from which its wire runs back; [null] without such a loop. */
function loopEnds(blocks) {
  if (blocks.length > MOST_TO_IMPROVE) return [null];
  const isInLoop = (b) => {
    const seen = new Set();
    const todo = [...b.inputs];
    while (todo.length) {
      const s = todo.pop();
      if (s === b) return true;
      if (!s || seen.has(s) || isPrevious(s)) continue;
      seen.add(s);
      todo.push(...s.inputs);
    }
    return false;
  };
  return [null, ...blocks.filter((b) => !isPrevious(b) && isInLoop(b))];
}

/** Two inputs of a formula change places: their wires, their letters, and what the report says of them. */
function swapPins(b, i, j) {
  b.params = swapLetters(b.params, i, j);
  for (const list of [b.inputs, b.meanings]) [list[i], list[j]] = [list[j], list[i]];
}

/** Letters that are not in reading order (`b&a`): only worth it for fewer crossings. */
const disorder = (blocks) =>
  blocks.reduce(
    (sum, b) =>
      sum + (b.meanings ? lettersOf(b.params).filter((l, i, all) => i && b.params.indexOf(all[i - 1]) > b.params.indexOf(l)).length : 0),
    0,
  );

/** Small changes to the best way so far, as long as one helps: a block, a section or a feedback wire in another place. */
function improve(blocks, best, attempt) {
  let tries = MOST_TRIES;
  const attemptOne = (change) => tries-- > 0 && attempt({ ...best().way, ...change });
  for (let better = true; better && tries > 0;) {
    better = false;
    for (const b of blocks.filter((x) => isPrevious(x))) {
      const loopsBelow = new Set(best().way.loopsBelow);
      if (!loopsBelow.delete(b)) loopsBelow.add(b);
      if (attemptOne({ loopsBelow })) better = true;
    }
    // in Menta the letters of a formula give the order of its pins, so other letters can uncross its wires
    for (const b of blocks.filter((x) => x.meanings))
      for (let i = 1; i < b.inputs.length; i++)
        for (let j = 0; j < i; j++) {
          swapPins(b, i, j);
          if (attemptOne({})) better = true;
          else swapPins(b, i, j);
        }
    const sections = best().layout.sections;
    for (let i = 1; i < sections; i++) {
      const sectionOrder = best().way.sectionOrder.length ? [...best().way.sectionOrder] : range(0, sections);
      [sectionOrder[i - 1], sectionOrder[i]] = [sectionOrder[i], sectionOrder[i - 1]];
      if (attemptOne({ sectionOrder })) better = true;
    }
    for (const b of blocks)
      for (let to = 0; ; to++) {
        const columns = best().layout.columns.map((column) => column.filter((x) => x !== b));
        const c = best().layout.columns.findIndex((column) => column.includes(b));
        if (to > columns[c].length) break;
        if (best().layout.columns[c][to] === b) continue;
        columns[c].splice(to, 0, b);
        if (attemptOne({ columns })) better = true;
      }
  }
}

const CROSSING = 60; // one crossing is as bad as so many units of wire
const BEND = 4;
const DISORDER = 25;
const MOST_TO_IMPROVE = 60; // blocks
const MOST_TRIES = 1500;

/** The straight pieces of the wires: [{s, p, q}]; pieces of one source that lie on each other are one. */
export function piecesOf(blocks, routes) {
  const pieces = [];
  for (const s of blocks) {
    const lines = new Map(); // "x 40" or "y 12" -> its stretches [from, to]
    for (const w of routes.get(s) || []) {
      const { out } = shapeOf(s);
      const points = [[s.x + out[0], s.y + out[1]], ...w.corners, w.end];
      points.slice(1).forEach((q, i) => {
        const upright = points[i][0] === q[0] ? 0 : 1;
        const key = `${upright} ${q[upright]}`;
        const ends = [points[i][1 - upright], q[1 - upright]].sort((a, b) => a - b);
        lines.set(key, [...(lines.get(key) || []), ends]);
      });
    }
    for (const [key, stretches] of lines) {
      const [upright, at] = key.split(" ").map(Number);
      const add = ([from, to]) => pieces.push(upright === 0 ? { s, p: [at, from], q: [at, to] } : { s, p: [from, at], q: [to, at] });
      stretches.sort((a, b) => a[0] - b[0]);
      let now = [...stretches[0]];
      for (const [from, to] of stretches.slice(1))
        if (from <= now[1]) now[1] = Math.max(now[1], to);
        else {
          add(now);
          now = [from, to];
        }
      add(now);
    }
  }
  return pieces;
}

/** How often wires of different sources cross. */
export const crossingsOf = (blocks, routes) => crossingsIn(piecesOf(blocks, routes));

function crossingsIn(pieces) {
  const upright = pieces.filter(({ p, q }) => p[0] === q[0]);
  const level = pieces
    .filter(({ p, q }) => p[1] === q[1])
    .map(({ s, p, q }) => ({ s, y: p[1], x0: Math.min(p[0], q[0]), x1: Math.max(p[0], q[0]) }));
  let crossings = 0;
  for (const { s, p, q } of upright) {
    const [y0, y1] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])];
    for (const l of level) if (l.s !== s && l.x0 < p[0] && p[0] < l.x1 && y0 < l.y && l.y < y1) crossings++;
  }
  return crossings;
}

function untidiness(blocks, routes) {
  const pieces = piecesOf(blocks, routes);
  const length = pieces.reduce((sum, { p, q }) => sum + Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]), 0);
  return crossingsIn(pieces) * CROSSING + disorder(blocks) * DISORDER + length + pieces.length * BEND;
}

/** The parts of the diagram that share no logic, only inputs; each a set of blocks, in the order of its outputs. */
function sectionsOf(blocks, isShared) {
  const parent = new Map(blocks.map((b) => [b, b]));
  const root = (b) => {
    while (parent.get(b) !== b) b = parent.get(b);
    return b;
  };
  for (const b of blocks) for (const s of b.inputs) if (s && !isShared(s) && !isShared(b)) parent.set(root(s), root(b));
  const sections = new Map();
  const starts = [...blocks.filter(isOutput), ...blocks.filter((b) => !isOutput(b) && !isShared(b))];
  for (const b of starts) if (!sections.has(root(b))) sections.set(root(b), new Set());
  for (const b of starts) sections.get(root(b)).add(b);
  return [...sections.values()];
}

/** `backwards`: `blocks` are given from the last to the first; `columns`: the order of the blocks in each column, when it is known already. */
function arrange(blocks, { outputsLast, inSections, sweeps, loopsBelow, sectionOrder, loopEnd, columns: known }) {
  const shape = new Map(blocks.map((b) => [b, shapeOf(b)]));
  const outY = (b) => b.y + shape.get(b).out[1];
  const inY = (b, pin) => b.y + shape.get(b).ins[pin][1];
  const average = (ys) => ys.reduce((a, b) => a + b, 0) / ys.length;
  const consumers = new Map(blocks.map((b) => [b, []]));
  for (const b of blocks) b.inputs.forEach((s, pin) => s && consumers.get(s).push([b, pin]));

  const inputsByHeight = (b) =>
    sortedBy(
      [...b.inputs.entries()].filter(([, s]) => s),
      ([pin]) => shape.get(b).ins[pin][1],
    ).map(([, s]) => s);

  // ---- columns: logic by the longest way from an input; inputs, settings and the values of the cycle before stand
  // right before the block that uses them
  const isShared = (b) => !isPrevious(b) && !b.inputs.some(Boolean);
  const isPlacedLate = (b) => isShared(b) || isPrevious(b);
  const depth = new Map(known?.flatMap((column, c) => column.map((b) => [b, c]))); // in a loop, other pins give other columns
  const depthOf = (b, path = []) => {
    if (!depth.has(b)) {
      let d = 1;
      if (!path.includes(b)) for (const s of b.inputs) if (s && s !== b && !isPlacedLate(s)) d = Math.max(d, depthOf(s, [...path, b]) + 1);
      depth.set(b, d);
    }
    return depth.get(b);
  };
  if (loopEnd) depthOf(loopEnd);
  for (const b of blocks) if (!isPlacedLate(b)) depthOf(b);
  const last = Math.max(1, ...blocks.filter((b) => depth.has(b)).map((b) => depth.get(b)));
  if (outputsLast) for (const b of blocks) if (isOutput(b)) depth.set(b, last);
  const beforeUse = (b, path = []) => {
    if (!depth.has(b)) {
      const users = consumers.get(b).filter(([c]) => c !== b && !path.includes(c));
      depth.set(b, users.length ? Math.min(...users.map(([c]) => beforeUse(c, [...path, b]))) - 1 : 0);
    }
    return depth.get(b);
  };
  for (const b of blocks) beforeUse(b);
  // no empty columns
  const used = [...new Set(depth.values())].sort((a, b) => a - b);
  for (const b of blocks) depth.set(b, used.indexOf(depth.get(b)));
  const count = used.length;
  const columns = range(0, count).map(() => []);

  let top = TOP;
  const placed = new Set();
  const found = inSections ? sectionsOf(blocks, isShared) : [new Set(blocks)];
  const sections = sectionOrder.length ? sectionOrder.map((i) => found[i]) : found;
  for (const section of sections) {
    // ---- order in a column: as the pins they are wired to, from top to bottom
    const order = [];
    const visit = (b) => {
      if (placed.has(b)) return;
      placed.add(b);
      for (const s of inputsByHeight(b)) if (depth.get(s) < depth.get(b)) visit(s);
      order.push(b);
    };
    for (const b of section) if (isOutput(b)) visit(b);
    for (const b of section) visit(b);
    for (const b of [...order]) for (const s of b.inputs) if (s) visit(s);
    top = arrangeSection(order, top) + SECTION;
  }
  arrangeSection(
    blocks.filter((b) => !placed.has(b)), // inputs that nothing uses
    top,
  );

  /** Heights of the blocks of one section, from `top`. @returns {number} its lowest row */
  function arrangeSection(order, top) {
    if (!order.length) return top;
    const here = new Set(order);
    const own = range(0, count).map((c) => order.filter((b) => depth.get(b) === c));
    const stack = (column) => {
      let y = top;
      for (const b of column) {
        b.y = y + LABEL;
        y = b.y + shape.get(b).h + GAP;
      }
    };
    if (known) known.forEach((column, c) => (own[c] = column.filter((b) => here.has(b))));
    own.forEach(stack);
    for (let i = 0; i < sweeps && !known; i++) {
      for (let c = 1; c < count; c++) {
        own[c] = sortedBy(own[c], (b) => {
          const ys = b.inputs.filter((s) => s && here.has(s) && depth.get(s) < c).map(outY);
          return ys.length ? average(ys) : b.y;
        });
        stack(own[c]);
      }
      for (let c = count - 2; c >= 0; c--) {
        own[c] = sortedBy(own[c], (b) => {
          const to = consumers.get(b).filter(([t]) => here.has(t) && depth.get(t) > c);
          return to.length ? average(to.map(([t, pin]) => inY(t, pin))) : b.y;
        });
        stack(own[c]);
      }
    }
    // ---- straight wires: a block lines up with its source, as far as the gaps allow
    const lineUpWithSource = (b, c) => {
      let pins = b.inputs.map((s, pin) => [pin, s]).filter(([, s]) => s && here.has(s) && depth.get(s) < c && s !== b);
      if (!pins.length) return null;
      pins = sortedBy(pins, ([pin]) => shape.get(b).ins[pin][1]);
      const m = pins.length;
      let middle = pins.slice(half(m - 1), half(m) + 1);
      if (m === 2) {
        const [a, z] = pins.map(([, s]) => consumers.get(s).length);
        if (a !== z) middle = [a < z ? pins[0] : pins[1]];
      }
      return average(middle.map(([pin, s]) => outY(s) - shape.get(b).ins[pin][1]));
    };
    const lineUpWithTargets = (b, c) => {
      const ys = consumers
        .get(b)
        .filter(([t]) => here.has(t) && depth.get(t) > c)
        .map(([t, pin]) => inY(t, pin));
      return ys.length && shape.get(b).out ? (Math.min(...ys) + Math.max(...ys)) / 2 - shape.get(b).out[1] : null;
    };
    const align = (c, back) => {
      const column = own[c];
      if (!column.length) return;
      const wanted = column.map((b) => lineUpWithSource(b, c) ?? (back ? lineUpWithTargets(b, c) : null) ?? b.y);
      const offset = [];
      column.reduce((sum, b) => (offset.push(sum), sum + shape.get(b).h + GAP + LABEL), 0);
      const pools = []; // [sum, count]: neighbours that would swap places share their average
      const mean = (p) => p[0] / p[1];
      wanted.forEach((w, i) => {
        pools.push([w - offset[i], 1]);
        while (pools.length > 1 && mean(pools[pools.length - 2]) > mean(pools[pools.length - 1])) {
          const p = pools.pop();
          pools[pools.length - 1][0] += p[0];
          pools[pools.length - 1][1] += p[1];
        }
      });
      const ys = pools.flatMap((p) => new Array(p[1]).fill(mean(p)));
      const down = Math.max(0, top + LABEL - ys[0]);
      column.forEach((b, i) => (b.y = Math.floor(ys[i] + down + offset[i] + 0.5)));
    };
    for (let i = 0; i < 3; i++) {
      for (let c = 1; c < count; c++) align(c, false);
      if (i < 2) for (let c = count - 2; c >= 0; c--) align(c, true);
    }
    // a block that feeds one pin moves to that pin's row when there is room
    for (let c = 0; c < count - 1; c++) {
      const column = sortedBy(own[c], (b) => b.y);
      column.forEach((b, i) => {
        const to = consumers.get(b);
        if (!shape.get(b).out || to.length !== 1 || depth.get(to[0][0]) <= c || !here.has(to[0][0])) return;
        const y = inY(...to[0]) - shape.get(b).out[1];
        const [above, below] = [column[i - 1], column[i + 1]];
        const low = above ? above.y + shape.get(above).h + GAP + LABEL : -Infinity;
        const high = below ? below.y - shape.get(b).h - GAP - LABEL : Infinity;
        if (low <= y && y <= high) b.y = y;
      });
    }
    const up = Math.min(...order.map((b) => b.y)) - (top + LABEL);
    for (const b of order) b.y -= up;
    own.forEach((column, c) => columns[c].push(...column));
    return Math.max(...order.map((b) => b.y + shape.get(b).h));
  }

  // ---- lanes: which vertical wires run in the channel left of each column
  const blocksRow = (y, from, to) =>
    range(from, to).some((c) => columns[c].some((b) => b.y - LABEL - 1 <= y && y <= b.y + shape.get(b).h + 1));
  let lowest, usedRows, wires, tracks;
  const freeRow = (from, to, near, low, high) => {
    const taken = range(from, to + 1).flatMap((c) => columns[c].map((b) => [b.y - LABEL - 1, b.y + shape.get(b).h + 1]));
    const free = (y) => low <= y && y < high && !usedRows.has(y) && taken.every(([a, z]) => y < a || y > z);
    let [up, down] = [Math.min(Math.floor(near), high - 1), Math.max(Math.floor(near) + 1, low)];
    while (up >= low || down < high) {
      const y = up >= low && (down >= high || near - up <= down - near) ? up-- : down++;
      if (!free(y)) continue;
      usedRows.add(y);
      return y;
    }
    return null;
  };
  /** Lanes for the blocks as they stand. @returns {null | {target, pin}} a pin whose wire has to share a row */
  const chooseLanes = () => {
    const lanes = range(0, count + 1).map(() => new Map()); // key -> [top, bottom]
    const useLane = (c, key, ...ys) => {
      const [low, high] = lanes[c].get(key) || [1e9, -1e9];
      lanes[c].set(key, [Math.min(low, ...ys), Math.max(high, ...ys)]);
    };
    lowest = Math.max(...blocks.map((b) => b.y + shape.get(b).h));
    wires = [];
    // a wire on a row of its own keeps off the rows of all pins
    usedRows = new Set(blocks.flatMap((b) => [...(shape.get(b).out ? [outY(b)] : []), ...b.inputs.map((_, pin) => inY(b, pin))]));
    const fromLeft = lanes.map(() => []); // [row, key]: a wire that comes from the left on this row up to its lane
    const toRight = lanes.map(() => []); // [row, key, wire]: a wire that goes from its lane to the right on this row
    for (const s of blocks)
      for (const [target, pin] of consumers.get(s)) {
        const [from, to] = [depth.get(s), depth.get(target)];
        const [y0, y1] = [outY(s), inY(target, pin)];
        const [leave, enter] = [`out ${s.id}`, `in ${s.id}`];
        const wire = { s, target, pin, from, to, leave, enter, row: null };
        wires.push(wire);
        fromLeft[from + 1].push([y0, leave]);
        if (to > from) {
          const passes = to > from + 1;
          // round the blocks in between, on a row that is chosen now: the lanes must know how far their wires go
          if (passes && blocksRow(y0, from + 1, to)) wire.row = freeRow(from + 1, to - 1, (y0 + y1) / 2, TOP - 8, 2000);
          useLane(from + 1, leave, y0, passes ? (wire.row ?? y0) : y1);
          if (passes) {
            toRight[from + 1].push([wire.row ?? y0, leave, wire]);
            useLane(to, enter, wire.row ?? y0, y1);
            fromLeft[to].push([wire.row ?? y0, enter]);
          }
          toRight[to].push([y1, to === from + 1 ? leave : enter, wire]);
        } else {
          const low = Math.max(...[s, target].map((b) => b.y + shape.get(b).h)) + 2;
          const near = loopsBelow.has(target) ? low : (y0 + y1) / 2;
          wire.row =
            freeRow(to, from, near, loopsBelow.has(target) ? low : TOP - 8, lowest + 2) ?? freeRow(to, from, lowest + 4, lowest + 4, 5000);
          useLane(from + 1, leave, y0, wire.row);
          fromLeft[from + 1].push([wire.row, leave]);
          useLane(to, enter, y1, wire.row);
          if (target !== s) {
            toRight[to].push([wire.row, enter, wire]);
            toRight[to].push([y1, enter, wire]);
          }
        }
      }
    // Wires that do not overlap share a track. Side by side they stand in the order with the fewest crossings.
    // On a row that one wire uses from the left and another to the right, the first must end before the second starts.
    let clash = null;
    const sourceOf = (key) => key.split(" ")[1];
    const inside = (y, [low, high]) => low < y && y < high;
    tracks = lanes.map((channel, c) => {
      const lefts = new Map([...channel.keys()].map((key) => [key, []]));
      const rights = new Map([...channel.keys()].map((key) => [key, []]));
      for (const [y, key] of fromLeft[c]) lefts.get(key)?.push([y]);
      for (const [y, key, wire] of toRight[c]) rights.get(key)?.push([y, wire]);
      /** What it costs that `a` stands nearer the target than `b`, and the wire that has to move if it cannot. */
      const costs = new Map();
      const cost = (a, b) => {
        const key = `${a}|${b}`;
        if (!costs.has(key)) {
          const [spanA, spanB] = [channel.get(a), channel.get(b)];
          let sum = 0;
          let wire = null;
          if (sourceOf(a) !== sourceOf(b))
            for (const [y] of lefts.get(a)) {
              if (inside(y, spanB)) sum++;
              const other = rights.get(b).find(([row]) => row === y);
              if (other) [sum, wire] = [sum + 1000, other[1]];
            }
          for (const [y] of rights.get(b)) if (inside(y, spanA)) sum++;
          costs.set(key, { sum, wire });
        }
        return costs.get(key);
      };
      const order = sortedBy([...channel], ([, [a, z]]) => -(z - a)).map(([key]) => key);
      for (let again = order.length > 1, passes = 0; again && passes < 60; passes++) {
        again = false;
        for (let i = 1; i < order.length; i++)
          if (cost(order[i], order[i - 1]).sum < cost(order[i - 1], order[i]).sum) {
            [order[i - 1], order[i]] = [order[i], order[i - 1]];
            again = true;
          }
      }
      const at = new Map();
      for (const [i, key] of order.entries()) {
        const [low, high] = channel.get(key);
        let track = 0;
        for (const k of order.slice(0, i)) {
          const [a, z] = channel.get(k);
          const apart = sourceOf(k) === sourceOf(key) ? 1 : APART;
          if (low > z + apart || a > high + apart) continue;
          track = Math.max(track, at.get(k) + 1);
          clash ??= cost(k, key).wire;
        }
        at.set(key, track);
      }
      return { at, count: Math.max(0, ...at.values()) + (at.size ? 1 : 0) };
    });
    return clash;
  };
  for (let tries = 0; tries < 200; tries++) {
    const clash = chooseLanes();
    if (!clash) break;
    const from = clash.target.y; // this block and those below it, one row down
    for (const b of columns[clash.to]) if (b.y >= from) b.y++;
  }

  // ---- x positions
  const widest = (c) => Math.max(...columns[c].map((b) => shape.get(b).dx + shape.get(b).w + shape.get(b).right));
  const columnX = [];
  let x = LEFT;
  for (let c = 0; c < count; c++) {
    const lanesWidth = LANE * tracks[c].count;
    x += c ? Math.max(MIN_CHANNEL, 4 + lanesWidth) : Math.max(4, 2 + lanesWidth);
    columnX.push(x);
    for (const b of columns[c]) b.x = round(x);
    x += widest(c) + 2;
  }
  const channelX = [LEFT, ...columnX.map((left, c) => left + widest(c) + 2)];
  const laneX = (c, key) => {
    const { at, count: n } = tracks[c];
    const fromLeft = LANE * (n - 1 - at.get(key));
    if (c === count) return round(channelX[c] + 1 + fromLeft);
    return round((channelX[c] + columnX[c] - 2) / 2 - (LANE * (n - 1)) / 2 + fromLeft);
  };

  // ---- corner points
  const routes = new Map();
  for (const { s, target, pin, from, to, leave, enter, row } of wires) {
    const [y0, y1] = [outY(s), inY(target, pin)];
    const x1 = laneX(from + 1, leave);
    let points;
    if (target === s) {
      const y = s.y + shape.get(s).h + 1;
      points = [
        [x1, y],
        [target.x - 2, y],
      ];
    } else if (to === from + 1) points = [[x1, y1]];
    else {
      const x2 = laneX(to, enter);
      if (to > from && row === null)
        points = [
          [x2, y0],
          [x2, y1],
        ];
      else {
        points = [
          [x1, row],
          [x2, row],
          [x2, y1],
        ];
      }
    }
    if (!routes.has(s)) routes.set(s, []);
    const end = [target.x, y1];
    routes.get(s).push({
      target,
      pin,
      end,
      branch: [x1, y0],
      corners: corners([s.x + shape.get(s).out[0], y0], [[x1, y0], ...points, [target.x - 2, y1]], end),
    });
  }
  return {
    columns,
    sections: sections.length,
    width: Math.trunc(x + 14),
    height: Math.max(lowest + 4, ...wires.map((w) => w.row ?? 0)) + 6,
    routes,
  };
}

const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

/** The corners of the line start -> points -> end, without repeated and straight-through points. */
function corners(start, points, end) {
  const line = [start];
  for (const q of [...points, end]) {
    const p = line[line.length - 1];
    if (samePoint(p, q)) continue;
    const before = line[line.length - 2];
    if (before && [0, 1].some((i) => before[i] === p[i] && p[i] === q[i])) line[line.length - 1] = q;
    else line.push(q);
  }
  return line.slice(1, -1);
}

/** The connection lines of the .aut file. */
export function wireLines(blocks, routes) {
  const lines = [];
  const text = (w, points) => `${points.map(([x, y]) => `${x},${y};`).join("")}${w.target.n},${w.pin}`;
  for (const s of blocks) {
    const wires = routes.get(s);
    if (!wires) continue;
    if (wires.length === 1) {
      lines.push(`>${s.n}:0 = {{${text(wires[0], wires[0].corners)}}}`);
      continue;
    }
    const { branch } = wires[0];
    const parts = wires.map(
      (w) =>
        `{${text(
          w,
          corners(
            branch,
            w.corners.filter((q) => !samePoint(q, branch)),
            w.end,
          ),
        )}}`,
    );
    lines.push(`>${s.n}:0 = {{${branch}${parts.join("")}}}`);
  }
  // the dot right of an output block: without it EBO never gets the value
  for (const b of blocks) if (isOutput(b)) lines.push(`>${b.n}:0 = {{${b.x + 14},${b.y + (b.type === "PO" ? 6 : 4)}.}}`);
  return lines;
}

/** Two blocks that lie on top of each other, or null. */
export function findOverlap(blocks) {
  const boxes = blocks.map((b) => {
    const s = shapeOf(b);
    return { b, x0: b.x, y0: b.y - LABEL, x1: b.x + s.dx + s.w + s.right, y1: b.y + s.h };
  });
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [p, q] = [boxes[i], boxes[j]];
      if (p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1) return [p.b, q.b];
    }
  return null;
}

/** Stretches where the wires of two sources lie on each other: drawn like that, they look connected. */
export function sharedWires(blocks, routes) {
  const lines = piecesOf(blocks, routes);
  const shared = [];
  for (const [i, a] of lines.entries())
    for (const b of lines.slice(i + 1)) {
      if (a.s === b.s) continue;
      for (const [along, across] of [
        [0, 1],
        [1, 0],
      ]) {
        if (new Set([a.p, a.q, b.p, b.q].map((p) => p[across])).size > 1) continue;
        const from = Math.max(Math.min(a.p[along], a.q[along]), Math.min(b.p[along], b.q[along]));
        const to = Math.min(Math.max(a.p[along], a.q[along]), Math.max(b.p[along], b.q[along]));
        if (to > from) shared.push([a.s, b.s]);
      }
    }
  return shared;
}
