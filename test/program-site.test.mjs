// Program Tester on real backups (the pairs of `.local-test/upgrade-sites.json`,
// see upgrade-site.test.mjs). Skipped when they are not on this computer.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nodeEnv } from "../scripts/node-env.mjs";
import { openBackup } from "../src/core/xbk.js";
import { loadSnapshot } from "../src/core/model.js";
import { readPrograms } from "../src/tools/program-tester/programs.js";
import { draw } from "../src/tools/program-tester/drawing.js";
import { explain } from "../src/tools/program-tester/explain.js";
import { NEXT_CYCLE, TIMED } from "../src/tools/program-tester/memory.js";
import { createSimulator, upstream } from "../src/tools/program-tester/simulator.js";

const CONFIG = ".local-test/upgrade-sites.json";
const sites = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
const env = await nodeEnv();

for (const [site, files] of Object.entries(sites))
  for (const side of ["old", "new"])
    test(`${site} (${side}): every program loads; calculated outputs equal the saved ones`, async (t) => {
      const snap = await loadSnapshot(await openBackup(readFileSync(resolve(".local-test", files[side])), files[side], env));
      const programs = readPrograms(snap);
      assert.ok(programs.length, "the backup holds programs");
      const total = { programs: programs.length, scripts: 0, equal: 0, notZero: 0, notSaved: 0, refused: {} };
      const wrong = [];
      const hints = [];
      for (const p of programs) {
        assert.equal(p.problem, "", p.path);
        if (p.kind === "Script") {
          total.scripts++;
          if (p.isFunction) continue;
          // A backup holds no values of a script's own, only those of the points it is bound to, saved
          // at other moments (an input point often holds a default 0). So script outputs are counted,
          // not asserted: settled values (runs from the saved state and from zero, one cycle apart,
          // agree) that equal or differ from the point. Script logic is proven against the S2FB
          // converter's diagrams instead (context/tools/program-tester.md, "How sure").
          const run = (fresh, seconds) => {
            const s = createSimulator(p, { fresh });
            s.run(seconds);
            return s;
          };
          const [sim, later, fromZero] = [run(false, 120), run(false, 121), run(true, 120)];
          const near = (a, b) => Math.abs(a - b) <= Math.max(1e-3, Math.abs(b) * 1e-4);
          for (const o of p.outputs) {
            const [r, r2, r0] = [sim, later, fromZero].map((s) => s.read(o.name));
            if (r.reason) total.refused[r.reason] = (total.refused[r.reason] || 0) + 1;
            // Goto / TS timing is not proven per cycle, but a value settled under constant inputs does not depend on it.
            else if (o.saved === null || o.forced !== null) total.notSaved++;
            else if (r2.reason || r0.reason || !near(r.value, r2.value) || !near(r.value, r0.value))
              total.scriptHistory = (total.scriptHistory || 0) + 1;
            else if (near(r.value, o.saved)) total.scriptEqual = (total.scriptEqual || 0) + 1;
            else total.scriptDifferent = (total.scriptDifferent || 0) + 1;
          }
          continue;
        }
        // Independent count: lines that start a block, and the ends of the wires.
        const content = snap.content.get(snap.objects.get(p.path).id);
        const text = new TextDecoder("latin1").decode(content.files.AutFile).split("[Const]")[0];
        assert.equal(p.diagram.size, text.split("\n").filter((l) => /^#\d+\s/.test(l) && !/= COMENT /.test(l)).length, p.path);
        assert.equal(
          [...p.diagram.values()].reduce((n, b) => n + b.inputs.length, 0),
          text
            .split("\n")
            .filter((l) => l.startsWith(">"))
            .join("")
            .split("}")
            .filter((part) => /\d$/.test(part)).length,
          p.path,
        );

        const { svg } = draw(p);
        assert.equal(svg.split('data-block="').length - 1, p.diagram.size, p.path);
        assert.ok(!/NaN|undefined/.test(svg), p.path);

        const sim = createSimulator(p);
        const longest = Math.max(
          0,
          ...[...p.diagram.values()].filter((b) => b.type === "DELAY").flatMap((b) => b.param.split(",").map(Number)),
        );
        sim.run(2 * longest + 10);
        for (const b of p.diagram.values()) {
          const e = explain(p, sim, b.id);
          assert.ok(e.text, `${p.path}: ${b.type} has no explanation`);
          if (e.hint) hints.push(`${p.path}: ${e.text}`);
        }
        for (const o of p.outputs) {
          const r = sim.read(o.name);
          // A backup does not hold the state of these blocks: the saved value says nothing.
          const block = [...p.diagram.values()].find((b) => b.name === o.name && ["BO", "RO"].includes(b.type));
          const hasState = [...upstream(p.diagram, block)].some((b) => b.type !== "DELAY" && (b.type in NEXT_CYCLE || b.type in TIMED));
          if (r.value !== undefined && hasState) total.notSaved++;
          else if (r.reason) total.refused[r.reason.replace(/"[^"]*"/, "…")] = (total.refused[r.reason.replace(/"[^"]*"/, "…")] || 0) + 1;
          else if (o.saved === null || p.from === "points")
            continue; // the outputs are older than the points
          else if (Math.abs(r.value - o.saved) <= Math.max(1e-3, Math.abs(o.saved) * 1e-4)) {
            total.equal++;
            if (o.saved) total.notZero++;
          } else wrong.push(`${p.name} ${o.name}: calculated ${r.value}, saved ${o.saved}, forced ${o.forced}`);
        }
      }
      t.diagnostic(JSON.stringify(total));
      for (const h of hints) t.diagnostic(`hint ${h}`);
      assert.deepEqual(wrong, []);
    });
