// The files of a converted program, in the text of the desktop converter: the .aut for the Function Block
// Editor, the EBO import file and the report; and the files for all programs together.
import { isInputBlock, isOutputBlock } from "./graph.js";
import { wireLines } from "./layout.js";
import { withoutComment } from "./parse.js";
import { fixed, fmtnum, round } from "./python.js";

export const HOW_TO = `HOW TO LOAD A CONVERTED PROGRAM IN EBO (tested on site)
==========================================================
For each program:
 1. WorkStation: create a NEW Function Block Program with the program's name.
 2. Right-click it > Edit  (the Function Block Editor opens).
 3. File > Open > choose <program>.aut from this folder.
 4. File > Save, then close the editor. EBO compiles the program.
 5. Bind the inputs and outputs listed in <program>_report.txt.

Test by forcing INPUTS only - a forced output keeps its forced value and hides the result.
A converted script also has an FBP_<program>.xml, but importing an XML alone gives a program without
compiled code (Compilation valid = False), which the server does not run. Use the .aut way above.
`;

/** Named constants used as a block setting, e.g. DELAY(Wait_Time,0). */
const constantsOf = (blocks) => blocks.filter((b) => b.constant).map((b) => b.constant);

/** The diagram. Without the checksum line: only the editor knows it, and adds it on File > Save. */
export function autText({ blocks, routes, width, height }, title, date, origin = "Converted from script program by script2fbd") {
  blocks.forEach((b, i) => (b.n = i + 1));
  const line = (n, name, x, y, kind, ids, body) => {
    const text = `"${name}"`;
    return `#${n}${text.padStart(Math.max(44 - `#${n}`.length, text.length + 1))} [${x},${y},0,${kind}] ${ids} = ${body}`;
  };
  const day = `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`;
  const lines = [
    "[Aut]",
    "#0,11,5",
    `{${width},${height}`,
    ...blocks.map((b) => line(b.n, b.name, b.x, b.y, b.kind, `'0x10001','${b.note || ""}','${b.guid}'`, `${b.type} ${b.params}`)),
    line(
      blocks.length + 1,
      "",
      8,
      5,
      0,
      "'0x10001',''",
      `COMENT {Arial,-13,700,0,0,0,0,0,0 :Program Description: ${title.replace(/\s+/g, " ")}@@${origin}@@Revision: Rev 0.0@},0`,
    ),
    ...wireLines(blocks, routes),
    "}",
    "[Const]",
    "{",
    ...constantsOf(blocks).map((c) => `${c.name}~${fmtnum(c.value)}~'0x10001'~1~1~''`),
    "}",
    "[InitialBindings]",
    "{",
    "}",
    "[Ral]",
    '"",""',
    '~""',
    `#${day}-0:0:0`,
    `$${day}`,
    " ",
    "1,1000",
    "[Entr]",
    "{",
    ...blocks
      .filter((b) => b.type === "BI" || b.type === "RI")
      .map((b) => (b.type === "BI" ? `$"${b.name}",0,1,1,0,0,1,0` : `@"${b.name}",0,1,1,0,1,0,0,0,0,0,0`)),
    "}",
    "[Dev]",
    "{",
    ",TAC Xenta 700,3.7,,0,1,0",
    "}",
    "[Print]",
    "10,10,10,10,31,@",
    "[Fin]",
    "",
  ];
  const text = lines.join("\r\n");
  const strange = /[^\p{ASCII}]/u.exec(text);
  if (strange) throw new Error(`the Menta editor cannot read the character "${strange[0]}" in the name or description of the program`);
  return text;
}

const escapeXml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[c]);

async function packed(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

const VALUE_TYPES = {
  BINARY: ["system.pt.Boolean", "1", "0"],
  INTEGER: ["system.pt.Int16", "2", "0"],
  REAL: ["system.pt.Double", "5", "0x0000000000000000"],
};
const BINARY_BLOCKS = new Set(["BI", "BO", "XPB", "DELB", "DELAY", "HYST"]);
const valueType = (b) => (BINARY_BLOCKS.has(b.type) ? "BINARY" : b.type === "XPI" || b.type === "DELI" ? "INTEGER" : "REAL");
const settingOf = (b) => Number(b.params.slice(1, -1));

function hexDouble(v) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, v);
  return `0x${view.getBigUint64(0).toString(16).padStart(16, "0")}`;
}

function variableXml(v) {
  return `          <Variable Name                  = "${v.name}"
                    DisplayName           = "${v.display}"
                    Description           = "${escapeXml(v.note || "")}"
                    Visibility            = "${v.visibility}"
                    Optional              = "0"
                    VariableReference     = "${v.reference}"
                    ReadOnly              = "${v.readOnly}"
                    Static                = "0"
                    Scope                 = "${v.scope}"
                    Copy                  = "1"
                    Nullable              = "1"
                    ObjectFilter          = ""
                    ParameterFlags        = "${v.flags}"
                    >
              <Type Configurable = "No" Value = "${v.type}"/>
              <Unit Configurable = "No" Value = "0x10001"/>
              <InitReference/>
              <Runtime Nullable = "${v.nullable}">
                <ReadOnly    Configurable = "No" Value = "${v.readOnly}"/>
                <RetainLevel Configurable = "No" Value = "${v.retain}"/>
                <Forceable   Configurable = "No" Value = "${v.nullable}"/>
                <InitValue   DataType = "${v.dataType}" ${v.start}/>
              </Runtime>
          </Variable>
`;
}

function pointXml(b) {
  const binary = b.type === "BI" || b.type === "BO";
  const role = isInputBlock(b)
    ? { reference: "Application", readOnly: 0, scope: "Sys", flags: 133132 }
    : { reference: "No", readOnly: 1, scope: "Srv", flags: 137229 };
  return variableXml({
    ...role,
    name: b.name,
    display: b.name,
    visibility: "Normal",
    type: binary ? "system.pt.Boolean" : "system.pt.Double",
    dataType: binary ? "1" : "5",
    nullable: 1,
    retain: "ColdStart",
    start: 'Null="1"',
  });
}

/** Every block value is a public signal, named as EBO names them. */
function signalXml(name, display, b) {
  const [type, dataType, zero] = VALUE_TYPES[valueType(b)];
  const hidden = { visibility: "Hidden", reference: "No", readOnly: 1, flags: 4109, retain: "No", start: `Value="${zero}"` };
  const kind =
    b.type === "PVR"
      ? {
          visibility: "Normal",
          reference: "Central",
          readOnly: 0,
          flags: 12,
          retain: "ColdStart",
          note: b.note,
          start: `Value="${hexDouble(settingOf(b))}"`,
        }
      : b.type === "PIDA"
        ? { ...hidden, readOnly: 0, flags: 12 }
        : hidden;
  return variableXml({ ...kind, name, display, scope: "Sys", type, dataType, nullable: 0 });
}

const fileXml = (name, display, description, type, data) => `          <Parameter Name                  = "${name}"
                     DisplayName           = "${display}"
                     Description           = "${description}"
                     Visibility            = "Hidden"
                     Optional              = "0"
                     ReadOnly              = "1"
                     Static                = "1"
                     RTWriteable           = "0"
                     Unique                = "No"
                     Copy                  = "0"
                     Nullable              = "0"
                     ParameterFlags        = "4194321"
                     >
              <Type Configurable = "No" Value = "${type}"/>
              <Unit Configurable = "No" Value = "0x10001"/>
              <InitValue DataType="6" Null="0">
              <FileContents Size="${data.length}"><![CDATA[${data}]]>
              </FileContents>
            </InitValue>
          </Parameter>
`;

const REMEMBERS = new Set(["DELB", "DELR", "DELI", "DELAY", "PIDA", "HYST"]);

/** Which block of the diagram is which signal; EBO writes it again when the program is compiled. */
function mappingText(blocks) {
  const points = [...blocks.filter(isInputBlock), ...blocks.filter(isOutputBlock)];
  const rows = blocks.map((b, i) => {
    const type = valueType(b);
    const place = `CodIndex="${i + 1}"`;
    if (b.type === "PVR")
      return `<block ${place} AutIndex="${b.n}" Backup="1" Name="${b.name}" ObjectId="${b.guid}" Public="1" DataType="REAL" />`;
    if (points.includes(b))
      return (
        `<block ${place} OrderIndex="${points.indexOf(b)}" AutIndex="${b.n}" Backup="0" Name="${b.name}" ` +
        `ObjectId="${b.guid}" Public="1" DataType="${type}" Direction="${isInputBlock(b) ? "IN" : "OUT"}" />`
      );
    const backup = REMEMBERS.has(b.type) ? 1 : 0;
    return `<block ${place} AutIndex="${b.n}" Backup="${backup}" Name="${b.guid}" ObjectId="${b.guid}" Public="0" DataType="${type}" />`;
  });
  const constants = constantsOf(blocks).map(
    (c) => `<constant Name="${c.name}" Unit="1-1" UnitTemplateValue="0x10001" Value="${fmtnum(c.value)}" Datatype="REAL" Public="1" />`,
  );
  return `<mapping>${rows.join("")}${constants.length ? `<constants>${constants.join("")}</constants>` : "<constants />"}</mapping>`;
}

/** The EBO import file. */
export async function eboXml(info, blocks, aut, typeName) {
  const constants = constantsOf(blocks);
  const [autData, noCode, mapping] = await Promise.all([aut, "", mappingText(blocks)].map(packed));
  const signals = [
    ...constants.map((c) => signalXml(c.name, c.name, { type: "PVR", params: `(${fmtnum(c.value)})` })),
    ...blocks.map((b) => {
      if (isInputBlock(b) || isOutputBlock(b)) return signalXml(`${b.name}_FBValue`, `${b.name}_FBValue`, b);
      return b.type === "PVR" ? signalXml(b.name, b.name, b) : signalXml(b.guid, b.type === "PIDA" ? "" : b.name, b);
    }),
  ];
  const values = [
    ...blocks.filter(isOutputBlock).map((b) => [b.name, "0"]),
    ...blocks.filter((b) => b.type === "PVR").map((b) => [b.name, fmtnum(settingOf(b))]),
    ...constants.map((c) => [c.name, fmtnum(c.value)]),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<ObjectSet ExportMode="Special" Note="TypesFirst" SemanticsFilter="Special" Version="7.1.1.132">
  <MetaInformation>
    <ExportMode Value="Special"/>
    <SemanticsFilter Value="None"/>
    <RuntimeVersion Value="7.1.1.132"/>
    <SourceVersion Value="7.1.1.132"/>
    <ServerFullPath Value="/script2fbd"/>
  </MetaInformation>
  <Types>
    <ObjectType Name            = "${typeName}"
                DisplayName     = ""
                Description     = ""
                Base            = "menta.Program"
                Icon            = ""
                Abstract        = "0"
                Implements      = ""
                DefaultProperty = ""
                Version         = "1"
                >
      <PropertyTab Name = "BASIC">
        <PropertyGroup Name = "STATUS">
          <Parameter Name                  = "Complete"
                     DisplayName           = "Compilation valid"
                     Description           = "Tells if the program is complete and that it can be run by the server"
                     Visibility            = "Summary"
                     Optional              = "0"
                     ReadOnly              = "1"
                     Static                = "1"
                     RTWriteable           = "0"
                     Unique                = "No"
                     Copy                  = "0"
                     Nullable              = "0"
                     ParameterFlags        = "17"
                     >
              <Type Configurable = "No" Value = "system.pt.Boolean"/>
              <Unit Configurable = "No" Value = "0x10001"/>
              <InitValue DataType="1" Value="0"/>
          </Parameter>
          <Parameter Name                  = "RequiredFBPEngine"
                     DisplayName           = "Required Function Block Program engine"
                     Description           = "Required engine version for running this Function Block Program"
                     Visibility            = "Normal"
                     Optional              = "0"
                     ReadOnly              = "1"
                     Static                = "1"
                     RTWriteable           = "0"
                     Unique                = "No"
                     Copy                  = "0"
                     Nullable              = "0"
                     ParameterFlags        = "17"
                     >
              <Type Configurable = "No" Value = "system.pt.String"/>
              <Unit Configurable = "No" Value = "0x10001"/>
              <InitValue DataType="6" Value="3.0"/>
          </Parameter>
        </PropertyGroup>
        <PropertyGroup Name = "FILE">
${fileXml("AutFile", "Aut file", "Function block program file", "menta.AUTFile", autData)}${fileXml(
    "BinFile",
    "Binary function block program file",
    "Binary function block program file",
    "menta.BinaryMentaFile",
    noCode,
  )}${fileXml("MappingFile", "Mapping file", "Mapping", "menta.MappingFile", mapping)}        </PropertyGroup>
      </PropertyTab>
      <PropertyTab Name = "Inputs">
        <PropertyGroup Name = "Inputs">
${blocks.filter(isInputBlock).map(pointXml).join("")}        </PropertyGroup>
      </PropertyTab>
      <PropertyTab Name = "Public Signals">
        <PropertyGroup Name = "Public Signals">
${signals.join("")}        </PropertyGroup>
      </PropertyTab>
      <PropertyTab Name = "Outputs">
        <PropertyGroup Name = "Outputs">
${blocks.filter(isOutputBlock).map(pointXml).join("")}        </PropertyGroup>
      </PropertyTab>


    </ObjectType>

  </Types>
<ExportedObjects>
  <OI NAME="${escapeXml(info.name)}"${info.descr ? ` DESCR="${escapeXml(info.descr)}"` : ""} TYPE="${typeName}">
${values.map(([n, v]) => `    <PI Name="${n}" Value="${v}"/>\n`).join("")}    <PI Name="Enabled" Value="1"/>
    <PI Name="Task">
      <Reference DeltaFilter="0" Locked="1" Object="~/System/Tasks/Task 3" Retransmit="0" TransferRate="10"/>
    </PI>
  </OI>
</ExportedObjects>

</ObjectSet>
`;
}

/** What to bind, the logic of every block and how it was checked. */
export function reportText(info, { P, diagram, whyExact, whyNoPid }, fileBase) {
  const { blocks, ins, outs, texts } = diagram;
  const name = (k) => P.decls.get(k)?.name ?? k;
  const all = [...P.decls];
  const list = (entries, unit = "") => entries.map(([n, v]) => `${n} = ${fmtnum(v)}${unit}`).join(", ");
  const R = [
    `script2fbd report - ${info.name}`,
    "=".repeat(60),
    `source : ${info.source}`,
    "checksum: added by the Menta editor when you save the program (File > Save)",
    "",
    "INPUTS (bind manually in EBO):",
    ...[...ins].map(([k, b]) => `  ${b.type}  ${b.name.padEnd(22)} <- script ${P.decls.get(k).role} "${name(k)}"`),
    "OUTPUTS (bind manually in EBO):",
    ...[...outs].map(([k, b]) => `  ${b.type}  ${b.name.padEnd(22)} -> script ${P.decls.get(k).role} "${name(k)}"`),
    ...[...P.feedback]
      .filter(([k, of]) => k !== of)
      .map(
        ([k, of]) =>
          `  (script input "${name(k)}" is passed to a function argument documented as "current status of object` +
          ` calling function", i.e. the current value of "${name(of)}" itself: the diagram keeps that state` +
          " internally (its previous-scan value, block <name>_Prev) - no input and no binding needed)",
      ),
    "",
    `HOW TO LOAD IN EBO (tested on site): 1) WorkStation: create a NEW Function Block Program named "${fileBase}";`,
    `  2) right-click it > Edit; 3) in the editor File > Open > "${fileBase}.aut" (next to this report); 4) File > Save, close;`,
    "  5) bind the inputs/outputs below. EBO compiles on Save, so the program runs. (Importing the FBP_ XML alone",
    "  gives a program without compiled code - Compilation valid = False - which the server does not run.)",
    "  Test by forcing INPUTS only - a forced output keeps the forced value and hides the result.",
  ];
  const unused = all.filter(([k, d]) => d.role === "in" && !ins.has(k) && !P.feedback.has(k)).map(([, d]) => d.name);
  if (unused.length) R.push(`NOT USED by the script (no block created): ${unused.join(", ")}`);
  if (all.some(([, d]) => d.role === "pub"))
    R.push(
      "PUBLIC variables: each became an input (<name>_In) and an output (<name>).",
      "  Bind BOTH to the same value object so the program can read and write it.",
    );
  if (P.publicNotes.length)
    R.push(
      "SCRIPT PUBLIC VARIABLES - how each one is converted (decided from how the script uses it):",
      ...P.publicNotes.map((n) => `  ${n}`),
    );
  if (P.params.size)
    R.push(
      "TUNABLE SETTINGS (PVR blocks - change them in WorkStation on the program, no binding):",
      `  ${list([...P.params].map(([k, v]) => [name(k), v]))}`,
    );
  R.push("");
  if (P.form === "pid") R.push(...pidLines(P.pid));
  else if (P.form === "simple")
    R.push(
      "FORM: SIMPLIFIED - the script lines/Gotos were merged into one expression per value;",
      "      no line-number state machine. Checked against the script (see VERIFICATION).",
    );
  else {
    R.push(`FORM: EXACT line-by-line translation${whyExact ? `  (simplified form not possible: ${whyExact})` : ""}`);
    if (whyNoPid) R.push(`      (PID function kept as expression blocks, Menta PIDA not used: ${whyNoPid})`);
    R.push(
      `LINES / STATES: ${P.states.length}` +
        (P.states.length === 1 ? "" : '  (labels + Goto -> state number held in XPI + DELI block "Line")'),
      ...P.states.map((s, i) => `  state ${i}: line "${s.label}"${s.gate === null ? "" : ` after Wait ${fmtnum(s.gate)} s`}`),
    );
  }
  const assigned = (entries) => entries.map(([n, v]) => `${n}=${fmtnum(v)}`).join(", ");
  if (P.consts.size && P.form !== "pid")
    R.push(`CONSTANTS (set once by the script, written into the expressions): ${assigned([...P.consts])}`);
  if (P.init.size && P.form !== "pid")
    R.push(`START VALUES (InitValue of the previous-scan / latch blocks): ${assigned([...P.init].map(([k, v]) => [name(k), v]))}`);
  const constants = constantsOf(blocks);
  if (constants.length)
    R.push(
      `TUNABLE CONSTANTS (change in WorkStation on the program, no editing needed): ${list(
        constants.map((c) => [c.name, c.value]),
        " s",
      )}`,
    );
  R.push("", "EXPRESSIONS:", ...[...texts].map(([k, t]) => `  ${name(k).padEnd(22)} = ${t}`));
  if ([...texts.keys()].some((k) => k.startsWith("T") && !P.decls.has(k)))
    R.push("  (T1, T2 ... are intermediate blocks for sub-expressions that are shared or too long)");
  const code = info.code.split("\n").map(withoutComment).join("\n").toLowerCase();
  const called = [...P.library.functions.keys()]
    .filter((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\(`).test(code))
    .sort();
  if (called.length && P.form !== "pid")
    R.push(`USER FUNCTIONS inlined from the export: ${called.join(", ")} (arguments written by a function are passed back to the caller)`);
  R.push("");
  if (P.form === "pid") R.push(...pidCheckLines(P.pid));
  else if (P.form === "simple")
    R.push(
      "VERIFICATION: script interpreter vs. generated block diagram, 600 random input changes, each held until",
      "  settled (incl. every limit value +/-), outputs compared on every scan: IDENTICAL outputs",
    );
  else
    R.push(
      "VERIFICATION: script interpreter vs. generated block diagram, 3000 random scans (incl. every limit value +/-): IDENTICAL outputs",
    );
  R.push(
    "",
    "ASSUMPTIONS: FlowType Looping (a line repeats until Goto); Wait N holds the line N seconds (DELAY block).",
    "Not proven on a controller (the script engine and the diagram may differ): MOD of negative or fractional values,",
    "MOD 0 and division by 0 (taken as 0), SQRT/LN/LOG outside their range (taken as 0), and whether Wait N counts",
    "from the scan that reaches the Wait or the scan after it (taken as the scan after). See RULEBOOK section 12.",
  );
  if (P.form === "pid") R.push("PIDA form: compared after the inputs settle; one-scan timing differences vs. the script are possible.");
  return `${R.join("\n")}\n`;
}

const pidLines = ({ spec, gain, ti, td, K, share, start, mode }) => [
  `FORM: MENTA PID BLOCK (PIDA) - the script function ${spec.fn}() (line ${spec.line}) became one PIDA block.`,
  `  PIDA inputs : MV = ${spec.cv},  SP = ${spec.sp},  Mode = ${mode}`,
  "                (Mode 1 = control, 3 = output forced to UMin = 0 while the script switches the PID off)",
  `                TSg = start value block  D=1 ? C : ${start}   [A=MV, B=SP, C=PIDA output last scan, D=Mode last scan]`,
  "                  first scan after switch-on: TSg = the script's start value (kP x error + bias, integral 0);",
  "                  afterwards: TSg = the PIDA's own last output (normal operation)",
  "                G/Ti/Td/DZ from tunable parameters (PVR):",
  `  PID_Gain     = ${fmtnum(round(gain, 6))}   (script kP ${fmtnum(spec.kp)} x output range ${fmtnum(K)}` +
    (gain < 0 ? ", negative = direct action / cooling)" : ", reverse action / heating)"),
  `  PID_Ti       = ${fmtnum(round(ti, 6))} s   (kP / kI = ${fmtnum(spec.kp / spec.ki)} s; the script runs the PID line` +
    ` in ${fmtnum(round(share * 100, 1))} % of the scans because of its Goto loop, so the effective time is longer)`,
  `  PID_Td       = ${fmtnum(round(td, 6))} s,   PID_DeadZone = 0`,
  `  PIDA params  : ControlInt 0 (= program cycle), UMin 0, UMax ${fmtnum(K)}, StrokeTime 0`,
  `  Script bias ${fmtnum(spec.bias)} and the reset of InitialError / Integervalue are reproduced by the start value block;`,
  "  while off, Mode 3 holds the output at 0 (= integral 0, the PIDA has no separate integral memory).",
  "  The PID gains can be tuned in WorkStation (PID_Gain, PID_Ti, PID_Td, PID_DeadZone) without editing the diagram.",
];

const pidCheckLines = ({ spec, spread, worst, average, worstStart, starts }) => [
  "VERIFICATION: (1) logic around the PID (enable / off / scaling) vs. the script, 600 random input changes: IDENTICAL",
  `  (2) PIDA vs. the original ${spec.fn}() with the MAU switched on/off and a moving temperature:`,
  "      output 0 whenever the script turns the PID off: YES",
  `      output right after switch-on equals the script start value: YES (${starts} switch-ons, max difference ${fixed(worstStart, 3)} %)`,
  `      same dynamics: mean difference ${fixed(average, 2)} %, max ${fixed(worst, 2)} %; between limit hits the difference stays` +
    ` constant within ${fixed(spread, 2)} % (the script updates every 2nd scan).`,
  "      The remaining difference appears after the output has been at 0 % or 100 %: the script freezes its integral",
  "      there and stays on the limit longer, the PIDA leaves the limit as soon as the trend reverses.",
  "      In closed loop both settle at the same valve position (integral action).",
];
