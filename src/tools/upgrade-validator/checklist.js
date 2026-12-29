// The "Database Validation Check List" used to sign off an upgrade, evaluated
// automatically from the comparison result.
//
// Each item is data: { no, group, text, evaluate(ctx) }. To add or change a
// criterion, edit CHECKLIST below; the UI and the Excel report pick it up.
// An item returns in `rows` the comparison rows it reports as open; item A6
// shows every open row that no item has reported. `action` tells the engineer
// what to do when the item is open.

import { sevRank } from "../../core/util.js";

export const STATUS = Object.freeze({ OK: "OK", NOK: "NOK", NA: "N/A", SITE: "Site test", OFF: "Not checked" });

/** Anything stored for the logins of the server (`/System/Domains/...`): users, groups, their permissions and settings. */
export const isAccount = (r) => /^\/System\/Domains\//.test(r.path || r.newPath) && /^account\./.test(r.oldType || r.newType);
/** A login itself: a user or a group. */
export const isUserOrGroup = (r) => isAccount(r) && /Account$/.test(r.oldType || r.newType);

const isIssue = (sev, floor = "Medium") => sevRank(sev) <= sevRank(floor);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const leaf = (p) =>
  String(p || "")
    .split("/")
    .filter(Boolean)
    .pop() || p;
const SERVER_MEMBER = /^\/[^/]+\/Servers\/[^/]+$/;

function context(result) {
  const app = (r) => r.category !== "System";
  const objects = result.objects.filter(app);
  const props = result.properties.filter(app);
  const bindings = result.bindings.filter(app);
  const byCat = (rows, ...cats) => rows.filter((r) => cats.includes(r.category));
  const objCounts = (...cats) => {
    const rows = byCat(objects, ...cats);
    return {
      before: rows.filter((r) => r.status !== "Only in new").length,
      after: rows.filter((r) => r.status !== "Missing in new").length,
      missing: rows.filter((r) => r.status === "Missing in new"),
      added: rows.filter((r) => r.status === "Only in new"),
      changed: rows.filter((r) => ["Type changed", "Moved", "Description changed"].includes(r.status) && isIssue(r.severity)),
      rows,
    };
  };
  // Configuration settings: not live values, not variables, not forcing.
  const settings = (...cats) => byCat(props, ...cats).filter((p) => !p.live && p.cls !== "Variable" && !p.property.endsWith("[Forced]"));
  const settingIssues = (...cats) => settings(...cats).filter((p) => isIssue(p.severity));
  const forced = (...cats) => byCat(props, ...cats).filter((p) => p.property.endsWith("[Forced]") && !/not forced|n\/a/.test(p.newValue));
  const server = (name) => result.properties.find((p) => p.category === "Server" && p.property === name);
  const fullPath = server("FullPath");
  const leftEnterprise = !!fullPath && SERVER_MEMBER.test(fullPath.oldValue) && !SERVER_MEMBER.test(fullPath.newValue);
  const modbusPaths = new Set(byCat(objects, "Modbus").map((r) => r.newPath || r.path));
  return {
    result,
    objects,
    props,
    bindings,
    byCat,
    objCounts,
    settings,
    settingIssues,
    forced,
    server,
    fullPath,
    leftEnterprise,
    modbusPaths,
  };
}

// Why an item is not checked because of an option (also in the Summary, see outcome.js).
const VALUES_OFF = 'Not compared: "Compare stored values" was off.';
const SYSTEM_OFF = 'Not compared: "Include the System folder" was off.';

// An object switched off or overridden after the upgrade (compare.js, SWITCHES).
const switched = (ctx, ...cats) => ctx.byCat(ctx.props, ...cats).filter((p) => /^(Switched off|Overridden) in new$/.test(p.status));
const switchedText = (rows, what) => (rows.length ? ` OPEN: ${what} after the upgrade: ${rows.map((p) => leaf(p.path)).join(", ")}.` : "");

const shortType = (t) => t.split(".").pop();
const BINDING_PROBLEMS = ["Missing in new", "Source changed", "Disabled in new"];
const bindingProblems = (rows) => rows.filter((b) => BINDING_PROBLEMS.includes(b.status));
/** The first names; the evidence holds all of them. */
const someNames = (paths, max = 6) => {
  const names = [...new Set(paths.map(leaf))];
  return names.slice(0, max).join(", ") + (names.length > max ? "…" : "");
};
const pointNames = (rows) => someNames(rows.map((b) => b.subject));
const ioBinding = (b) => b.subject.startsWith("/IO Bus") || /(^|\n)\/IO Bus\//.test(b.oldSource);
// Never cut here: the report refers to the evidence for all of them (the screen shows the first ones).
const describe = (rows, fmt) => rows.map(fmt);
const programLine = (p) => `${p.path}: ${p.status}${p.details ? ` (${p.details.split("\n")[0]})` : ""}`;
const propLine = (p) => `${p.path} · ${p.label || p.property}: ${p.oldValue} → ${p.newValue}`;
const bindLine = (b) => `${b.subject} · ${b.property}: ${b.oldSource || "(none)"} → ${b.newSource || "(none)"} [${b.status}]`;

function modbusItem(ctx, filterProps, what) {
  const c = ctx.objCounts("Modbus");
  const typeChanged = c.changed.filter((r) => r.status === "Type changed");
  if (!c.before && !c.after)
    return {
      status: STATUS.NA,
      remark: "No Modbus interface or Modbus devices on this server, before or after the upgrade.",
      evidence: [],
    };
  const rows = ctx.byCat(ctx.props, "Modbus").filter(filterProps);
  const bad = rows.filter((p) => isIssue(p.severity));
  // A device of another type (serial → TCP): open in each item that reads a setting it did not have before.
  const fresh = rows.filter((p) => p.status === "Only in new" && typeChanged.some((r) => r.newPath === p.path));
  const devices = typeChanged.filter((r) => fresh.some((p) => p.path === r.newPath));
  const address = (r) =>
    fresh.filter((p) => p.path === r.newPath && /^(IPAddress|IPPort)$/.test(p.property)).map((p) => `${p.property} ${p.newValue}`);
  if (!rows.length && !c.missing.length)
    return { status: STATUS.NA, remark: `${what}: nothing set in either backup (type defaults).`, evidence: [] };
  const status = bad.length || c.missing.length || devices.length ? STATUS.NOK : STATUS.OK;
  return {
    status,
    remark:
      `${what}: ${plural(rows.length, "setting")} compared, ${bad.length} different` +
      (c.missing.length ? `; ${plural(c.missing.length, "Modbus object")} missing.` : ".") +
      (devices.length
        ? ` OPEN: device type changed: ${devices.map((r) => `${leaf(r.newPath)} (${[`${shortType(r.oldType)} → ${shortType(r.newType)}`, ...address(r)].join(", ")})`).join(", ")}; check its new settings.`
        : ""),
    evidence: [
      ...describe(c.missing, (r) => `Missing: ${r.path}`),
      ...describe(devices, (r) => `${r.newPath}: ${r.oldType} → ${r.newType}`),
      ...describe(bad, propLine),
      ...describe(devices.length ? fresh : [], propLine),
    ],
    rows: [...c.missing, ...devices, ...bad],
    filter: { tab: "properties", category: "Modbus" },
  };
}

export const CHECKLIST = [
  {
    no: 1,
    group: "AS-P",
    text: "Make sure that AS-P configurations and basic settings are same",
    action: "Set the listed server settings on the new controller, then compare again.",
    evaluate(ctx) {
      const { old, new: after, options } = ctx.result;
      const typeRow = ctx.result.objects.find((r) => r.path === "/");
      const hw =
        typeRow && typeRow.oldType !== typeRow.newType
          ? ` Hardware ${typeRow.oldType.replace("server.", "")} → ${typeRow.newType.replace("server.", "")}.`
          : "";
      const version = `Version ${old.revision} → ${after.revision}.${hw}`;
      if (!options.includeServer)
        return {
          status: STATUS.OFF,
          remark: `Not compared: "Compare server settings" was off (network, time zone, Enterprise Server path). ${version}`,
          evidence: [],
        };
      const time = ctx.result.properties.filter((p) => p.path.startsWith("/System/Time Settings") && p.property !== "SynchSource");
      const timeBad = time.filter((p) => p.status !== "Match");
      const net = ["DefaultGW", "SubnetMask", "IPAddress", "IPDNSAddress", "DNSServer", "DomainName"]
        .map((k) => ctx.server(k))
        .filter(Boolean);
      const netLost = net.filter((p) => p.oldValue && !/^(\(n\/a\)|<empty>|<null>|)$/.test(p.oldValue) && p.status !== "Match");
      const open = [];
      if (ctx.leftEnterprise)
        open.push(
          `server is now standalone ${ctx.fullPath.newValue} (was ${ctx.fullPath.oldValue}): re-attach it to the Enterprise Server`,
        );
      if (netLost.length)
        open.push(
          `${netLost.map((p) => `${p.label || p.property} ${p.oldValue}`).join(", ")} not in the new database: confirm on the controller`,
        );
      if (timeBad.length) open.push(`time settings differ (${timeBad.map((p) => p.property).join(", ")})`);
      return {
        status: open.length ? STATUS.NOK : STATUS.OK,
        remark:
          `${version} Time zone / NTP ${timeBad.length ? "differ" : time.length ? "identical" : "not found in the backups"}.` +
          (open.length ? ` OPEN: ${open.join("; ")}.` : ""),
        evidence: [
          ...time.map((p) => `${leaf(p.path)} · ${p.property}: ${p.oldValue} → ${p.newValue}`),
          ...net.map((p) => `Server · ${p.label || p.property}: ${p.oldValue} → ${p.newValue}`),
          ...(ctx.fullPath ? [`Server path: ${ctx.fullPath.oldValue} → ${ctx.fullPath.newValue}`] : []),
        ],
        rows: [...netLost, ...timeBad],
        filter: { tab: "properties", category: "Server" },
      };
    },
  },
  {
    no: 2,
    group: "AS-P",
    text: "Folder structure should be same as per the previous backup",
    action: "Find out why the folder is gone; restore it or confirm the new structure.",
    evaluate(ctx) {
      const c = ctx.objCounts("Folders");
      return {
        status: c.missing.length ? STATUS.NOK : STATUS.OK,
        remark:
          `${c.before} → ${c.after} folders; ${c.missing.length} missing` +
          (c.added.length ? `, ${c.added.length} added after the upgrade.` : "."),
        evidence: [...describe(c.missing, (r) => `Missing: ${r.path}`), ...describe(c.added, (r) => `Added: ${r.newPath}`)],
        rows: c.missing,
        filter: { tab: "objects", category: "Folders" },
      };
    },
  },
  {
    no: 3,
    group: "IO Bus",
    text: "Modules model names are same",
    action: "Compare the module list with the panel and correct the model.",
    evaluate(ctx) {
      const mods = ctx.objCounts("IO Modules").rows.filter((r) => (r.path || r.newPath) !== "/IO Bus");
      const bad = mods.filter((r) => r.status !== "Match" && r.status !== "Description changed");
      const models = new Map();
      for (const r of mods) {
        const m = r.newTypeDisplay || r.oldTypeDisplay || r.newType;
        models.set(m, (models.get(m) || 0) + 1);
      }
      return {
        status: bad.length ? STATUS.NOK : mods.length ? STATUS.OK : STATUS.NA,
        remark: mods.length
          ? `${plural(mods.length, "IO module")}: ${[...models].map(([m, n]) => (n > 1 ? `${m} ×${n}` : m)).join(", ")}.` +
            (bad.length ? ` ${bad.length} changed or missing.` : " Same models before and after.")
          : "No IO modules on this server.",
        evidence: mods.map(
          (r) =>
            `${leaf(r.path || r.newPath)}: ${r.oldTypeDisplay || r.oldType || "(none)"} → ${r.newTypeDisplay || r.newType || "(none)"} [${r.status}]`,
        ),
        rows: bad,
        filter: { tab: "objects", category: "IO Modules" },
      };
    },
  },
  {
    no: 4,
    group: "IO Bus",
    text: "All IO module slot assignment",
    action: "Compare the slot numbers with the panel and correct them.",
    evaluate(ctx) {
      const slots = ctx.byCat(ctx.props, "IO Modules").filter((p) => /^(ModuleID|Slot|SlotNumber|Address)$/i.test(p.property));
      const bad = slots.filter((p) => p.status !== "Match");
      return {
        status: bad.length ? STATUS.NOK : slots.length ? STATUS.OK : STATUS.NA,
        remark: slots.length
          ? `${plural(slots.length, "module slot")} compared, ${bad.length} different: ${slots.map((p) => `${leaf(p.path)}=${p.newValue}`).join(", ")}.`
          : "No IO module slot assignments on this server.",
        evidence: slots.map((p) => `${leaf(p.path)} · ${p.property}: ${p.oldValue} → ${p.newValue}`),
        rows: bad,
        filter: { tab: "properties", category: "IO Modules", query: "ModuleID" },
      };
    },
  },
  {
    no: 5,
    group: "IO Bus",
    text: "Cross check all points configuration with previous backup.",
    action: "Compare each listed IO point with the IO list; correct it, or release the force or override.",
    evaluate(ctx) {
      const c = ctx.objCounts("IO Points");
      const s = ctx.settings("IO Points"),
        bad = ctx.settingIssues("IO Points"),
        f = ctx.forced("IO Points"),
        newForced = f.filter((p) => p.status !== "Match"),
        over = switched(ctx, "IO Points");
      return {
        status:
          bad.length || c.missing.length || c.changed.length || newForced.length || over.length
            ? STATUS.NOK
            : c.before
              ? STATUS.OK
              : STATUS.NA,
        remark:
          `${c.before} → ${c.after} IO points, ${c.missing.length} missing. Channel, ranges, units, description: ${plural(s.length, "setting")} compared, ${bad.length} different.` +
          (f.length
            ? ` Forced: ${f.map((p) => `${leaf(p.path)}=${p.newValue}${p.status === "Match" ? " (also before)" : " (NEW)"}`).join(", ")}.`
            : "") +
          switchedText(over, "overridden"),
        evidence: [
          ...describe(c.missing, (r) => `Missing: ${r.path}`),
          ...describe(bad, propLine),
          ...f.map(propLine),
          ...describe(over, propLine),
        ],
        rows: [...c.missing, ...c.changed, ...bad, ...newForced, ...over],
        filter: { tab: "io" },
      };
    },
  },
  {
    no: 6,
    group: "IO Bus",
    text: "All bindings IO Bus",
    action: "Restore each listed IO binding, or confirm the new source.",
    evaluate(ctx) {
      const io = ctx.bindings.filter(ioBinding);
      const before = io.filter((b) => b.oldSource),
        bad = bindingProblems(io);
      return {
        status: bad.length ? STATUS.NOK : before.length ? STATUS.OK : STATUS.NA,
        remark: `${before.length - bad.length}/${before.length} IO bus bindings kept; ${bad.length} lost, re-pointed or disabled.`,
        evidence: describe(bad, bindLine),
        rows: bad,
        filter: { tab: "bindings", query: "/IO Bus" },
      };
    },
  },
  {
    no: 7,
    group: "Alarms",
    text: "All alarms count and configurations",
    action: "Restore the missing alarms, correct the listed settings and enable disabled alarms.",
    evaluate(ctx) {
      const c = ctx.objCounts("Alarms");
      const s = ctx.settings("Alarms"),
        off = switched(ctx, "Alarms"),
        bad = ctx.settingIssues("Alarms").filter((p) => !off.includes(p));
      const disabled = ctx.byCat(ctx.props, "Alarms").filter((p) => p.property === "DisabledByConfiguration" && /^True/.test(p.newValue));
      return {
        status: bad.length || off.length || c.missing.length ? STATUS.NOK : c.before ? STATUS.OK : STATUS.NA,
        remark:
          `${c.before} → ${c.after} alarms, ${c.missing.length} missing. Monitored point, limits, delays, messages: ${plural(s.length, "setting")} compared, ${bad.length} different.` +
          (disabled.length
            ? ` ${plural(disabled.length, "alarm")} disabled${disabled.every((p) => p.status === "Match") ? " (same as before)" : ""}.`
            : "") +
          switchedText(off, "disabled"),
        evidence: [...describe(c.missing, (r) => `Missing: ${r.path}`), ...describe(bad, propLine), ...describe(off, propLine)],
        rows: [...c.missing, ...bad, ...off],
        filter: { tab: "properties", category: "Alarms" },
      };
    },
  },
  {
    no: 8,
    group: "Program",
    text: "Ensure all programs and bindings",
    action: "Restore the old code, binding or entered value, or confirm the change; switch the program on again.",
    evaluate(ctx) {
      const progs = ctx.result.programs.filter((p) => p.category === "Function Block Programs" || p.category === "Script Programs");
      const bad = progs.filter((p) => p.status !== "Identical");
      const pb = ctx.byCat(ctx.bindings, "Function Block Programs", "Script Programs");
      const before = pb.filter((b) => b.oldSource),
        badB = bindingProblems(pb),
        off = switched(ctx, "Function Block Programs", "Script Programs"),
        entered = ctx.byCat(ctx.props, "Function Block Programs", "Script Programs").filter((p) => p.entered && isIssue(p.severity));
      const fb = progs.filter((p) => p.category === "Function Block Programs").length;
      return {
        status: bad.length || badB.length || off.length || entered.length ? STATUS.NOK : progs.length ? STATUS.OK : STATUS.NA,
        remark: `${plural(fb, "function block program")} and ${plural(progs.length - fb, "script program")}: ${progs.length - bad.length} identical, ${bad.length} different/missing. ${before.length - badB.length}/${before.length} program bindings kept.${switchedText(off, "switched off")}${
          entered.length
            ? ` OPEN: entered input values different: ${entered
                .slice(0, 6)
                .map((p) => `${leaf(p.path)} ${p.label || p.property} ${p.oldValue} → ${p.newValue}`)
                .join(", ")}${entered.length > 6 ? "…" : ""}.`
            : ""
        }`,
        evidence: [
          ...describe([...bad, ...progs.filter((p) => !bad.includes(p))], programLine),
          ...describe(badB, bindLine),
          ...describe(off, propLine),
          ...describe(entered, propLine),
        ],
        rows: [...bad, ...badB, ...off, ...entered],
        filter: { tab: "programs" },
      };
    },
  },
  {
    no: 9,
    group: "Program",
    text: "Simulate programs and verify the working",
    action: "Test on site: force inputs, check outputs and alarms.",
    evaluate(ctx) {
      const progs = ctx.result.programs.filter((p) => p.category === "Function Block Programs" || p.category === "Script Programs");
      return {
        status: progs.length ? STATUS.SITE : STATUS.NA,
        remark: progs.length
          ? "Cannot be proven from a backup. Program code is compared above; run the functional test on the live controller (force inputs, check outputs and alarms)."
          : "No programs on this server.",
        evidence: [],
      };
    },
  },
  {
    no: 10,
    group: "Internal Variables",
    text: "Ensure variables type and folder structure with respect to the systems",
    action: "Restore the missing variables; correct the type, folder or description.",
    evaluate(ctx) {
      const c = ctx.objCounts("Values");
      const types = new Map();
      for (const r of c.rows)
        if (r.status !== "Missing in new") {
          const t = (r.newType || "").split(".").pop();
          types.set(t, (types.get(t) || 0) + 1);
        }
      const folders = new Set(c.rows.map((r) => (r.newPath || r.path).split("/").slice(0, -1).join("/")));
      return {
        status: c.missing.length || c.changed.length ? STATUS.NOK : c.before ? STATUS.OK : STATUS.NA,
        remark: `${c.before} → ${c.after} variables in ${plural(folders.size, "folder")} (${[...types].map(([t, n]) => `${t} ${n}`).join(", ")}). ${c.missing.length} missing, ${c.changed.length} with a changed type, folder or description.`,
        evidence: [
          ...describe(c.missing, (r) => `Missing: ${r.path}`),
          ...describe(c.changed, (r) => `${r.path}: ${r.status} (${r.notes || `${r.oldType} → ${r.newType}`})`),
        ],
        rows: [...c.missing, ...c.changed],
        filter: { tab: "objects", category: "Values" },
      };
    },
  },
  {
    no: 11,
    group: "Internal Variables",
    text: "All variables are properly binded",
    action: "Restore the listed bindings and release the forced values that are not wanted.",
    evaluate(ctx) {
      const vb = ctx.byCat(ctx.bindings, "Values");
      const before = vb.filter((b) => b.oldSource),
        bad = bindingProblems(vb);
      const unresolved = vb.filter((b) => /unresolved/i.test(b.status) || /does not resolve/i.test(b.notes));
      const f = ctx.forced("Values"),
        newForced = f.filter((p) => p.status !== "Match");
      const points = ctx.result.points.filter((p) => p.category === "Values" && p.status !== "Missing in new");
      const unbound = points.filter((p) => !p.bindingsAfter && !p.readByAfter);
      return {
        status: bad.length || unresolved.length || newForced.length ? STATUS.NOK : before.length ? STATUS.OK : STATUS.NA,
        remark:
          `${before.length - bad.length}/${before.length} variable bindings kept, ${unresolved.length} unresolved.` +
          (newForced.length ? ` OPEN: newly forced ${newForced.map((p) => `${leaf(p.path)}=${p.newValue}`).join(", ")}.` : "") +
          (f.length - newForced.length
            ? ` Forced before and after: ${f
                .filter((p) => p.status === "Match")
                .map((p) => `${leaf(p.path)}=${p.newValue}`)
                .join(", ")}.`
            : "") +
          (unbound.length
            ? ` ${plural(unbound.length, "variable")} with no binding in or out (entered values): ${unbound
                .slice(0, 8)
                .map((p) => p.path.split("/").slice(-2).join("/"))
                .join(", ")}${unbound.length > 8 ? "…" : ""}.`
            : ""),
        evidence: [
          ...describe(bad, bindLine),
          ...describe(unresolved, bindLine),
          ...f.map(propLine),
          ...describe(unbound, (p) => `No binding: ${p.path}`),
        ],
        rows: [...bad, ...unresolved, ...newForced],
        filter: { tab: "points", category: "Values" },
      };
    },
  },
  {
    no: 12,
    group: "Trend Log",
    text: "Trendlog  count and configuration",
    action: "Restore the missing trend logs, correct the listed settings and switch them on.",
    evaluate(ctx) {
      const c = ctx.objCounts("Trend Logs"),
        ch = ctx.objCounts("Trend Charts");
      const s = ctx.settings("Trend Logs", "Trend Charts"),
        off = switched(ctx, "Trend Logs"),
        bad = ctx.settingIssues("Trend Logs", "Trend Charts").filter((p) => !off.includes(p));
      const disabled = ctx.byCat(ctx.props, "Trend Logs").filter((p) => p.property === "Enabled" && /^False/.test(p.newValue));
      return {
        status: bad.length || off.length || c.missing.length || ch.missing.length ? STATUS.NOK : c.before ? STATUS.OK : STATUS.NA,
        remark: `${c.before} → ${c.after} trend logs, ${c.missing.length} missing; ${ch.before} → ${ch.after} trend chart objects. Logged point, interval, size: ${plural(s.length, "setting")} compared, ${bad.length} different. ${disabled.length ? `${disabled.length} disabled.` : "All enabled."}${switchedText(off, "switched off")}`,
        evidence: [
          ...describe([...c.missing, ...ch.missing], (r) => `Missing: ${r.path}`),
          ...describe(bad, propLine),
          ...describe(off, propLine),
        ],
        rows: [...c.missing, ...ch.missing, ...bad, ...off],
        filter: { tab: "properties", category: "Trend Logs" },
      };
    },
  },
  {
    no: 13,
    group: "Modbus Interface",
    text: "Check Modbus Interface configuration",
    action: "Check the listed Modbus settings against the device list.",
    evaluate: (ctx) => modbusItem(ctx, (p) => !p.live, "Modbus interface, devices and points"),
  },
  {
    no: 14,
    group: "Modbus Interface",
    text: "For Modbus TCP device check the ip address and ip port",
    action: "Set the IP address and port from the network list.",
    evaluate: (ctx) => modbusItem(ctx, (p) => /(^|\.)(IP)?Address$|IPAddress|Port/i.test(p.property), "IP address and port"),
  },
  {
    no: 15,
    group: "Modbus Interface",
    text: "Check the points register number, bitmask, gain, eng. Unit",
    action: "Compare the listed registers with the device manual or register list.",
    evaluate: (ctx) =>
      modbusItem(
        ctx,
        (p) => /Register|BitMask|Gain|Offset|Unit|DataType|Scale/i.test(p.property) || p.oldUnit !== p.newUnit,
        "Register number, bitmask, gain and units",
      ),
  },
  {
    no: 16,
    group: "Modbus Interface",
    text: "Device id given to all the modbus devices",
    action: "Set the device ID from the device list.",
    evaluate: (ctx) => modbusItem(ctx, (p) => /Slave|DeviceId|DeviceAddress|UnitId|StationAddress/i.test(p.property), "Device / slave IDs"),
  },
  {
    no: 17,
    group: "Modbus Interface",
    text: "check the bindings with internal variables",
    action: "Restore the listed Modbus bindings, or confirm the new source.",
    evaluate(ctx) {
      if (!ctx.modbusPaths.size) return { status: STATUS.NA, remark: "No Modbus devices on this server.", evidence: [] };
      const touches = (b) =>
        ctx.modbusPaths.has(b.subject) || [...ctx.modbusPaths].some((p) => (b.oldSource + "\n" + b.newSource).includes(p));
      const mb = ctx.bindings.filter(touches),
        bad = bindingProblems(mb);
      return {
        status: bad.length ? STATUS.NOK : STATUS.OK,
        remark: `${mb.filter((b) => b.oldSource).length - bad.length}/${mb.filter((b) => b.oldSource).length} Modbus bindings kept.`,
        evidence: describe(bad, bindLine),
        rows: bad,
        filter: { tab: "bindings", category: "Modbus" },
      };
    },
  },
  {
    no: 18,
    group: "Others",
    text: "Check the binding diagnostics and resolve all",
    action: "Open Bindings Diagnostics in WorkStation and resolve each listed binding.",
    evaluate(ctx) {
      const lost = ctx.bindings.filter((b) => b.status === "Missing in new");
      const moved = ctx.bindings.filter((b) => b.status === "Source changed");
      const disabled = ctx.bindings.filter((b) => /disabled after the upgrade/i.test(b.notes));
      const update = ctx.bindings.filter((b) => /Update settings changed/.test(b.notes));
      const added = ctx.bindings.filter((b) => b.addedToKept);
      const unresolved = ctx.bindings.filter(
        (b) => /unresolved/i.test(b.status) || /does not resolve|unresolved before and after/i.test(b.notes),
      );
      const refs = ctx.result.references.filter(
        (r) => r.category !== "System" && /unresolved/i.test(r.status) && r.status !== "Resolved after upgrade",
      );
      const external = ctx.bindings.filter((b) => /another server/.test(b.notes));
      const servers = new Map();
      for (const b of external)
        for (const m of (b.newSource || b.oldSource).matchAll(/\[([^\]]+)\]/g)) servers.set(m[1], (servers.get(m[1]) || 0) + 1);
      // Broken before the upgrade too, or by it: the engineer has to know which.
      const known = unresolved.filter((b) => /unresolved before and after/i.test(b.notes));
      const broken = unresolved.filter((b) => !known.includes(b));
      const externalOpen = ctx.leftEnterprise && external.length;
      const parts = [`${lost.length} bindings lost in the upgrade.`];
      if (moved.length) parts.push(`${plural(moved.length, "binding")} re-pointed to another source (${pointNames(moved)}).`);
      if (disabled.length) parts.push(`${plural(disabled.length, "binding")} disabled after the upgrade (${pointNames(disabled)}).`);
      if (update.length) parts.push(`${plural(update.length, "binding")} with other update settings (${pointNames(update)}).`);
      if (added.length)
        parts.push(
          `${plural(added.length, "binding")} added to ${added.length === 1 ? "an object that was" : "objects that were"} there before the upgrade (${pointNames(added)}).`,
        );
      for (const [rows, when] of [
        [broken, "new after the upgrade"],
        [known, "already so before the upgrade"],
      ])
        if (rows.length)
          parts.push(
            `${plural(rows.length, "binding")} ${rows.length === 1 ? "points to an object that does" : "point to objects that do"} not exist, ${when} (${pointNames(rows)}).`,
          );
      // A missing folder is listed with everything below it: name only the objects at the end.
      const ends = refs.filter((r) => !refs.some((x) => x.path.startsWith(`${r.path}/`)));
      if (ends.length)
        parts.push(
          `${plural(ends.length, "reference")} to objects that do not exist, ${ends.filter((r) => r.used).length} used by a binding (${someNames(ends.map((r) => r.path))}).`,
        );
      if (external.length)
        parts.push(
          `${plural(external.length, "binding")} read from other servers (${[...servers].map(([s, n]) => `${s} ${n}`).join(", ")})${externalOpen ? ": they resolve only after re-attaching to the Enterprise Server" : external.every((b) => b.oldSource === b.newSource) ? ", unchanged; check them when the server is connected" : ""}.`,
        );
      return {
        status:
          lost.length ||
          moved.length ||
          disabled.length ||
          update.length ||
          added.length ||
          unresolved.length ||
          refs.length ||
          externalOpen
            ? STATUS.NOK
            : STATUS.OK,
        remark:
          parts.join(" ") + (unresolved.length || ends.length || externalOpen ? " Re-check Bindings Diagnostics on the live server." : ""),
        evidence: [
          ...describe(lost, bindLine),
          ...describe(moved, bindLine),
          ...describe(disabled, bindLine),
          ...describe(update, (b) => `${b.subject} · ${b.property}: ${b.notes}`),
          ...describe(added, bindLine),
          ...describe(unresolved, bindLine),
          ...describe(ends, (r) => `Unresolved reference: ${r.path} [${r.status}] ${r.notes}`),
          ...describe(external, bindLine),
        ],
        rows: [...lost, ...moved, ...disabled, ...update, ...added, ...unresolved, ...refs],
        filter: { tab: "bindings", query: "" },
      };
    },
  },
];

/** Checks the template doesn't list but an upgrade sign-off needs. */
export const ADDITIONAL = [
  {
    no: "A1",
    group: "Additional",
    text: "Graphics present and unchanged",
    action: "Open each listed graphic and compare it with the old one.",
    evaluate(ctx) {
      const g = ctx.result.programs.filter((p) => p.category === "Graphics" && p.status !== "Only in new");
      const bad = g.filter((p) => p.status !== "Identical");
      return {
        status: bad.length ? STATUS.NOK : g.length ? STATUS.OK : STATUS.NA,
        remark: `${g.length - bad.length}/${g.length} graphics identical.`,
        evidence: bad.map((p) => `${p.path}: ${p.status}`),
        rows: bad,
        filter: { tab: "programs", category: "Graphics" },
      };
    },
  },
  {
    no: "A2",
    group: "Additional",
    text: "BACnet interface and devices",
    action: "Check the listed BACnet objects, settings and values.",
    evaluate(ctx) {
      const c = ctx.objCounts("BACnet");
      if (!c.before && !c.after) return { status: STATUS.NA, remark: "No BACnet interface objects on this server.", evidence: [] };
      const s = ctx.settings("BACnet"),
        values = ctx.byCat(ctx.props, "BACnet").filter((p) => p.cls === "Variable" && isIssue(p.severity)),
        bad = ctx.settingIssues("BACnet").filter((p) => p.oldSource !== "default");
      return {
        status: bad.length || values.length || c.missing.length ? STATUS.NOK : STATUS.OK,
        remark:
          `${c.before} → ${c.after} BACnet objects, ${c.missing.length} missing; ${plural(s.length, "setting")} compared, ${bad.length} configured settings different (properties new in this version are not counted).` +
          (values.length ? ` ${plural(values.length, "stored value")} different.` : ""),
        evidence: [...describe(c.missing, (r) => `Missing: ${r.path}`), ...describe(bad, propLine), ...describe(values, propLine)],
        rows: [...c.missing, ...bad, ...values],
        filter: { tab: "properties", category: "BACnet" },
      };
    },
  },
  {
    no: "A3",
    group: "Additional",
    text: "Entered setpoints (values not written by a binding)",
    action: "Confirm each new setpoint with the operator, or enter the old value.",
    evaluate(ctx) {
      if (!ctx.result.options.includeVariables) return { status: STATUS.OFF, remark: VALUES_OFF, evidence: [] };
      const sp = ctx
        .byCat(ctx.props, "Values")
        .filter((p) => p.property === "Value" && !p.bound && p.oldSource !== "default" && !/^(<null>|<empty>)$/.test(p.oldValue));
      const bad = sp.filter((p) => p.status !== "Match");
      return {
        status: bad.length ? STATUS.NOK : sp.length ? STATUS.OK : STATUS.NA,
        remark:
          `${sp.length - bad.length}/${sp.length} entered values identical.` +
          (bad.length
            ? ` OPEN: ${bad
                .slice(0, 8)
                .map((p) => `${leaf(p.path)} ${p.oldValue} → ${p.newValue}`)
                .join(", ")}${bad.length > 8 ? "…" : ""}.`
            : ""),
        evidence: describe(bad, propLine),
        rows: bad,
        filter: { tab: "points", category: "Values" },
      };
    },
  },
  {
    no: "A4",
    group: "Additional",
    text: "Engineering added after the upgrade",
    action: "Confirm that each added object is intended.",
    evaluate(ctx) {
      const added = ctx.objects.filter((r) => r.status === "Only in new" && r.category !== "Folders" && !/Folder$/.test(r.newType));
      return {
        status: added.length ? STATUS.NOK : STATUS.OK,
        remark: added.length
          ? `${plural(added.length, "object")} exist only in the new database: review that they are intended.`
          : "Nothing was added after the upgrade.",
        evidence: describe(added, (r) => `${r.category}: ${r.newPath}`),
        filter: { tab: "objects" },
      };
    },
  },
  {
    no: "A5",
    group: "Additional",
    text: "User accounts and groups are still there, with the same access rights",
    action: "Create the missing users, groups or permissions again; correct or confirm each changed access right.",
    evaluate(ctx) {
      if (!ctx.result.options.includeSystem) return { status: STATUS.OFF, remark: SYSTEM_OFF, evidence: [] };
      const rows = ctx.result.objects.filter(isAccount);
      const missing = rows.filter((r) => r.status === "Missing in new");
      const before = rows.filter((r) => r.status !== "Only in new" && isUserOrGroup(r)).length;
      const lost = missing.filter(isUserOrGroup).length;
      const details = missing.length - lost;
      const accounts = new Set(rows.map((r) => r.newPath));
      // Only what decides who may do what: the upgrade itself changes other settings of the built-in groups.
      const rights = ctx.result.properties.filter(
        (p) =>
          accounts.has(p.path) &&
          /^(GroupMembership|PermissionFlags|Permission|Command)$/.test(p.property) &&
          sevRank(p.severity) <= sevRank("Low"),
      );
      return {
        status: missing.length || rights.length ? STATUS.NOK : before ? STATUS.OK : STATUS.NA,
        remark:
          (before
            ? `${plural(before, "user or group", "users and groups")} before the upgrade, ${lost} missing.`
            : "No users or groups in the backup.") +
          (details ? ` ${plural(details, "permission or user setting", "permissions or user settings")} missing.` : "") +
          (rights.length ? ` OPEN: ${plural(rights.length, "access right")} different (${someNames(rights.map((p) => p.path))}).` : ""),
        evidence: [...describe(missing, (r) => `Missing: ${r.path}`), ...describe(rights, propLine)],
        rows: [...missing, ...rights],
        filter: { tab: "objects", category: "System" },
      };
    },
  },
  {
    // Last on purpose: it reports what no item above has reported.
    no: "A6",
    group: "Additional",
    text: "Other differences (not covered by an item above)",
    action: "Check each listed difference; correct or confirm it.",
    evaluate(ctx) {
      // The System folder is left out, except what makes the verdict FAIL.
      const where = (r) => r.newPath || r.path || r.subject;
      const isDescription = (r) => r.status === "Description changed" || r.property === "Description";
      const described = new Set([...ctx.reported].filter(isDescription).map(where));
      // A description has a row on two tabs: the object row is enough, and none when an item reported either.
      const repeated = (r) => r.property === "Description" || (isDescription(r) && described.has(where(r)));
      const serious = (r) => r.severity === "Critical" || (r.category !== "System" && isIssue(r.severity) && !repeated(r));
      // A missing program or graphic has a row on two tabs; one of them is enough.
      const missingReported = new Set([...ctx.reported].filter((r) => r.status === "Missing in new" && !r.property).map(where));
      const open = (r) =>
        serious(r) && !ctx.reported.has(r) && !(r.status === "Missing in new" && !r.property && missingReported.has(where(r)));
      const tabs = [
        ["objects", "Objects"],
        ["properties", "Properties"],
        ["bindings", "Bindings"],
        ["programs", "Programs & graphics"],
        ["references", "Unresolved references"],
      ]
        .map(([key, label]) => ({ key, label, rows: ctx.result[key].filter(open) }))
        .filter((t) => t.rows.length);
      const line = (r) => (r.subject ? bindLine(r) : r.property ? `${propLine(r)} [${r.status}]` : `${where(r)} [${r.status}]`);
      return {
        status: tabs.length ? STATUS.NOK : STATUS.OK,
        remark: tabs.length
          ? `Review: ${tabs.map((t) => `${t.label} ${t.rows.length} (${someNames(t.rows.map(where))})`).join("; ")}.`
          : "Every open finding is covered by an item above.",
        evidence: tabs.flatMap((t) => describe(t.rows, (r) => `${t.label}: ${line(r)}`)),
        filter: tabs.length ? { tab: tabs[0].key } : null,
      };
    },
  },
];

/**
 * @returns {{server: string, items: Array, summary: Record<string, number>}}
 */
export function buildChecklist(result) {
  const ctx = { ...context(result), reported: new Set() };
  const run = (def) => {
    try {
      const { rows = [], ...item } = def.evaluate(ctx);
      if (item.status === STATUS.NOK)
        for (const r of rows) {
          ctx.reported.add(r);
          r.items = [...(r.items || []), def.no];
        }
      return { no: def.no, group: def.group, text: def.text, action: def.action, filter: null, evidence: [], ...item };
    } catch (e) {
      return {
        no: def.no,
        group: def.group,
        text: def.text,
        status: STATUS.NOK,
        remark: `Check could not be evaluated: ${e.message}`,
        action: "Report this message to the maintainer of the tool; check this item by hand.",
        evidence: [],
        filter: null,
      };
    }
  };
  const items = CHECKLIST.map(run);
  const additional = ADDITIONAL.map(run);
  const summary = { OK: 0, NOK: 0, "N/A": 0, "Site test": 0, "Not checked": 0 };
  for (const i of [...items, ...additional]) summary[i.status]++;
  return { server: result.new.serverName || result.old.serverName || "", items, additional, summary };
}
