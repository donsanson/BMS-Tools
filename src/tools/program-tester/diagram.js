// Function Block diagram: the readable text (`AutFile`) that the Menta editor
// saves → blocks and their wires. Nothing is skipped silently: a line of the
// diagram that is not understood is an error.

const COMMENT = /^#\d+\s+"[^"]*"\s+\[(-?\d+),(-?\d+)[^\]]*\].*?=\s*COMENT\s+(.*)$/;
const BLOCK = /^#(\d+)\s+"([^"]*)"\s+\[(-?\d+),(-?\d+)[^\]]*\].*?=\s*(\S+)\s*([({].*[)}])\s*$/;
const WIRE = /^>(\d+):(\d+) = (\{.*\})\s*$/;
// Page frames ("#0,11,5", "{108,65", "}"), the checksum (":50165") and empty lines.
const FRAME = /^(#\d+,\d+,\d+|\{\d+,\d+|[{}]|:\d+|)\s*$/;

/**
 * @param {string} text
 * @returns {Map<number, {id: number, name: string, type: string, param: string, x: number, y: number,
 *   inputs: number[], routes: number[][][]}>}
 *   `inputs[pin]` = the block wired to that pin, `routes[pin]` = corner points [x, y] of that wire
 */
export function readDiagram(text) {
  const start = text.indexOf("[Aut]");
  const end = text.indexOf("[Const]");
  if (start < 0 || end < start) throw new Error("This is not a Function Block diagram.");
  const blocks = new Map();
  const wires = [];
  for (const line of text.slice(start + 5, end).split(/\r?\n/)) {
    if (COMMENT.test(line)) continue;
    const b = BLOCK.exec(line);
    const w = !b && WIRE.exec(line);
    if (b) {
      const id = Number(b[1]);
      // Op!! is the NOT of the operator blocks (checked against saved outputs of a real program).
      blocks.set(id, {
        id,
        name: b[2],
        type: b[5] === "Op!!" ? "NOT" : b[5],
        param: b[6].slice(1, -1),
        x: Number(b[3]),
        y: Number(b[4]),
        inputs: [],
        routes: [],
      });
    } else if (w) {
      if (w[2] !== "0") throw new Error(`Block ${w[1]} has a second output; that is not supported.`);
      for (const end of wireEnds(w[3])) wires.push({ from: Number(w[1]), ...end });
    } else if (!FRAME.test(line)) throw new Error(`Unknown line in the diagram: ${line.slice(0, 80)}`);
  }
  for (const { from, to, pin, points } of wires) {
    for (const id of [from, to]) if (!blocks.has(id)) throw new Error(`A wire goes to block ${id}, which does not exist.`);
    const { inputs, routes } = blocks.get(to);
    if (inputs[pin] !== undefined) throw new Error(`Input ${pin} of block ${to} has two wires.`);
    inputs[pin] = from;
    routes[pin] = points;
  }
  return blocks;
}

/** The notes in a diagram: [{x, y, lines}]. */
export function readNotes(text) {
  return text
    .split(/\r?\n/)
    .map((line) => COMMENT.exec(line))
    .filter(Boolean)
    .map(([, x, y, body]) => ({ x: Number(x), y: Number(y), lines: noteLines(body) }))
    .filter((n) => n.lines.some(Boolean));
}

/** `{font,size,… :text@next line},0` → lines */
const noteLines = (body) =>
  body
    .replace(/^\{[^:]*:/, "")
    .replace(/\}(,\d+)?\s*$/, "")
    .split("@")
    .map((x) => x.trim());

/**
 * A wire is a tree: `{x,y;x,y{…branch…}{x,y;block,pin}}`; `x,y.` is an open end.
 * @returns {{to: number, pin: number, points: number[][]}[]} one entry per connected pin
 */
function wireEnds(text) {
  const ends = [];
  const part = /(-?\d+),(-?\d+)([;.{}])|[{}]/y;
  const branch = (start) => {
    const points = [...start];
    for (let m; (m = part.exec(text));) {
      if (m[0] === "}") return;
      if (m[0] === "{") branch(points);
      else if (m[3] === "}") {
        ends.push({ to: Number(m[1]), pin: Number(m[2]), points });
        return;
      } else {
        points.push([Number(m[1]), Number(m[2])]);
        if (m[3] === "{") branch(points);
      }
    }
    throw new Error(`A wire is not understood: ${text.slice(0, 80)}`);
  };
  part.lastIndex = 1;
  branch([]);
  return ends;
}
