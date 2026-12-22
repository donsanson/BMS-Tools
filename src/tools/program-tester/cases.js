// Runs one test case of "Test all" (unit 20): from a restart, set inputs, hold
// them, and write down the outputs at every change and at the end of every hold.
import { createSimulator } from "./simulator.js";
import { createTracker, listGoals } from "./goals.js";

/**
 * @typedef {{set: Record<string, number>, hold: number}} Step `hold` in seconds
 * @typedef {{clock: Date, steps: Step[]}} Case the first step sets every input
 * @typedef {{time: number, outputs: Record<string, number | null>, reason?: string}} Check
 */

/**
 * A step that starts at time T and holds H seconds runs the cycles T … T + H − cycle;
 * its end check is the last of them. Settings the case does not set keep the value
 * of the backup; script outputs and variables start at 0.
 * @param {object} program from `readPrograms`
 * @param {Case} testCase
 * @param {{goals?: import("./goals.js").Goal[], listen?: Function}} [options] `listen` hears the
 *   comparisons as the tracker does: (block or line, index, kind, a, b)
 * @returns {{checks: Check[], reached: Set<string>, problems: {time: number, output: string, reason: string}[], cycles: number,
 *   timeline: Record<string, [number, number | null][]>, ends: number[]}} `timeline`: each output's value in the first
 *   cycle and at every change; `ends`: the time of the last cycle of each step
 */
export function runCase(program, testCase, { goals = listGoals(program), listen } = {}) {
  const tracker = createTracker(program, goals);
  const probe = listen
    ? (...x) => {
        tracker.probe(...x);
        listen(...x);
      }
    : tracker.probe;
  const sim = createSimulator(program, { start: testCase.clock, probe, fresh: true });
  const checks = [];
  const problems = [];
  const reasons = new Set();
  let last = null; // outputs of the last cycle, as text to compare
  let cycles = 0;
  const timeline = Object.fromEntries(program.outputs.map((o) => [o.name, []]));
  const ends = [];

  const look = () => {
    const outputs = {};
    let reason;
    for (const o of program.outputs) {
      const r = sim.read(o.name);
      outputs[o.name] = "value" in r ? r.value : null;
      if (!("value" in r)) {
        reason ??= r.reason;
        if (!reasons.has(r.reason)) {
          reasons.add(r.reason);
          problems.push({ time: sim.time, output: o.name, reason: r.reason });
        }
      }
    }
    return reason === undefined ? { time: sim.time, outputs } : { time: sim.time, outputs, reason };
  };
  const write = (check) => {
    if (checks.at(-1)?.time !== check.time) checks.push(check);
  };

  // Each step starts in the last cycle at or before its time (the sum of the holds before
  // it), so times off the cycle grid do not add up from step to step. A step shorter than
  // a cycle runs no cycle of its own: the next step's values follow at once.
  const cycleAt = (t) => Math.floor(t / sim.cycle + 1e-9);
  let start = 0;
  let check = null;
  testCase.steps.forEach((step, k) => {
    sim.force(step.set);
    const end = start + step.hold;
    let count = cycleAt(end) - cycleAt(start);
    if (k === testCase.steps.length - 1 && cycles + count === 0) count = 1;
    start = end;
    if (!count) {
      ends.push(check ? check.time : -sim.cycle);
      return;
    }
    for (let i = 0; i < count; i++) {
      sim.step();
      cycles++;
      tracker.observe(sim);
      check = look();
      for (const [name, v] of Object.entries(check.outputs)) {
        const line = timeline[name];
        if (!line.length || line.at(-1)[1] !== v) line.push([check.time, v]);
      }
      const now = JSON.stringify(check.outputs);
      if (last !== null && now !== last) write(check);
      last = now;
    }
    write(check);
    ends.push(check.time);
  });
  return { checks, reached: tracker.reached, problems, cycles, timeline, ends };
}
