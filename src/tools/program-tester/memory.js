// Function Block blocks that remember something or follow time. All were compared
// cycle by cycle with the simulation of the Menta editor 7.1 (spec 19); where its
// help says something else, the editor counts. Pin order is the order in the
// diagram file, checked on real programs.

import { int16 } from "./formula.js";

const on = (v) => v !== 0;

const initial = ([value]) => value;
const zero = () => 0;

/**
 * Blocks that read their inputs in this cycle and show the result in the next
 * one. `start(parameters)` is the value of the first cycle;
 * `make(parameters, {cycle (s)})` → (inputs, output now) → next output.
 */
export const NEXT_CYCLE = {
  SR: {
    inputs: 2,
    params: 1,
    start: initial,
    make:
      () =>
      ([set, reset], out) =>
        on(set) && on(reset) ? 1 - out : on(set) ? 1 : on(reset) ? 0 : out,
  },
  SHB: {
    inputs: 2,
    params: 1,
    start: initial,
    make:
      () =>
      ([state, sample], out) =>
        on(sample) ? Number(on(state)) : out,
  },
  SHR: {
    inputs: 2,
    params: 1,
    start: initial,
    make:
      () =>
      ([value, sample], out) =>
        on(sample) ? value : out,
  },
  ACCUM: { inputs: 3, params: 1, start: initial, make: () => sum(1) },
  INTEG: { inputs: 3, params: 1, start: initial, make: (_, { cycle }) => sum(cycle) },
  RT: { inputs: 2, params: 1, start: zero, make: runTime },
  PIDA: { inputs: 8, params: 4, start: zero, make: pida },
  DELB: {
    inputs: 1,
    params: 1,
    start: initial,
    make:
      () =>
      ([a]) =>
        Number(on(a)),
  },
  DELR: {
    inputs: 1,
    params: 1,
    start: initial,
    make:
      () =>
      ([a]) =>
        a,
  },
  DELI: {
    inputs: 1,
    params: 1,
    start: initial,
    make:
      () =>
      ([a]) =>
        int16(a),
  },
};

const clock = (part) => ({
  inputs: 0,
  params: 0,
  make:
    (_, { start }) =>
    (__, time) =>
      part(new Date(start.getTime() + time)),
});

/** Other blocks with a memory or a clock: `make(parameters, {cycle (s), start})` → (inputs, time in ms) → output. */
export const TIMED = {
  DELAY: { inputs: 1, params: 2, make: ([onTime, offTime]) => delay(onTime * 1000, offTime * 1000) },
  TRIG: { inputs: 1, params: 1, make: trigger },
  TCYC: {
    inputs: 0,
    params: 0,
    make:
      (_, { cycle }) =>
      () =>
        cycle,
  },
  SECOND: clock((d) => d.getSeconds()),
  MINUTE: clock((d) => d.getMinutes()),
  HOUR: clock((d) => d.getHours()),
  WDAY: clock((d) => d.getDay() || 7),
};

/** The output follows the input once the input has kept its new state for the on- or off-time. */
function delay(onTime, offTime) {
  let out = 0;
  let since = null; // when the input started to differ from the output
  return ([input], time) => {
    if (Number(on(input)) === out) since = null;
    else {
      since ??= time;
      if (time - since >= (out ? offTime : onTime)) {
        out = Number(on(input));
        since = null;
      }
    }
    return out;
  };
}

/**
 * Mode 0 and 1: rise, 2: fall, 3: both. An input that is on in the first cycle
 * counts as a rise. Above 3 the help and the editor do not agree: refused.
 */
function trigger([mode]) {
  if (mode > 3) throw new Error(`block TRIG with the mode (${mode}) is not supported`);
  let last = false;
  return ([input]) => {
    const now = on(input);
    const changed = now !== last;
    last = now;
    return Number(changed && (mode === 3 || now === (mode !== 2)));
  };
}

/** Unit 0 = hours, 1 = minutes, 2 = seconds. */
function runTime([unit], { cycle }) {
  const size = [3600, 60, 1][unit];
  if (!size) throw new Error(`block RT with the unit (${unit}) is not supported`);
  let cycles = 0;
  return ([running, reset]) => {
    if (on(reset)) cycles = 0;
    else if (on(running)) cycles++;
    return Math.min(32767, Math.floor((cycles * cycle) / size + 1e-9));
  };
}

/** Adds its input once per cycle, times the given factor, until it is reset. */
function sum(factor) {
  return ([input, reset, resetValue], out) => (on(reset) ? resetValue : out + input * factor);
}

/**
 * Incremental PID; P or PD control when the integral time is 0. It starts as if
 * the error and the measured value were 0 before. Between two control intervals
 * and when it is off, the output follows the tracking input `u`, within the
 * limits; the modes for UMax and UMin act at once.
 */
function pida([controlInterval, uMin, uMax, strokeTime], { cycle }) {
  const every = Math.max(1, Math.floor((controlInterval || cycle) / cycle + 1e-9)); // cycles per control interval
  const h = every * cycle;
  let count = 0;
  let last = { e: 0, y: 0, y2: 0 }; // control error and measured values of the previous intervals
  const limited = (v) => Math.min(Math.max(v, uMin), uMax);
  return ([y, setpoint, mode, u, gain, ti, td, deadZone]) => {
    const isDue = count++ % every === 0;
    const e = setpoint - y;
    const { e: e1, y: y1, y2 } = last;
    if (isDue) last = { e, y, y2: y1 };
    const m = Math.trunc(mode);
    if (m === 2) return uMax;
    if (m === 3) return uMin;
    if (!isDue || m !== 1) return limited(u);
    let du = 0;
    if (Math.abs(e) >= deadZone && gain !== 0) {
      if (ti > 0) du = gain * (e - e1 + (h / ti) * e - (td * (y - 2 * y1 + y2)) / h);
      else du = gain * (e - (td * (y - y1)) / h) + (uMax + uMin) / 2 - u;
    }
    const most = strokeTime > 0 ? ((uMax - uMin) * h) / strokeTime : Infinity;
    return limited(u + Math.min(Math.max(du, -most), most));
  };
}
