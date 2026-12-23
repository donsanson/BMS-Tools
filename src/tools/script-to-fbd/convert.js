// Script exports in, Function Block programs out (port of the desktop S2FB converter 1.3.0).
import { analyse, NotSimple, classifyPublics, createLibrary, documentedFeedback, inferKinds } from "./analyse.js";
import { ConvertError, UndefinedPower, forgetExpressions } from "./expr.js";
import { autText, eboXml, reportText } from "./files.js";
import { buildDiagram, randomIds } from "./graph.js";
import { loadFile, withoutComment } from "./parse.js";
import { convertPid } from "./pid.js";
import { PidSkip, liftPid } from "./pidlift.js";
import { general, splitLines } from "./python.js";
import { testExact, testSettled } from "./selftest.js";

export const FORMS = { simple: "simplified", exact: "exact (line by line)", pid: "PIDA block" };

/** The simple form when it equals the script on every scan, otherwise the exact one. */
function convertProgram(info, { pida, ids }) {
  const exact = analyse(info, "exact");
  const exactKinds = inferKinds(exact);
  const settle = Math.max(8, 3 * exact.states.length + 4); // cycles until a change of the inputs has gone through every line
  let whyNoPid = "";
  try {
    const lifted = liftPid(info);
    if (lifted && pida) return { ...convertPid(lifted, exact, ids), whyExact: "", whyNoPid, settle };
    if (lifted) whyNoPid = "exact translation chosen (Menta PIDA is close to, not identical to, the script PID; opt in with S2FB_PIDA=1)";
  } catch (ex) {
    if (!(ex instanceof PidSkip || ex instanceof NotSimple || ex instanceof ConvertError)) throw ex;
    whyNoPid = ex.message;
  }
  let whyExact;
  try {
    const P = analyse(info, "simple");
    const kinds = inferKinds(P);
    P.feedback = documentedFeedback(info, P, kinds);
    for (const [k, v] of classifyPublics(P)) P.feedback.set(k, v);
    const diagram = buildDiagram(P, kinds, ids);
    const [d] = testSettled(exact, exactKinds, diagram, { feedback: P.feedback, everyScan: true });
    const depends = d ? null : P.unproven();
    if (!d && !depends && diagram.outs.size) return { P, kinds, diagram, differences: [], whyExact: "", whyNoPid, settle };
    if (depends) whyExact = `"${depends}" can depend on the current line`;
    else if (!d) whyExact = "the script only writes Public variables, and the exact form gives those an output";
    else
      whyExact =
        `simplified diagram differed from the script on scan ${d.at} ` +
        `(${d.name}: script ${general(d.script)}, diagram ${general(d.diagram)})`;
  } catch (ex) {
    if (!(ex instanceof NotSimple || ex instanceof ConvertError || ex instanceof UndefinedPower)) throw ex;
    whyExact = ex.message;
  }
  const diagram = buildDiagram(exact, exactKinds, ids);
  try {
    return { P: exact, kinds: exactKinds, diagram, differences: testExact(exact, exactKinds, diagram), whyExact, whyNoPid, settle: 3 };
  } catch (ex) {
    if (!(ex instanceof UndefinedPower)) throw ex;
    const lines = splitLines(info.code).flatMap((l, i) => (/\^|\*\*/.test(withoutComment(l)) ? [i + 1] : []));
    throw new ConvertError(
      lines[0] ?? 0,
      `a power has no defined result for some input values (the self-test reached ${ex.message}; ` +
        `power on script line(s) ${lines.join(", ") || "?"}). 0 to a negative power or a negative ` +
        "number to a fractional power is undefined, and what a controller does then is not proven, " +
        "so the program is not converted. Keep the values in range in the script (e.g. " +
        '"If A > 0 Then Y = A^B Else ...") or convert by hand',
    );
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i;
/** A name Windows accepts for a file. */
const fileName = (name) =>
  name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^\s*$/, "program")
    .replace(RESERVED, "$1_");

/** A file name for a program; two programs with one name do not overwrite each other's files. */
export function claimName(name, taken) {
  const safe = fileName(name);
  let base = safe;
  for (let n = 2; taken.has(base.toLowerCase()); n++) base = `${safe} (${n})`;
  taken.add(base.toLowerCase());
  return base;
}

/** The first function a script calls, itself or through another, that two files write differently. */
function ambiguousCall(code, library, different, seen = new Set()) {
  for (const [, word] of code.replace(/'.*/g, "").matchAll(/([A-Za-z_]\w*)\s*\(/g)) {
    const name = word.toLowerCase();
    if (!library.has(name) || seen.has(name)) continue;
    seen.add(name);
    const found = different.has(name) ? name : ambiguousCall(library.get(name), library, different, seen);
    if (found) return found;
  }
  return null;
}

/**
 * @param {{name: string, bytes: Uint8Array}[]} files  script exports; functions in any file serve every program
 * @param {{pida?: boolean, date?: Date, ids?: object, onProgress?: (done: number, total: number, name: string) => any}} [options]
 *   ids: block GUIDs and type names (random; fixed in the tests). onProgress may return a promise to wait for.
 * @returns {Promise<{programs: object[], functions: {file: string, names: string[]}[], problems: {file: string, error: string}[]}>}
 *   a program is {name, info, fileBase, form, aut, xml, report, diagram, P} or {name, info, error}
 */
export async function convertFiles(files, { pida = true, date = new Date(), ids = randomIds, onProgress = () => {} } = {}) {
  const infos = [];
  const library = new Map();
  const functions = [];
  const origin = new Map(); // function -> file
  const different = new Map(); // function -> the files that write it differently
  const problems = [];
  for (const f of files) {
    try {
      const r = loadFile(f.name, f.bytes);
      infos.push(...r.programs);
      r.functions.forEach((code, n) => {
        if (library.has(n) && library.get(n).trim() !== code.trim()) different.set(n, [...(different.get(n) || [origin.get(n)]), f.name]);
        library.set(n, code);
        origin.set(n, f.name);
      });
      if (!r.programs.length && r.functions.size) functions.push({ file: f.name, names: [...r.functions.keys()].sort() });
      if (!r.programs.length && !r.functions.size)
        problems.push({ file: f.name, error: "no script program or function found in this file" });
    } catch (ex) {
      problems.push({ file: f.name, error: `cannot read file: ${ex.message}` });
    }
  }
  const taken = new Set();
  const programs = [];
  for (const [i, info] of infos.entries()) {
    await onProgress(i, infos.length, info.name);
    // the library is parsed again for each program: its expressions belong to that program's table
    info.library = createLibrary(library);
    info.functions = library;
    forgetExpressions();
    ids.reset();
    try {
      if (info.fallThru) throw new ConvertError(0, "the flow type of this program is FallThru, only Looping can be converted");
      const twice = ambiguousCall(info.code, library, different);
      if (twice)
        throw new ConvertError(0, `the function ${twice} is not the same in ${different.get(twice).join(" and ")}: keep the right one`);
      const result = convertProgram(info, { pida, ids });
      if (!result.diagram.outs.size) throw new ConvertError(0, "the script writes no Output, so there is nothing to convert");
      if (result.differences.length) {
        const d = result.differences[0];
        throw new Error(
          `self-test failed: on scan ${d.at} ${d.name} is ${general(d.script)} in the script and ${general(d.diagram)} in the diagram`,
        );
      }
      const aut = autText(result.diagram, info.descr || info.name, date);
      const fileBase = claimName(info.name, taken);
      programs.push({
        name: info.name,
        info,
        fileBase,
        form: result.P.form,
        aut,
        xml: await eboXml(info, result.diagram.blocks, aut, ids.typeName()),
        report: reportText(info, result, fileBase),
        diagram: result.diagram,
        P: { ...result.P, ins: result.diagram.ins, outs: result.diagram.outs },
        settle: result.settle,
      });
    } catch (ex) {
      programs.push({ name: info.name, info, error: ex.message, refused: ex instanceof ConvertError });
    }
  }
  await onProgress(infos.length, infos.length, "");
  return { programs, functions, problems };
}
