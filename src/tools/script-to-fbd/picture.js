// Reads a screenshot of the Menta editor at normal zoom: blocks, names, formulas, settings and wires (unit 22, step B).
// It only compares with what the editor draws; what does not match for certain stays open and is asked.
import { formulaShape } from "../program-tester/formula-shape.js";
import { BLOCKS } from "./blocks.js";
import { lettersOf } from "./menta.js";
import { PICTURE_LETTERS } from "./picture-letters.js";

const [OTHER, BLACK, YELLOW, GREY] = [0, 1, 2, 3];
/** The most that a pixel of a letter may differ, of 255: screens smooth letters a little differently. With more, letters look alike. */
const TOLERANCE = 100;
const WAYS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
const range = (n) => Array.from({ length: n }, (_, i) => i);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------------- pixels ----------------
function createSheet({ width, height, data }) {
  const kinds = new Uint8Array(width * height);
  for (let i = 0; i < kinds.length; i++) {
    const [r, g, b] = [data[4 * i], data[4 * i + 1], data[4 * i + 2]];
    if (r < 90 && g < 90 && b < 90) kinds[i] = BLACK;
    else if (r > 200 && g > 200 && b < 90) kinds[i] = YELLOW;
    else if (r > 180 && r < 205 && Math.abs(r - g) < 9 && Math.abs(r - b) < 9) kinds[i] = GREY;
  }
  const has = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
  const channel = (x, y, c) => data[4 * (y * width + x) + c];
  return {
    width,
    height,
    kind: (x, y) => (has(x, y) ? kinds[y * width + x] : OTHER),
    /** How dark: letters are black or red on white or yellow, so green alone tells it. */
    ink: (x, y) => (has(x, y) ? 255 - channel(x, y, 1) : 0),
    redInk: (x, y) => (has(x, y) && channel(x, y, 0) > 230 ? 255 - channel(x, y, 1) : 0),
    isBlue: (x, y) => has(x, y) && channel(x, y, 2) > 180 && channel(x, y, 0) < 90 && channel(x, y, 1) < 90,
  };
}

// ---------------- letters ----------------
const fonts = new Map();
/** The letters of a font: {letters: [{c, width, first, ink: columns of rows}], top, bottom, most: columns before a letter's start}. */
function fontOf(name, quality) {
  const key = `${name} ${quality}`;
  if (fonts.has(key)) return fonts.get(key);
  const letters = Object.entries(PICTURE_LETTERS[name][quality]).map(([c, entry]) => {
    const [width, first, ...rows] = entry.split(" ");
    const columns = range(rows[0].length).map((x) => rows.map((row) => parseInt(row[x], 16) / 15));
    return { c, width: Number(width), first: Number(first), columns };
  });
  const rows = range(letters.find((l) => l.columns.length).columns[0].length);
  const used = rows.filter((y) => letters.some((l) => l.columns.some((column) => column[y])));
  const font = { letters, top: used[0], bottom: used.at(-1), before: Math.max(0, ...letters.map((l) => -l.first)) };
  fonts.set(key, font);
  return font;
}

const BEST = 8; // readings that are followed at the same time
/**
 * Reads one line of text by putting letters side by side as Windows does, until the pixels are the same.
 * @param {(x: number, y: number) => number} ink
 * @param {{from: number, to: number, y: number, start?: number}} place the columns to explain, the top of the letters, and
 *   where the first letter starts when that is known
 * @returns {string | null} "" when there is nothing, null when it cannot be read for certain
 */
function readLine(ink, name, { from, to, y, start }) {
  const found = [];
  for (const quality of ["smooth", "plain"]) {
    const font = fontOf(name, quality);
    const rows = range(font.bottom - font.top + 1).map((i) => i + font.top);
    /** How much a column differs from the letters over it (`clear`: what they leave of the paper); Infinity: not the same. */
    const misfit = (x, clear) => {
      let sum = 0;
      for (const row of rows) {
        const d = Math.abs(ink(x, y + row) - 255 * (1 - (clear?.[row] ?? 1)));
        if (d > TOLERANCE) return Infinity;
        sum += d;
      }
      return sum;
    };
    let first = from;
    while (first < to && rows.every((row) => ink(first, y + row) <= TOLERANCE)) first++;
    if (first === to) return "";
    const starts = start === undefined ? range(7).map((i) => first + 2 - i) : [start];
    let open = starts.map((x) => ({ x, done: from, clear: new Map(), text: "", cost: 0 }));
    while (open.length) {
      const next = [];
      for (const s of open)
        for (const l of font.letters) {
          const x = s.x + l.width;
          if (x > to + 3) continue;
          const clear = new Map(s.clear);
          l.columns.forEach((column, i) => {
            const at = s.x + l.first + i;
            clear.set(
              at,
              column.map((v, row) => (1 - v) * (clear.get(at)?.[row] ?? 1)),
            );
          });
          let { cost, done } = s;
          for (; done < Math.min(to, x - font.before) && cost < Infinity; done++) {
            cost += misfit(done, clear.get(done));
            clear.delete(done);
          }
          if (cost === Infinity) continue;
          const state = { x, done, clear, text: s.text + l.c, cost };
          next.push(state);
          let whole = cost;
          const end = Math.max(to, ...[...clear.keys()].map((c) => c + 1)); // a letter over the end is not there
          for (let c = done; c < end && whole < Infinity; c++) whole += misfit(c, clear.get(c));
          if (whole < Infinity && l.c !== " ") found.push({ text: state.text, cost: whole });
        }
      open = next.sort((a, b) => a.cost - b.cost).slice(0, BEST);
    }
  }
  found.sort((a, b) => a.cost - b.cost);
  const second = found.find((f) => f.text !== found[0].text);
  if (!found.length || (second && second.cost < 1.25 * found[0].cost + 150)) return null;
  return found[0].text;
}

// ---------------- blocks ----------------
/** The NOT block has no frame: its rows from the top, # black, y yellow. */
const NOT_ROWS = [
  "##",
  "#y##",
  "#yyy##",
  "#yyyyy##",
  "#yyyyyyy##",
  "#yyyyyyyyy##    ###",
  "#yyyyyyyyyyy## #yyy#",
  "#yyyyyyyyyyyyy##yyy#",
  "#yyyyyyyyyyyy###yyy#",
  "#yyyyyyyyyy##   ###",
  "#yyyyyyyy##",
  "#yyyyyy##",
  "#yyyy##",
  "#yy##",
  "###",
  "#",
];
const isNot = (sheet, x, y) =>
  NOT_ROWS.every((row, j) => [...row].every((c, i) => c === " " || sheet.kind(x + i, y + j) === (c === "#" ? BLACK : YELLOW)));

/** The frames of the blocks: {px, py, w, h, line: pixels of the frame, top: where its square of the grid starts}. */
function findFrames(sheet) {
  const { kind, width, height } = sheet;
  const black = (x, y) => kind(x, y) === BLACK;
  const frames = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!black(x, y) || !black(x, y + 1) || black(x - 1, y) || black(x, y - 1)) continue;
      if (isNot(sheet, x, y)) {
        frames.push({ px: x, py: y, w: 20, h: 16, line: 1, top: y, isNot: true });
        continue;
      }
      if (!black(x + 1, y)) continue;
      const line = kind(x + 1, y + 1) === YELLOW ? 1 : 2;
      if (line === 2 && !(black(x + 1, y + 1) && kind(x + 2, y + 2) === YELLOW)) continue;
      let [w, h] = [1, 1];
      while (black(x + w, y)) w++;
      while (black(x, y + h)) h++;
      const closed = w > 20 && h > 15 && range(w).every((i) => black(x + i, y + h - 1)) && range(h).every((j) => black(x + w - 1, y + j));
      if (closed) frames.push({ px: x, py: y, w, h, line, top: y - (line === 1 ? 1 : 0), isNot: false });
    }
  return frames;
}

/** Whether yellow is left that belongs to no whole block. */
function hasPartOfBlock(sheet, owner) {
  let left = 0;
  for (let y = 0; y < sheet.height; y++) for (let x = 0; x < sheet.width; x++) if (sheet.kind(x, y) === YELLOW && !owner(x, y)) left++;
  return left > 30;
}

function readType(sheet, f) {
  if (f.isNot) return "NOT";
  const { redInk } = sheet;
  const [from, to] = [f.px + f.line, f.px + f.w - f.line];
  const rows = range(f.h - 2 * f.line).map((i) => f.py + f.line + i);
  const top = rows.find((y) => range(to - from).some((i) => redInk(from + i, y) > TOLERANCE));
  if (top === undefined) return null;
  return readLine(redInk, "type", { from, to, y: top - fontOf("type", "smooth").top });
}

/** Whether a block of this type has this size. */
function hasSizeOf(type, f) {
  const known = BLOCKS[type];
  if (!known || known.formula || f.isNot) return Boolean(known);
  return Math.abs(f.w - 5 * known.w) <= 2 && Math.abs(f.h - 5 * known.h) <= 5;
}

/** The formula of a block. Its lines stand as in a block that is just high enough for them, also when many inputs make it higher. */
function readFormula(sheet, f) {
  const [from, to] = [f.px + 2, f.px + f.w - 2];
  const isEmpty = (y) => range(to - from).every((i) => sheet.ink(from + i, y) <= TOLERANCE);
  for (let count = 1; ; count++) {
    const height = 5 * formulaShape("@".repeat(count - 1), 0).h;
    if (height > f.h + 5) return null;
    const last = f.py + height - 17;
    if (!range(f.py + f.h - 2 - (last + 14)).every((i) => isEmpty(last + 14 + i))) continue;
    const lines = range(count).map((i) => readLine(sheet.ink, "formula", { from, to, y: last - 15 * (count - 1 - i) }));
    if (lines.every(Boolean)) return lines.join("");
  }
}

/** The values in the blue boxes of a block, from the top; null: not read. */
function readSettings(sheet, f) {
  const values = [];
  for (let y = f.py + 20; y < f.py + f.h; y++) {
    let x = f.px;
    while (x < f.px + f.w && !(sheet.isBlue(x, y) && sheet.isBlue(x + 1, y))) x++;
    let w = 0;
    while (sheet.isBlue(x + w, y)) w++;
    if (w < 40) continue;
    values.push(readLine(sheet.ink, "value", { from: x + 1, to: x + w - 1, y: y - 12 }) || null);
  }
  return values;
}

/** The name above a block: {text, open: must be given or completed}. */
function readName(sheet, f) {
  const text = readLine(sheet.ink, "name", { from: f.px - 1, to: f.px + f.w + 1, y: f.top - 12, start: f.px });
  if (text === null) return { text: "", open: true, unread: true };
  if (text.endsWith("...")) return { text: text.slice(0, -3), open: true };
  return { text, open: false };
}

// ---------------- wires ----------------
/** The rows of the arrow heads at the left of a block. */
const arrowsOf = ({ kind }, f) =>
  range(f.h)
    .map((i) => f.py + i)
    .filter((y) => range(5).every((i) => kind(f.px - 4, y - 2 + i) === BLACK) && range(4).every((i) => kind(f.px - 8 + i, y) === BLACK))
    .filter((y) => kind(f.px - 4, y - 3) !== BLACK && kind(f.px - 4, y + 3) !== BLACK);

function createTracer(sheet, blocks, owner) {
  const at = (x, y) => y * sheet.width + x;
  const outs = new Map(blocks.filter((b) => b.outRow).map((b) => [at(b.px + b.w, b.outRow), b]));
  const pins = new Set(blocks.flatMap((b) => b.pinRows.map((y) => at(b.px - 5, y))));
  const line = (x, y) => sheet.kind(x, y) === BLACK && !owner(x, y);
  const dot = (x, y) => range(9).every((i) => line(x - 1 + (i % 3), y - 1 + Math.floor(i / 3)));
  /** The middle of a dot: 5 pixels wide and high, without its corners. */
  const isCenter = (x, y) =>
    range(25).every((i) => i % 24 === 0 || i === 4 || i === 20 || line(x - 2 + (i % 5), y - 2 + Math.floor(i / 5)));

  /**
   * Everything that a wire reaches from a place: {sources, loose: its ends that lead nowhere, doubt: a branch without a dot}.
   * Such a branch is one wire drawn in pieces, or two wires that lie on each other. Then there are two sources, or an end
   * that leads nowhere: so with one source and no such end it is one wire.
   */
  return function follow(x0, y0, dx0) {
    const found = { sources: new Set(), loose: [], doubt: false };
    const seen = new Set();
    const todo = [[x0, y0, dx0, 0]];
    while (todo.length) {
      const [x0, y0, dx, dy] = todo.pop();
      let [x, y] = [x0, y0];
      for (;;) {
        const key = `${x},${y},${dx},${dy}`;
        if (seen.has(key)) break;
        seen.add(key);
        if (dx === -1 && outs.has(at(x, y))) {
          found.sources.add(outs.get(at(x, y)));
          break;
        }
        if (dx === 1 && pins.has(at(x, y))) break;
        if (dot(x, y)) {
          const center = [0, 1].map((i) => [x + i * dx, y + i * dy]).find(([cx, cy]) => isCenter(cx, cy));
          if (!center) {
            found.doubt = true;
            break;
          }
          for (const [ex, ey] of WAYS) {
            const [nx, ny] = [center[0] + 3 * ex, center[1] + 3 * ey];
            const back = ex === -dx && ey === -dy;
            if (!back && line(nx, ny) && line(nx + ex, ny + ey)) todo.push([nx, ny, ex, ey]);
          }
          break;
        }
        const sides = [
          [dy, dx],
          [-dy, -dx],
        ].filter(([sx, sy]) => line(x + sx, y + sy) && line(x + 2 * sx, y + 2 * sy));
        const goesOn = line(x + dx, y + dy);
        if (sides.length === 1 && goesOn) found.doubt = true;
        if (sides.length === 1 || !goesOn) for (const [sx, sy] of sides) todo.push([x + sx, y + sy, sx, sy]);
        if (sides.length === 2 && !goesOn) found.doubt = true;
        if (goesOn) [x, y] = [x + dx, y + dy];
        else if (sides.length) break;
        else if (sheet.ink(x + dx, y + dy) > 40 && line(x + 2 * dx, y + 2 * dy))
          [x, y] = [x + 2 * dx, y + 2 * dy]; // the thin line at the edge of a page
        else {
          found.loose.push([x, y]);
          break;
        }
      }
    }
    return found;
  };
}

// ---------------- the whole picture ----------------
/** How many boxes with a value the editor draws in a block. */
const boxesOf = (type) => ({ RI: 1, CURVE: 2, VECTOR: 3, POLY: 1 })[type] ?? BLOCKS[type].settings.length;

/** The settings as a list holds them, and what must be asked about them. */
function settingsFor(b, values, ask) {
  if (values.length !== boxesOf(b.type)) {
    ask("its settings were not read.");
    return range(BLOCKS[b.type].settings.length).map(() => "?");
  }
  const settings = values.map((v) => {
    if (v === null) {
      ask("a setting was not read. If the picture shows the name of a constant there, give its value.");
      return "?";
    }
    if (/^-?0\.00$/.test(v)) {
      ask(`a setting shows as ${v}, and the editor shows only two decimals. Give its real value.`);
      return "?";
    }
    if (/\.\d\d$/.test(v)) ask(`the setting ${v} can have more decimals than the two that the editor shows.`);
    return /e/i.test(v) ? String(Number(v)) : v;
  });
  if (b.type === "RI") {
    if (settings[0] !== "0") ask(`its TimeConst is ${settings[0]}. This tool writes 0: set it in the editor afterwards.`);
    return [];
  }
  if (!BLOCKS[b.type].rest) return settings;
  const count = values.at(-1);
  const what = { CURVE: `${count} points (x, y, x, y, ...)`, VECTOR: `${count} values`, POLY: `factors a0 to a${count}` }[b.type];
  ask(`${b.type} has ${what} that the editor does not draw. Look them up in the block.`);
  return [...settings.slice(0, -1), "?"];
}

const REFUSED = { blocks: [], questions: [], list: "" };
const NORMAL_ZOOM =
  "Take it again with the editor at normal zoom (Zoom menu, Normal), with the Snipping Tool, and save it as PNG without resizing. A phone picture, a scan or a drawing cannot be read.";

/**
 * @param {{width: number, height: number, data: Uint8ClampedArray}} image as a canvas gives it (RGBA)
 * @returns {{problem: string, blocks: object[], questions: {n: number, text: string, name?: true}[], list: string}} a block is
 *   {n, type, name: {text, open}, listName, formula?, settings, inputs: number or null per pin, px, py, w, h}. A question is
 *   about block n (0: the whole picture); `name`: the answer is a name for the listName of the block
 */
export function readPicture(image) {
  const sheet = createSheet(image);
  const frames = findFrames(sheet);
  const owners = new Uint16Array(sheet.width * sheet.height);
  frames.forEach((f, i) => {
    for (let y = f.py; y < f.py + f.h; y++) owners.fill(i + 1, y * sheet.width + f.px, y * sheet.width + f.px + f.w);
  });
  const owner = (x, y) => x >= 0 && y >= 0 && x < sheet.width && y < sheet.height && owners[y * sheet.width + x] > 0;
  const isCut = hasPartOfBlock(sheet, owner);
  if (!frames.length)
    return {
      ...REFUSED,
      problem: isCut
        ? `This picture is not at normal zoom, or was resized. ${NORMAL_ZOOM}`
        : `There are no blocks of the Menta editor in this picture. ${NORMAL_ZOOM}`,
    };
  const isGrey = (f) => range(f.w * f.h).filter((i) => sheet.kind(f.px + (i % f.w), f.py + Math.floor(i / f.w)) === GREY).length > 100;
  if (frames.some(isGrey))
    return { ...REFUSED, problem: "The simulation is on: its grey value boxes cover the settings. Stop it and take the picture again." };

  const questions = [];
  const blocks = frames.map((f, i) => ({ ...f, n: i + 1, type: readType(sheet, f), settings: [], inputs: [], pinRows: [] }));
  if (!blocks.some((b) => b.type && hasSizeOf(b.type, b)))
    return { ...REFUSED, problem: `This picture is not at normal zoom, or was resized. ${NORMAL_ZOOM}` };
  if (isCut) questions.push({ n: 0, text: "A block is covered or cut by the edge of the picture. It is not in the list.", line: "? = ?" });

  for (const b of blocks) {
    const ask = (text) => questions.push({ n: b.n, text: text[0].toUpperCase() + text.slice(1) });
    const known = b.type && hasSizeOf(b.type, b);
    b.name = readName(sheet, b);
    const arrows = arrowsOf(sheet, b);
    if (!known) {
      ask(`this tool cannot write the block${b.type ? ` ${b.type}` : ""}.`);
      Object.assign(b, { type: "", pinRows: arrows });
      continue;
    }
    const { formula, pins, out } = BLOCKS[b.type];
    const row = (units) => b.top + 5 * units + 2;
    if (formula) {
      b.formula = readFormula(sheet, b);
      if (!b.formula) ask("its formula was not read.");
      b.pinRows = arrows;
      b.outRow = row(Math.floor(b.h / 10));
      if (b.formula && lettersOf(b.formula).length !== arrows.length)
        ask(`its formula has ${plural(lettersOf(b.formula).length, "letter")} and the block ${plural(arrows.length, "input")}.`);
    } else {
      b.settings = settingsFor(b, readSettings(sheet, b), ask);
      b.pinRows = pins.map((p) => row(p.y));
      if (out) b.outRow = row(out.y);
      if (!b.isNot && arrows.length !== pins.length) ask("not all its inputs can be seen.");
    }
  }

  nameForList(blocks, questions);
  const follow = createTracer(sheet, blocks, owner);
  for (const b of blocks) {
    b.inputs = b.pinRows.map((y, i) => {
      const { sources, doubt, loose } = follow(b.px - 8, y, -1);
      if (sources.size === 1 && !(doubt && loose.length)) return [...sources][0].n;
      const which = b.pinRows.length > 1 ? `input ${i + 1} from the top` : "its input";
      questions.push({ n: b.n, text: `Where ${which} comes from cannot be seen for certain.` });
      return null;
    });
    if (!b.outRow) continue;
    const { loose } = follow(b.px + b.w, b.outRow, 1);
    const far = loose.filter(([x, y]) => y !== b.outRow || x > b.px + b.w + 10);
    if (far.length)
      questions.push({ n: b.n, text: "A wire from it ends at the edge of the picture or in nothing.", line: `? = ? <- ${b.listName}` });
  }
  questions.sort((a, b) => a.n - b.n);
  const read = blocks.map(({ n, type, name, listName, formula, settings, inputs, px, py, w, h }) => ({
    ...{ n, type, name: { text: name.text, open: name.open }, listName, settings, inputs, px, py, w, h },
    ...(formula !== undefined && { formula }),
  }));
  return { problem: "", blocks: read, questions, list: listOf(read, questions) };
}

/** Gives every block a name of its own for the list. One that a person must give holds a ? and the number of its block. */
function nameForList(blocks, questions) {
  for (const b of blocks) {
    const { text, open } = b.name;
    b.listName = text.replace(/\W/g, "_") || (open ? "" : `${b.type || "Block"}_${b.n}`);
    if (open)
      questions.push({ n: b.n, text: text ? `The editor cut its name: "${text}...". Complete it.` : "Its name was not read.", name: true });
    else if (/\W/.test(text))
      questions.push({ n: b.n, text: `A name holds only letters, digits and _ here: "${text}" is now "${b.listName}".` });
  }
  const users = Map.groupBy(blocks, (b) => b.listName.toLowerCase());
  for (const b of blocks) {
    const isShared = !b.name.open && users.get(b.listName.toLowerCase()).length > 1;
    if (isShared) questions.push({ n: b.n, text: `Another block has the name "${b.listName}" too. Give each its own.`, name: true });
    if (isShared || b.name.open) b.listName += `?${b.n}`;
  }
}

/** The list of blocks and wires (see block-list.js) with a ? for all that is open. */
function listOf(blocks, questions) {
  const names = new Map(blocks.map((b) => [b.n, b.listName]));
  const longest = Math.max(...blocks.map((b) => b.listName.length));
  const lines = blocks.map((b) => {
    const known = BLOCKS[b.type];
    const setting = known?.formula ? ` {${b.formula || "?"}}` : b.settings.length ? ` (${b.settings.join(",")})` : "";
    const wires = b.inputs.map((n, i) => (known?.byName ? `${known.pins[i].name}:` : "") + (names.get(n) ?? "?"));
    return `${b.listName.padEnd(longest)} = ${b.type || "?"}${setting}${wires.length ? ` <- ${wires.join(", ")}` : ""}`;
  });
  return [...lines, ...questions.flatMap((q) => q.line ?? []), ""].join("\n");
}
