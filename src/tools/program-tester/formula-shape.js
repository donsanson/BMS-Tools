// The size and the pins of a formula block (XPB, XPI, XPR) in the Menta editor, in units of the diagram: measured in the
// editor, and equal to where the wires of real diagrams end.

/**
 * @param {string} text the formula, "@" between its lines
 * @param {number} count number of inputs
 * @returns {{w: number, h: number, pins: number[], out: number}} heights from the top of the block
 */
export function formulaShape(text, count) {
  const lines = text.split("@");
  const textHeight = 3 * lines.length + 8;
  const h = Math.max(11, textHeight + (textHeight % 2 ? 0 : 1), 3 * count);
  const step = count > 2 ? Math.floor((h - 3) / (count - 1)) : h - 5;
  const first = count === 2 ? 2 : Math.floor((h - 1 - (count - 1) * step) / 2);
  return {
    w: Math.max(54, 8 * Math.max(...lines.map((l) => l.length)) + 12) / 5,
    h,
    pins: Array.from({ length: count }, (_, i) => first + i * step + 1),
    out: Math.floor(h / 2) + 1,
  };
}
