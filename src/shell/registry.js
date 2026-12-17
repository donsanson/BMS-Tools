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
