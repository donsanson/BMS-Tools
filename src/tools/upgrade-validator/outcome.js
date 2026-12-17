// The result in plain words: is everything still there after the upgrade, how
// much is there to check, and what was not compared. Screen, report and command
// line all show this, so they always say the same.

import { sevRank } from "../../core/util.js";
import { STATUS, isAccount, isUserOrGroup } from "./checklist.js";

const KINDS = [
  ["IO modules", ["IO Modules"]],
  ["IO points", ["IO Points"]],
  ["Variables", ["Values"]],
  ["Alarms", ["Alarms"]],
  ["Trend logs", ["Trend Logs"]],
  ["Trend charts", ["Trend Charts"]],
  ["Programs", ["Script Programs", "Function Block Programs"]],
  ["Graphics", ["Graphics"]],
  ["Schedules", ["Schedules"]],
  ["BACnet objects", ["BACnet"]],
  ["Modbus objects", ["Modbus"]],
  ["LonWorks objects", ["LonWorks"]],
  ["Folders", ["Folders"]],
  ["Other objects", ["Other"]],
];

const counted = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

function availability(result) {
  const line = (label, rows) => {
    const missing = rows.filter((r) => r.status === "Missing in new").length;
    const added = rows.filter((r) => r.status.startsWith("Only in new")).length;
    return { label, before: rows.length - added, after: rows.length - missing, missing, added };
  };
  return [
    ...KINDS.map(([label, categories]) =>
      line(
        label,
        result.objects.filter((r) => categories.includes(r.category) && (r.path || r.newPath) !== "/IO Bus"),
      ),
    ),
    line(
      "Bindings",
      result.bindings.filter((b) => b.category !== "System"),
    ),
    line("Users and groups", result.objects.filter(isUserOrGroup)),
    // A new version adds permissions of its own: worth a line only when one is lost.
    ...[
      line(
        "Permissions and user settings",
        result.objects.filter((r) => isAccount(r) && !isUserOrGroup(r)),
      ),
    ].filter((a) => a.missing),
  ].filter((a) => a.before || a.after);
}

function notCompared({ includeServer, includeVariables, includeSystem }) {
  return [
    !includeServer && "Server settings: network, time zone and path in the Enterprise Server",
    !includeVariables && "Stored values: setpoints and values of variables and programs",
    !includeSystem && "System folder: user accounts, groups and system objects",
  ].filter(Boolean);
}

/** Findings per severity: those of the site, and those of the platform's own System folder (expected between versions). */
function findings(result) {
  const none = () => ({ Critical: 0, High: 0, Medium: 0, Low: 0, Info: 0, OK: 0 });
  const out = { site: none(), system: none() };
  for (const tab of ["objects", "properties", "bindings", "programs", "references"])
    for (const r of result[tab]) out[r.category === "System" ? "system" : "site"][r.severity]++;
  return out;
}

/** @returns {{verdict: "PASS"|"REVIEW"|"FAIL", title: string, text: string, toCheck: number, availability: object[], notCompared: string[], findings: object}} */
export function buildOutcome(result, differentServers) {
  const toCheck = [...result.checklist.items, ...result.checklist.additional].filter((i) => i.status === STATUS.NOK).length;
  const critical = (rows) => rows.filter((r) => sevRank(r.severity) === 0);
  const objects = critical(result.objects).length;
  const bindings = critical(result.bindings).length;
  // Counted as an object already when the object itself is gone.
  const programs = critical(result.programs).filter((p) => p.status !== "Missing in new").length;
  const lost = [
    objects && counted(objects, "object"),
    programs && counted(programs, "program"),
    bindings && counted(bindings, "binding"),
  ].filter(Boolean);

  const base = { toCheck, availability: availability(result), notCompared: notCompared(result.options), findings: findings(result) };
  if (result.sevCounts.Critical)
    return {
      ...base,
      verdict: "FAIL",
      title: "ITEMS MISSING",
      text: `${lost.join(" and ") || "Something"} from before the upgrade ${objects + programs + bindings === 1 ? "is" : "are"} not in the backup taken after it.`,
    };
  if (toCheck)
    return {
      ...base,
      verdict: "REVIEW",
      title: `ALL AVAILABLE, ${toCheck} ITEM${toCheck === 1 ? "" : "S"} TO CHECK`,
      text: "Nothing was lost in the upgrade. Some settings, values or bindings need an engineer's check before sign-off.",
    };
  if (differentServers)
    return {
      ...base,
      verdict: "REVIEW",
      title: "ALL AVAILABLE, CHECK THE BACKUPS",
      text: "Nothing was lost, but the two backups seem to come from different servers.",
    };
  return {
    ...base,
    verdict: "PASS",
    title: "ALL AVAILABLE, NO OPEN ITEMS",
    text: "Everything from before the upgrade was found after it, with the same settings. The functional test on site is still needed.",
  };
}
