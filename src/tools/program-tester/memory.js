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
  RAMP: {
    inputs: 1,
    params: 1,
    start: zero,
    make: ([increment], { cycle }) => {
      const most = Math.abs(increment) * cycle;
      return ([input], out) => out + Math.min(Math.max(input - out, -most), most);
    },
  },
  // 1 while it asks for a pulse; the I/O module makes the pulse as long as its input says
  PO: {
    inputs: 1,
    params: 1,
    start: zero,
    make: ([shortest], { cycle }) => {
      let seconds = 0;
      return ([input]) => {
        seconds += Math.max(input, 0);
        if (seconds < Math.min(shortest, cycle)) return 0;
        seconds = 0;
        return 1;
      };
    },
  },
  FILT: {
    inputs: 1,
    params: 1,
    start: zero,
    make: ([time], { cycle, real }) => {
      const t = time < cycle ? 0 : time; // shorter than a cycle: no filter
      return ([input], out) => real((t * out + cycle * input) / (t + cycle));
    },
  },
  SHI: {
    inputs: 2,
    params: 1,
    start: initial,
    make:
      () =>
      ([value, sample], out) =>
        on(sample) ? int16(value) : out,
  },
  PIDI: { inputs: 7, params: 2, start: zero, make: pidi },
  PIDA: { inputs: 8, params: 4, start: zero, make: pida },
  PIDP: { inputs: 8, params: 4, start: zero, make: pidp },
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
  PULSE: { inputs: 2, params: 0, make: pulse },
  HYST: { inputs: 1, params: 2, make: hysteresis },
  AHYST: { inputs: 1, params: 2, make: analogHysteresis },
  // An alarm counts whole seconds. Priority and texts do not change the value; the alarm itself is EBO's.
  ALARM: { inputs: 1, params: 2, more: true, make: alarm },
  NCYC: { inputs: 0, params: 2, make: cycleCounter },
  OSC: { inputs: 0, params: 2, make: oscillator },
  SEQ: { inputs: 1, params: 4, make: sequencer },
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
  DATE: clock((d) => d.getDate()),
  MONTH: clock((d) => d.getMonth() + 1),
};

/** On- and off-time in seconds of a block that waits, else null. An alarm counts whole seconds. */
export function delaysOf(b) {
  if (b.type !== "DELAY" && b.type !== "ALARM") return null;
  const times = b.param.split(",").slice(0, 2).map(Number);
  return b.type === "ALARM" ? times.map(Math.trunc) : times;
}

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

/** On for the given seconds, in whole cycles (rounded up), from each rise of the input; a new rise starts it again. */
function pulse(_, { cycle }) {
  let last = false;
  let left = 0; // cycles
  return ([input, seconds]) => {
    const now = on(input);
    if (now && !last) left = Math.max(0, Math.ceil(seconds / cycle - 1e-6));
    else if (left) left--;
    last = now;
    return Number(left > 0);
  };
}

/** On at the first limit, Off at the second one, else as it was; the first limit may be the lower one. */
function hysteresis([activate, deactivate]) {
  const [a, d] = [Math.fround(activate), Math.fround(deactivate)];
  let out = 0;
  return ([v]) => {
    if (a < d ? v <= a : v >= a) out = 1;
    else if (a < d ? v >= d : v <= d) out = 0;
    return out;
  };
}

/** Follows the input outside its two limits. Between them it keeps the limit `fall` coming from below, `rise` from above. */
function analogHysteresis([rise, fall]) {
  const [low, high] = [Math.min(rise, fall), Math.max(rise, fall)].map(Math.fround);
  let out = 0;
  return ([v]) => {
    if (v < low || v > high) out = v;
    else if (out < low) out = Math.fround(fall);
    else if (out > high) out = Math.fround(rise);
    return out;
  };
}

function alarm([onTime, offTime]) {
  if (onTime < 0 || offTime < 0) throw new Error("block ALARM with a time below 0 is not supported");
  return delay(Math.trunc(onTime) * 1000, Math.trunc(offTime) * 1000);
}

/** One step per cycle from the first value to the last, then again from the first. */
function cycleCounter([first, last]) {
  const steps = Math.abs(last - first) + 1;
  let count = 0;
  return () => first + Math.sign(last - first) * (count++ % steps);
}

/** Pulses in whole cycles: both times are rounded up. */
function oscillator([period, pulse], { cycle }) {
  const cycles = (seconds) => Math.max(0, Math.ceil(seconds / cycle - 1e-6));
  const [every, long] = [Math.max(1, cycles(period)), cycles(pulse)];
  let count = 0;
  return () => Number(count++ % every < long);
}

/**
 * Stage n of M goes On above n × 100 / (M + 1) %, plus a hysteresis above 0, and Off below that limit, plus a
 * hysteresis below 0. With a period (ms) only one stage goes On at a time, a period after the one before. The value
 * has one bit per stage. With rotation the stage that is On the longest goes Off first, and the next one is the one
 * after the last that went On.
 */
function sequencer([stages, rotation, period, hysteresis]) {
  const count = Math.trunc(stages);
  if (count < 1 || count > 16) throw new Error(`block SEQ with ${stages} stages is not supported`);
  const limit = (n) => (n * 100) / (count + 1);
  const [above, below] = [Math.max(hysteresis, 0), Math.min(hysteresis, 0)];
  let active = 0;
  let oldest = 0; // only rotation moves it
  let last = -Infinity; // time of the last start
  return ([v], time) => {
    while (active && v < limit(active) + below) {
      active--;
      if (rotation) oldest = (oldest + 1) % count;
    }
    while (active < count && v > limit(active + 1) + above && (!(period > 0) || time - last >= period)) {
      active++;
      last = time;
    }
    let bits = 0;
    for (let i = 0; i < active; i++) bits |= 1 << ((oldest + i) % count);
    return int16(bits);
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

/**
 * PID for a valve or damper with two pulse outputs: the output is how many seconds it must run now (below 0: close),
 * in parts of at most one cycle. The proportional part follows the measured value, not the control error. The change of
 * the derivative part is filtered (N = 8); while the controller is off or in its dead zone that change stands still.
 */
function pidi([controlInterval, strokeTime], { cycle }) {
  const every = Math.max(1, Math.floor((controlInterval || cycle) / cycle + 1e-9)); // cycles per control interval
  const h = every * cycle;
  const stroke = strokeTime > 0 ? strokeTime : 60;
  let count = 0;
  let [lastY, lastStep, damping] = [0, 0, 0]; // measured value, its last change, change of the derivative part
  let left = 0; // seconds still to run
  return ([y, setpoint, mode, gain, ti, td, deadZone]) => {
    const isDue = count++ % every === 0;
    const m = Math.trunc(mode);
    const e = setpoint - y;
    if (isDue) {
      const step = y - lastY;
      let du = 0;
      if (m === 1 && Math.abs(e) >= deadZone) {
        damping = td > 0 ? (td * damping + 8 * td * gain * (lastStep - step)) / (td + 8 * h) : 0;
        du = gain * ((ti > 0 ? (h / ti) * e : 0) - step) + damping;
      }
      [lastY, lastStep] = [y, step];
      left = Math.min(Math.max((du * stroke) / 100, -h), h);
    }
    if (m !== 1) {
      left = 0;
      return m === 2 ? cycle : m === 3 ? -cycle : 0;
    }
    const now = Math.min(Math.max(left, -cycle), cycle);
    left -= now;
    return now;
  };
}

/**
 * Positional PID, as the block diagram in the help of the editor, with a filtered derivative (N = 8). The
 * proportional part follows the measured value with an integral time, else the control error. It starts from its
 * last output in the first cycle, after a stop, after the dead zone and when gain or times change. The tracking
 * input `u` (its own output, normally) pulls the integral part back while the output is at a limit.
 */
function pidp([controlInterval, uMin, uMax, strokeTime], { cycle }) {
  const every = Math.max(1, Math.floor((controlInterval || cycle) / cycle + 1e-9)); // cycles per control interval
  const h = every * cycle;
  const most = strokeTime > 0 ? ((uMax - uMin) * h) / strokeTime : Infinity;
  const limited = (v) => Math.min(Math.max(v, uMin), uMax);
  let count = 0;
  let settings = ""; // gain and times in use; "" = start again
  let [integral, derivative, lastY, free] = [0, 0, 0, 0]; // free: the control signal before its limits
  return ([y, setpoint, mode, gain, ti, td, deadZone, u], out) => {
    if (ti < 0 || td < 0) throw new Error("block PIDP with a negative Ti or Td is not supported");
    const isDue = count++ % every === 0;
    const m = Math.trunc(mode);
    if (m !== 1) {
      settings = "";
      return m === 2 ? uMax : m === 3 ? uMin : limited(u);
    }
    if (!isDue) return out;
    const e = setpoint - y;
    if (Math.abs(e) < deadZone || gain === 0) {
      settings = "";
      return limited(u);
    }
    if (settings !== `${gain} ${ti} ${td}`) {
      settings = `${gain} ${ti} ${td}`;
      [integral, derivative, lastY] = [out + gain * y, 0, y];
    } else if (ti > 0) integral += (h / (td > 0 ? ti / 2 : ti / 4)) * (u - free);
    derivative = td > 0 ? (td * derivative - gain * td * 8 * (y - lastY)) / (td + 8 * h) : 0;
    free = derivative + (ti > 0 ? integral - gain * y : gain * e + (uMax + uMin) / 2);
    if (ti > 0) integral += ((gain * h) / ti) * e;
    lastY = y;
    return Math.min(Math.max(limited(free), out - most), out + most);
  };
}
