// The blocks of the Menta editor that this tool writes: those that the Program Tester simulates as the editor does.
// Names, pins, settings and sizes as in the MentaBlocks.xml that EBO 7.1 installs with the editor.

const ON_OFF = "on/off";
const NUMBER = "number";
const WHOLE = "whole";

/** A pin as [name, type, pixels from the top of the block]. */
const pin = ([name, type, at]) => ({ name, type, y: Math.floor(at / 5) });

/**
 * `kind`: 1 public, + 2 changeable, + 4 kept over a restart, as in real diagrams; `pins` in the order of the file;
 * `settings`: [name, rule], see SETTING_RULES in block-list.js; `start`: a setting that may be left out, 0 then;
 * `rest`: names of any number of settings behind them; `suffix`: what the file has behind the settings.
 */
const block = (kind, width, height, pins, out, more = {}) => ({
  kind,
  w: width / 5,
  h: Math.round(height / 5),
  dx: 0,
  right: 0,
  pins: pins.map(pin),
  out: out && pin(["", ...out]),
  settings: [],
  ...more,
});

const start = (rule) => ({ settings: [["InitValue", rule]], start: true });
const formula = (type) => ({ kind: 0, formula: true, pins: [], out: { type }, settings: [] });
const clock = (about) => block(0, 54, 34, [], [WHOLE, 17], { about });
const gate = (about) =>
  block(
    0,
    29,
    34,
    [
      ["", ON_OFF, 6],
      ["", ON_OFF, 26],
    ],
    [ON_OFF, 16],
    { about },
  );
const PID_PINS = [
  ["MV", NUMBER, 17],
  ["SP", NUMBER, 32],
  ["Mode", WHOLE, 47],
  ["G", NUMBER, 62],
  ["Ti", NUMBER, 77],
  ["Td", NUMBER, 92],
  ["DZ", NUMBER, 107],
  ["TSg", NUMBER, 122],
];
const pid = (order, about) =>
  block(
    6,
    79,
    140,
    order.map((i) => PID_PINS[i]),
    [NUMBER, 72],
    {
      settings: [
        ["ControlInt", "time"],
        ["UMin", "number"],
        ["UMax", "number"],
        ["StrokeTime", "time"],
      ],
      byName: true,
      about,
    },
  );
const RI_MORE = "3,,0,0.5,60,0,,0,0,100,0,0,0,0,0,40,0,"; // as the editor writes it when it saves the block
const BI_MORE = "4,,0,0,.5,0,,,0,0,100,0,0,0,0,0";
const single = (type, out, about, settings = []) => {
  const [height, at] = [
    [34, 17],
    [54, 27],
    [74, 37],
  ][settings.length];
  return block(0, 54, height, type ? [["", type, at]] : [], [out, at], { settings, about });
};
const pair = (names, about) =>
  block(
    0,
    54,
    44,
    [
      [names[0], NUMBER, 12],
      [names[1], NUMBER, 32],
    ],
    [NUMBER, 22],
    { about },
  );
const outside = (type, about) => block(1, 54, 34, [], [type, 17], { about });
const sample = (type) =>
  block(
    4,
    64,
    54,
    [
      [type === ON_OFF ? "d" : "D", type, 12],
      ["c", ON_OFF, 42],
    ],
    [type, 27],
    {
      ...start({ [ON_OFF]: "bit", [WHOLE]: "whole", [NUMBER]: "number" }[type]),
      about: "keeps the value D of the last cycle in which c was On",
    },
  );
const total = (about) =>
  block(
    6,
    64,
    54,
    [
      ["i", NUMBER, 12],
      ["rs", ON_OFF, 27],
      ["rv", NUMBER, 42],
    ],
    [NUMBER, 27],
    { ...start("number"), about },
  );
const before = (type, rule) => block(4, 54, 54, [["", type, 27]], [type, 27], { ...start(rule), about: "the value of the cycle before" });
const setting = (type, rule) =>
  block(7, 54, 54, [], [type, 27], { settings: [["InitValue", rule]], about: "a setting that WorkStation can change" });

export const BLOCKS = {
  BI: block(1, 54, 34, [], [ON_OFF, 17], { dx: 8, params: BI_MORE, about: "On/Off input" }),
  RI: block(1, 54, 54, [], [NUMBER, 27], { dx: 8, params: `0,${RI_MORE}`, about: "number input" }),
  BO: block(1, 54, 34, [["", ON_OFF, 17]], null, { right: 12, about: "On/Off output" }),
  RO: block(1, 54, 34, [["", NUMBER, 17]], null, { right: 12, about: "number output" }),
  II: block(1, 54, 54, [], [WHOLE, 27], { dx: 8, ...start("mode 2"), suffix: `,${RI_MORE}`, about: "whole number input" }),
  PI: block(1, 54, 34, [], [WHOLE, 17], { dx: 8, params: `${BI_MORE},0`, about: "pulses counted in this cycle" }),
  IO: block(1, 54, 34, [["", WHOLE, 17]], null, { right: 12, about: "whole number output" }),
  PO: block(1, 54, 54, [["", NUMBER, 27]], null, {
    right: 12,
    settings: [["MinPulse", "time"]],
    about: "pulse output of an I/O module: the input is the length of the pulse in seconds, for PIDI",
  }),
  PVB: setting(ON_OFF, "bit"),
  PVI: setting(WHOLE, "whole"),
  PVR: setting(NUMBER, "number"),
  XPB: { ...formula(ON_OFF), about: "formula with an On/Off result" },
  XPI: { ...formula(WHOLE), about: "formula with a whole number as result" },
  XPR: { ...formula(NUMBER), about: "formula with a number as result" },
  AND: gate("On when both are On"),
  OR: gate("On when one is On"),
  XOR: gate("On when they differ"),
  NOT: block(0, 19, 14, [["", ON_OFF, 7]], [ON_OFF, 7], { about: "On when the input is Off" }),
  SR: block(
    4,
    64,
    54,
    [
      ["s", ON_OFF, 12],
      ["r", ON_OFF, 42],
    ],
    [ON_OFF, 27],
    { ...start("bit"), about: "s sets, r resets, one cycle later; changes over in every cycle while both are On" },
  ),
  TRIG: block(0, 54, 54, [["", ON_OFF, 27]], [ON_OFF, 27], {
    settings: [["Mode", "mode 3"]],
    about: "On for one cycle at a change; Mode 1 to On, 2 to Off, 3 both",
  }),
  PULSE: block(
    0,
    64,
    34,
    [
      ["t", ON_OFF, 7],
      ["pl", NUMBER, 27],
    ],
    [ON_OFF, 17],
    { about: "On for pl seconds from each time t goes On" },
  ),
  HYST: block(0, 54, 74, [["", NUMBER, 37]], [ON_OFF, 37], {
    settings: [
      ["Activate", "number"],
      ["Deactivate", "number"],
    ],
    about: "On at the first limit, Off at the second",
  }),
  DELAY: block(0, 54, 74, [["", ON_OFF, 37]], [ON_OFF, 37], {
    settings: [
      ["DelayOn", "time"],
      ["DelayOff", "time"],
    ],
    about: "goes On and Off this many seconds later",
  }),
  AHYST: single(NUMBER, NUMBER, "follows the input outside the two values; between them it keeps Fall coming from below, Rise from above", [
    ["Rise", "number"],
    ["Fall", "number"],
  ]),
  LIMIT: single(NUMBER, NUMBER, "follows the input between the two values", [
    ["MinValue", "number"],
    ["MaxValue", "number"],
  ]),
  MAX: pair(["", ""], "the higher input"),
  MIN: pair(["", ""], "the lower input"),
  PRCNT: single(NUMBER, NUMBER, "0 to 100 % between the two values", [
    ["Value0", "number"],
    ["Value100", "number"],
  ]),
  FILT: single(NUMBER, NUMBER, "follows the input slowly; starts at 0, one cycle later", [["TimeConst", "time"]]),
  CURVE: {
    ...single(NUMBER, NUMBER, "straight lines through points, x rising; Limit 1 keeps the end values outside them, 0 goes on", [
      ["Limit", "bit"],
      ["", ""],
    ]),
    settings: [["Limit", "bit"]],
    rest: ["x", "y"],
  },
  VECTOR: block(0, 64, 94, [["", NUMBER, 47]], [NUMBER, 47], {
    settings: [
      ["Xmin", "number"],
      ["Xmax", "number"],
    ],
    rest: ["y"],
    about: "straight lines through values at equal distances from Xmin to Xmax",
  }),
  POLY: { ...single(NUMBER, NUMBER, "a0 + a1 x + a2 x^2 + ...", [["", ""]]), settings: [], rest: ["a"], from: 0 },
  ENTH: pair(["T", "H"], "heat content of air in kJ/kg, from °C and %; a computer with US settings calculates in °F"),
  DELB: before(ON_OFF, "bit"),
  DELI: before(WHOLE, "whole"),
  DELR: before(NUMBER, "number"),
  SHB: sample(ON_OFF),
  SHR: sample(NUMBER),
  SHI: sample(WHOLE),
  RAMP: block(4, 54, 54, [["", NUMBER, 27]], [NUMBER, 27], {
    settings: [["Increment", "time"]],
    about: "follows the input by at most Increment per second",
  }),
  ACCUM: total("adds i in every cycle; rs sets it to rv"),
  INTEG: total("adds i per second; rs sets it to rv"),
  RT: block(
    6,
    64,
    54,
    [
      ["i", ON_OFF, 12],
      ["rs", ON_OFF, 42],
    ],
    [WHOLE, 27],
    { settings: [["Unit", "mode 2"]], about: "how long i was On; Unit 0 hours, 1 minutes, 2 seconds; rs resets" },
  ),
  PIDI: block(4, 79, 124, PID_PINS.slice(0, 7), [NUMBER, 62], {
    settings: [
      ["ControlInt", "time"],
      ["StrokeTime", "time"],
    ],
    byName: true,
    about: "PID for a valve or damper with two PO: seconds to run now, below 0 to close; Mode 0 off, 1 on, 2 open, 3 close",
  }),
  SEQ: block(0, 64, 114, [["", NUMBER, 57]], [WHOLE, 57], {
    settings: [
      ["Stages", "stages"],
      ["Rotate", "bit"],
      ["Period", "whole time"],
      ["Hysteresis", "number"],
    ],
    about: "stages for 0 to 100 %, one bit each; Rotate 1: the longest On goes Off first; Period in ms between two starts",
  }),
  ALARM: block(5, 64, 94, [["", ON_OFF, 47]], [ON_OFF, 47], {
    settings: [
      ["DelayOn", "whole time"],
      ["DelayOff", "whole time"],
      ["Priority", "priority"],
    ],
    suffix: ",'','','',''",
    about: "On while the alarm is on; the alarm itself is made in EBO",
  }),
  NCYC: {
    ...single(null, WHOLE, "counts one step in every cycle, then starts again", [
      ["InitValue", "whole"],
      ["Final", "whole"],
    ]),
    kind: 4,
  },
  OSC: single(null, ON_OFF, "On for PulseTime in every CycleTime, in seconds", [
    ["CycleTime", "time"],
    ["PulseTime", "time"],
  ]),
  PIDP: pid([0, 1, 2, 3, 4, 5, 6, 7], "PID with its own integral; Mode 0 off, 1 on, 2 UMax, 3 UMin; TSg = its own output"),
  // numbered in the file with the tracking signal after the mode
  PIDA: pid([0, 1, 2, 7, 3, 4, 5, 6], "PID that adds to TSg, its own output; Mode 0 off, 1 on, 2 UMax, 3 UMin"),
  HOUR: clock("the hour, 0 to 23"),
  MINUTE: clock("the minute, 0 to 59"),
  SECOND: clock("the second, 0 to 59"),
  WDAY: clock("the day of the week, 1 = Monday to 7 = Sunday"),
  DATE: clock("the day of the month, 1 to 31"),
  MONTH: clock("the month, 1 to 12"),
  RST: outside(ON_OFF, "On in the first cycle after a restart"),
  ERROR: outside(WHOLE, "system errors, one bit each"),
  TSCHI: block(1, 54, 44, [], [WHOLE, 22], { params: `${RI_MORE}`, about: "minutes to the next change of a time schedule" }),
  TCYC: block(0, 54, 34, [], [NUMBER, 17], { about: "the cycle time in seconds" }),
};
