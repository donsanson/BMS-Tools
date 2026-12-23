// Draws a Function Block diagram as SVG, at the places and with the wires the
// programmer drew in the Menta editor. Values are filled in later by the screen.
import { esc } from "../../core/dom.js";
import { blockTitle, isDigital } from "./explain.js";
import { formulaShape } from "./formula-shape.js";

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
const SIX = { w: 11, h: 11, out: 6, pins: [6] };
Object.assign(SHAPE, {
  XOR: SMALL,
  PULSE: { ...SIX, pins: [3, 9] },
  HYST: SIX,
  PIDP: SHAPE.PIDA,
  II: SIX,
  PO: SIX,
  FILT: SIX,
  POLY: SIX,
  SHI: MEMORY,
  ALARM: { w: 13, h: 19, out: 10, pins: [10] },
  VECTOR: { w: 13, h: 19, out: 10, pins: [10] },
  SEQ: { w: 13, h: 23, out: 12, pins: [12] },
  PIDI: { w: 16, h: 25, out: 13, pins: [4, 7, 10, 13, 16, 19, 22] },
  TSCHI: { w: 11, h: 9, out: 5, pins: [] },
  ...Object.fromEntries(["PI", "IO", "DATE", "MONTH", "RST", "ERROR"].map((type) => [type, IO])),
  ...Object.fromEntries(["MAX", "MIN", "ENTH"].map((type) => [type, { w: 11, h: 9, out: 5, pins: [3, 7] }])),
  ...Object.fromEntries(["LIMIT", "PRCNT", "AHYST", "NCYC", "OSC", "CURVE"].map((type) => [type, { w: 11, h: 15, out: 8, pins: [8] }])),
  ...Object.fromEntries(["HFDI", "HFAI", "HFDO", "HFAO"].map((type) => [type, IO])),
});
/** Operator blocks: small, two or three pins. */
const OPERATOR = { w: 8, h: 7, out: 3, pins: [2, 5, 8] };
const MACRO_PINS = 5; // a macro block sets its own distance; its wires tell where they really end

export function shape(b) {
  if (SHAPE[b.type]) return SHAPE[b.type];
  if (b.type === "HFB") {
    const pins = b.inputs.map((_, i) => 2 + i * MACRO_PINS);
    return { w: 14, h: Math.max(12, (MACRO_PINS + 1) * Math.max(pins.length, b.outputCount || 1)), out: 2, pins };
  }
  if (/^Op\W/.test(b.type)) return { ...OPERATOR, h: Math.max(4, 3 * b.inputs.length + 1), out: b.inputs.length > 2 ? 5 : 2 };
  return b.type.startsWith("XP") ? formulaShape(b.param.replace(/@$/, ""), b.inputs.length) : { w: 14, h: 12, out: 6, pins: [6] };
}

/** Corner points of the wire into one pin, straight lines only. */
export function route(diagram, b, pin) {
  const from = diagram.get(b.inputs[pin]);
  const corners = b.routes[pin];
  const macro = (x) => x.type === "HFB" && corners.length > 0;
  const points = [
    [
      from.x + shape(from).w,
      macro(from) ? corners[0][1] : from.y + shape(from).out + (from.type === "HFB" ? b.outputs[pin] * MACRO_PINS : 0),
    ],
    ...corners,
    [b.x, macro(b) ? corners.at(-1)[1] : b.y + (shape(b).pins[pin] ?? shape(b).pins.at(-1))],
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
 * @param {object} program a Function Block program from `readPrograms`; `pages`: from `readSheet`, else `diagram`
 * @returns {{svg: string, width: number, height: number}} blocks carry data-block, wires data-from and data-to: the
 *   block of the program whose value they show. The page of each macro block is drawn below the first page.
 */
export function draw({ name, diagram, notes, pages = [{ title: "", blocks: diagram, notes }] }) {
  const parts = pages.filter((p) => p.blocks.size || p.notes?.length).map(drawPage);
  const width = Math.max(...parts.map((p) => p.width));
  let y = 0;
  const all = parts.map((p) => {
    const heading = p.title ? HEADING : 0;
    const title = heading
      ? `<path class="pt-page" d="M0 ${y + 6}H${width}"/><text class="pt-page-title" x="${2 * SX}" y="${y + 32}">${esc(p.title)}</text>`
      : "";
    const at = y + heading;
    y = at + p.height;
    return `${title}<g transform="translate(0 ${at})">${p.svg}</g>`;
  });
  const svg = `<svg class="pt-diagram" viewBox="0 0 ${width} ${y}" width="${width}" height="${y}" role="img" aria-label="Diagram of ${esc(name)}">${all.join("")}</svg>`;
  return { svg, width, height: y };
}

const HEADING = 40; // pixels, above the page of a macro block

function drawPage({ title: heading, blocks: diagram, notes = [] }) {
  const blocks = [...diagram.values()];
  const shown = (b) => ("shows" in b ? b.shows : b.id);
  const wires = blocks.flatMap((b) =>
    b.inputs
      .map((from, pin) => ({
        from: diagram.get(from).shownAt?.[b.outputs[pin]] ?? shown(diagram.get(from)),
        to: shown(b) ?? "",
        points: route(diagram, b, pin),
      }))
      .filter(Boolean),
  );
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
      return `<g class="pt-block${isDigital(b) ? " is-digital" : ""}" ${shown(b) === undefined ? "" : `data-block="${shown(b)}" `}transform="translate(${x} ${y})"><title>${esc([title, b.name, formula].filter(Boolean).join(": "))}</title><rect width="${w * SX}" height="${h * SY}" rx="4"/><text class="pt-type" x="5" y="${small ? (h * SY) / 2 + 4 : 14}">${esc(shorten(title, fits))}</text>${small ? "" : lines.map((l, i) => `<text x="5" y="${29 + i * 13}">${esc(l)}</text>`).join("")}<text class="pt-now" x="${w * SX + 4}" y="${out * SY - 4}" data-now="${shown(b) ?? ""}"></text></g>`;
    }),
  ].join("");
  return { title: heading, svg, width, height };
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
