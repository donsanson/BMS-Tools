// Draws a Function Block diagram as SVG, at the places and with the wires the
// programmer drew in the Menta editor. Values are filled in later by the screen.
import { esc } from "../../core/dom.js";
import { blockTitle, isDigital } from "./explain.js";

// Pixels per unit of the diagram; block sizes and pin heights in units,
// measured on the wires of real diagrams.
const SX = 8;
const SY = 9;
const IO = { w: 14, h: 8, out: 4, pins: [4] };
const SMALL = { w: 8, h: 7, out: 4, pins: [2, 6] };
const MEMORY = { w: 15, h: 12, out: 6, pins: [3, 9] };
const SHAPE = {
  BI: IO,
  BO: IO,
  RO: IO,
  HOUR: IO,
  MINUTE: IO,
  SECOND: IO,
  WDAY: IO,
  AND: SMALL,
  OR: SMALL,
  "Op&&": { ...SMALL, out: 2, pins: [2, 5] },
  "Op||": { ...SMALL, out: 2, pins: [2, 5] },
  "Op^^": { ...SMALL, out: 2, pins: [2, 5] },
  OpBR: { w: 8, h: 4, out: 2, pins: [2] },
  NOT: { w: 5, h: 4, out: 2, pins: [2] },
  SR: MEMORY,
  SHB: MEMORY,
  SHR: MEMORY,
  RT: MEMORY,
  ACCUM: { ...MEMORY, pins: [3, 6, 9] },
  INTEG: { ...MEMORY, pins: [3, 6, 9] },
  DELAY: { w: 14, h: 16, out: 8, pins: [8] },
  PIDA: { w: 22, h: 31, out: 15, pins: [4, 7, 10, 13, 16, 19, 22, 25] },
};
const FORMULA_PINS = 4;

export function shape(b) {
  if (SHAPE[b.type]) return SHAPE[b.type];
  if (!b.type.startsWith("XP")) return { w: 14, h: 12, out: 6, pins: [6] };
  const pins = b.inputs.map((_, i) => 2 + i * FORMULA_PINS);
  return { w: 13, h: Math.max(12, pins.length * FORMULA_PINS + 1), out: 6, pins };
}

/** Corner points of the wire into one pin, straight lines only. */
export function route(diagram, b, pin) {
  const from = diagram.get(b.inputs[pin]);
  const points = [
    [from.x + shape(from).w, from.y + shape(from).out],
    ...b.routes[pin],
    [b.x, b.y + (shape(b).pins[pin] ?? shape(b).pins.at(-1))],
  ];
  const out = [points[0]];
  for (const [x, y] of points.slice(1)) {
    const [px, py] = out.at(-1);
    if (x !== px && y !== py) out.push([x, py]);
    out.push([x, y]);
  }
  return out;
}

/**
 * @param {object} program a Function Block program from `readPrograms`
 * @returns {{svg: string, width: number, height: number}} blocks carry data-block, wires data-from and data-to
 */
export function draw(program) {
  const { diagram, notes = [] } = program;
  const blocks = [...diagram.values()];
  const wires = blocks.flatMap((b) => b.inputs.map((from, pin) => ({ from, to: b.id, points: route(diagram, b, pin) })).filter(Boolean));
  const xs = [
    ...blocks.flatMap((b) => [b.x, b.x + shape(b).w + 6]),
    ...wires.flatMap((w) => w.points.map((p) => p[0])),
    ...notes.map((n) => n.x),
  ];
  const ys = [
    ...blocks.flatMap((b) => [b.y, b.y + shape(b).h]),
    ...wires.flatMap((w) => w.points.map((p) => p[1])),
    ...notes.map((n) => n.y),
  ];
  const [x0, y0] = [Math.min(...xs) - 2, Math.min(...ys) - 2];
  const longest = Math.max(0, ...notes.map((n) => (n.x - x0) * SX + Math.max(...n.lines.map((l) => l.length)) * 6.2));
  const width = Math.max((Math.max(...xs) - x0 + 2) * SX, longest);
  const height = Math.max((Math.max(...ys) - y0 + 2) * SY, ...notes.map((n) => (n.y - y0) * SY + n.lines.length * 15 + 8));
  const at = (x, y) => [(x - x0) * SX, (y - y0) * SY];

  const svg = [
    `<svg class="pt-diagram" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Diagram of ${esc(program.name)}">`,
    ...notes.map((n) => {
      const [x, y] = at(n.x, n.y);
      return `<text class="pt-note" x="${x}" y="${y + 12}">${n.lines.map((l, i) => `<tspan x="${x}" y="${y + 12 + i * 15}">${esc(l)}</tspan>`).join("")}</text>`;
    }),
    ...wires.map(
      (w) => `<path class="pt-wire" data-from="${w.from}" data-to="${w.to}" d="M${w.points.map((p) => at(...p).join(" ")).join("L")}"/>`,
    ),
    ...blocks.map((b) => {
      const { w, h, out } = shape(b);
      const [x, y] = at(b.x, b.y);
      const title = blockTitle(b);
      const formula = b.type.startsWith("XP") ? b.param.replace(/@/g, " ").trim() : "";
      const fixed = b.type.startsWith("PV") && !b.name;
      const text = b.name || formula || (fixed ? b.param : "");
      const fits = Math.floor((w * SX - 8) / 6);
      const lines = text ? wrap(text, fits, Math.max(1, Math.floor((h * SY - 22) / 13))) : [];
      const small = h * SY < 50;
      return `<g class="pt-block${isDigital(b) ? " is-digital" : ""}" data-block="${b.id}" transform="translate(${x} ${y})"><title>${esc([title, b.name, formula].filter(Boolean).join(": "))}</title><rect width="${w * SX}" height="${h * SY}" rx="4"/><text class="pt-type" x="5" y="${small ? (h * SY) / 2 + 4 : 14}">${esc(shorten(title, fits))}</text>${small ? "" : lines.map((l, i) => `<text x="5" y="${29 + i * 13}">${esc(l)}</text>`).join("")}<text class="pt-now" x="${w * SX + 4}" y="${out * SY - 4}" data-now="${b.id}"></text></g>`;
    }),
    "</svg>",
  ].join("");
  return { svg, width, height };
}

const shorten = (text, most) => (text.length > most ? `${text.slice(0, Math.max(1, most - 1))}…` : text);

function wrap(text, most, rows) {
  const lines = [];
  let rest = text;
  while (rest && lines.length < rows) {
    lines.push(lines.length === rows - 1 ? shorten(rest, most) : rest.slice(0, most));
    rest = rest.slice(most);
  }
  return lines;
}
