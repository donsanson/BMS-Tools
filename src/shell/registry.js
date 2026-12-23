// The list of tools in the suite. To add a tool:
//   1. create src/tools/<id>/index.js exporting `mount(container, shell)`
//   2. add an entry below
// The shell builds the navigation, the tool directory and the routes from this list.

export const TOOLS = [
  {
    id: "upgrade-validator",
    name: "Upgrade Validator",
    summary: "Compare the server backups taken before and after an SBO → EBO upgrade and sign off the database validation check list.",
    icon: "compare",
    load: () => import("../tools/upgrade-validator/index.js"),
  },
  {
    id: "binding-studio",
    name: "Binding Studio",
    summary:
      "Bind Modbus and IO points, internal variables, alarms, trend logs, programs and graphics from EBO XML exports in one reviewed step, and validate every binding in the project.",
    icon: "link",
    load: () => import("../tools/binding-studio/index.js"),
  },
  {
    id: "program-tester",
    name: "Program Tester",
    summary:
      "Test the Function Block and Script programs of a server backup at your desk: force inputs, let time pass, watch the outputs and follow the logic. No server or controller needed.",
    icon: "flow",
    load: () => import("../tools/program-tester/index.js"),
  },
  {
    id: "script-to-fbd",
    name: "Script to Function Block",
    summary:
      "Convert Script programs into Function Block programs: a diagram ready to load in EBO, a report of what to bind, and a check that the diagram does what the script does. Also makes a program from a drawing written as a list, and takes the diagrams out of exports and backups, unchanged.",
    icon: "blocks",
    load: () => import("../tools/script-to-fbd/index.js"),
  },
];

/**
 * Tools to show for a page address: `?tools=<id>[,<id>]` limits the suite (used by the desktop app).
 * Unknown ids are ignored; without a known id every tool is shown.
 */
export function visibleTools(search) {
  const ids = (new URLSearchParams(search).get("tools") || "").split(",");
  const named = TOOLS.filter((t) => ids.includes(t.id));
  return named.length ? named : TOOLS;
}
