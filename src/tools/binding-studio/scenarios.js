// Application binding workflows beyond Modbus (unit 07), as data. Each scenario says which
// destination endpoints a rule covers, which objects may feed them, and what name to match.
// The generic planner (planner.js) applies the same safety rules to all of them.
//
// Adding a workflow: add an entry here, a label in labels.js, and a test.

import { isUnder, samePath } from "./domain.js";
import { stripAffix } from "./matching.js";

const WRAPPERS = new Set(["modbus.point.ModbusRegisterGroup", "modbus.point.BitmaskOutputRegister"]);
const PROGRAM_BASES = new Set(["menta.Program", "menta.Module", "script.Program"]);
export const ALARM_SUFFIXES = Object.freeze([
  "_HiHiAlm",
  "_LoLoAlm",
  "_HiAlm",
  "_LoAlm",
  "_Alarm",
  "_Alm",
  "_Flt",
  " Sensor Fault",
  "_SnsrFlt",
]);
// Trend logs are often named after their point with a suffix (unit 13): "EF-01-Sts_TL" logs "EF-01_Sts".
export const TREND_SUFFIXES = Object.freeze(["_TL", "-TL", " TL", "_Trend", "-Trend", "_TLog", "_Log"]);

/**
 * What the existing alarms read (unit 13): alarm type -> point type -> property, only where every
 * existing binding of that pair reads the same property. Learned once per project.
 */
const ALARM_EVIDENCE = new WeakMap();
function alarmEvidence(project) {
  if (ALARM_EVIDENCE.has(project)) return ALARM_EVIDENCE.get(project);
  const seen = new Map(); // alarm type -> point type -> Set of properties
  for (const b of project.bindings) {
    if (b.destination.property !== "MonitoredVariable" || !b.source.property) continue;
    const alarm = project.object(b.destination.path)?.type;
    const point = project.object(b.source.path)?.type;
    if (!alarm || !point) continue;
    if (!seen.has(alarm)) seen.set(alarm, new Map());
    const byPoint = seen.get(alarm);
    if (!byPoint.has(point)) byPoint.set(point, new Set());
    byPoint.get(point).add(b.source.property);
  }
  const out = new Map();
  for (const [alarm, byPoint] of seen) {
    const agreed = new Map([...byPoint].filter(([, props]) => props.size === 1).map(([point, props]) => [point, [...props][0]]));
    if (agreed.size) out.set(alarm, agreed);
  }
  ALARM_EVIDENCE.set(project, out);
  return out;
}

/** A point whose Value other objects read. */
export function isValuePoint(type) {
  if (type.startsWith("server.point.") || type.startsWith("io.point.")) return true;
  if (type.startsWith("modbus.point.")) return !WRAPPERS.has(type);
  return /^bacnet\.(.*\.)?point\./.test(type);
}

/** analog | binary | multistate, from the type name. */
export function signalKind(type) {
  if (/(\.BV$|Binary|Digital|Supervised|\.digital\.)/.test(type)) return "binary";
  if (/(\.MV$|MultiState|multistate)/.test(type)) return "multistate";
  return "analog";
}

// An internal variable may also mirror an IO output's commanded value (unit 13); the cycle check keeps it safe.
const isIoPoint = (t) => t.startsWith("io.point.");
const isIoOutput = (t) => t.startsWith("io.point.") && t.includes("Output");
const isVariable = (t) => /^server\.point\.(AV|BV|MV)$/.test(t);
const isAlarm = (t) => t.startsWith("alarm.") && t !== "alarm.categories.Category";
const OUTPUT_TABS = new Set(["Outputs", "OutVarTab"]); // Function Block / Script program outputs
const ALARM_INPUT = /(alm|alarm|flt|fault)$/i; // a program input named like an alarm reads the alarm's state
const dataKind = (dataType) => (dataType === "system.pt.Boolean" ? "binary" : /Double|Float|Integer|Long/.test(dataType) ? "analog" : null);
/** Can a program variable of this data type exchange values with this point (or program variable)? */
function fitsData(dataType, other) {
  const mine = dataKind(dataType);
  const theirs = other.dataType !== undefined ? dataKind(other.dataType) : signalKind(other.type);
  if (!mine || !theirs) return true;
  return (mine === "binary") === (theirs === "binary");
}
const last = (path) => path[path.length - 1];
/** Folder names between the rule's container and the object: the "equipment" words of a name. */
const contextOf = (path, container) => path.slice(container.length, -1);
const under = (project, container, test) =>
  [...project.objects.values()].filter((o) => isUnder(o.path, container) && o.path.length > container.length && test(o));
const atOrUnder = (project, container, test) => [...project.objects.values()].filter((o) => isUnder(o.path, container) && test(o));
const isProgram = (project, o) => PROGRAM_BASES.has(project.types.get(o.type)?.base);

/** Internal variables under the rule's destination, as destinations. accepts(variable, source). */
const variables = (accepts) => (project, scope) =>
  under(project, scope.destination, (o) => isVariable(o.type)).map((o) => ({
    endpoint: { path: o.path, property: "Value" },
    label: last(o.path),
    key: stripAffix(last(o.path), scope.dest_prefix, scope.dest_suffix),
    context: contextOf(o.path, scope.destination),
    accepts: (s) => !samePath(s.path, o.path) && accepts(o, s),
  }));
const sameSignal = (o, s) => signalKind(s.type) === signalKind(o.type);

/** Slots a graphic or program can be bound on: graphic PropertyReferences and program inputs. */
const bindableSlots = (project, o) =>
  (project.types.get(o.type)?.slots || []).filter(
    (s) => s.kind === "PropertyReference" || (s.kind === "Variable" && s.variableReference === "Application"),
  );
const elementOf = (key) => (key.includes(".") ? key.slice(0, key.lastIndexOf(".")) : null);
const stripSuffix = (suffixes) => (name) => {
  for (const s of suffixes) if (name.length > s.length && name.endsWith(s)) return name.slice(0, -s.length);
  return name;
};
const stripAlarmSuffix = stripSuffix(ALARM_SUFFIXES);
const stripTrendSuffix = stripSuffix(TREND_SUFFIXES);
/** Objects a graphic link (ObjectReference "X.Link") can open: graphics, trend logs, schedules. */
export const isLinkTarget = (project, o) =>
  project.types.get(o.type)?.base === "tgml.TGML" || o.type.startsWith("trend.") || o.type.startsWith("schedule.");

/** Does this alarm watch its source's Reliability? Rule setting, else EnumerationAlarm "*_Flt" or "… Sensor Fault". */
function reliability(alarm, scope) {
  if (scope.source_property && scope.source_property !== "auto") return scope.source_property === "Reliability";
  const name = last(alarm.path);
  return (alarm.type === "alarm.EnumerationAlarm" && name.endsWith("_Flt")) || /( sensor fault|_snsrflt)$/i.test(name);
}

/** Graphic slot -> what it wants: "X.Value" -> point X; "X.Display[.n].AlarmState[n]" -> alarm of X. */
export function parseGraphicSlot(slot) {
  const alarm = /^(.*?)(?:\.Display(?:\.\d+)?)?\.AlarmState\d*$/.exec(slot);
  if (alarm && alarm[1]) return { key: alarm[1], alarm: true, property: "AlarmState" };
  // "X.OutOfService" / "X.Reliability": the IO point X's Reliability (unit 13).
  const health = /^(.*)\.(OutOfService|Reliability)$/.exec(slot);
  if (health && health[1]) return { key: health[1], alarm: false, property: "Reliability", reliability: true };
  if (slot.endsWith(".Value")) return { key: slot.slice(0, -6), alarm: false, property: "Value" };
  return { key: slot, alarm: false, property: "Value" };
}

/**
 * Each scenario:
 *   destinations(project, scope) -> [{ endpoint, label, key, context, accepts(sourceObj) }]
 *     label: the name an explicit map refers to; key: the name to match (affix rule applied)
 *   sources(project, scope, dest) -> candidate objects
 *   candidateName(obj, scope, dest) -> name compared with the key
 *   sourceProperty(obj, dest, scope) -> property the reference reads
 */
export const GENERIC = Object.freeze({
  io_to_iv: {
    destinations: variables(sameSignal),
    // Analog outputs only: a variable reads back a speed/valve output (evidence); a binary output is a
    // command its variable writes, never a source for it.
    sources: (project, scope) =>
      under(project, scope.source, (o) => isIoPoint(o.type) && !(o.type.includes("Output") && signalKind(o.type) === "binary")),
    candidateName: (obj, scope) => stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix),
    sourceProperty: () => "Value",
  },
  iv_to_io_output: {
    destinations: (project, scope) =>
      under(project, scope.destination, (o) => isIoOutput(o.type)).map((o) => ({
        endpoint: { path: o.path, property: "Value" },
        label: last(o.path),
        key: stripAffix(last(o.path), scope.dest_prefix, scope.dest_suffix),
        context: contextOf(o.path, scope.destination),
        accepts: (s) => signalKind(s.type) === signalKind(o.type),
      })),
    sources: (project, scope) => under(project, scope.source, (o) => isVariable(o.type)),
    candidateName: (obj, scope) => stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix),
    sourceProperty: () => "Value",
  },
  point_to_alarm: {
    destinations: (project, scope) =>
      under(project, scope.destination, (o) => o.type.startsWith("alarm.") && o.type !== "alarm.categories.Category").map((o) => ({
        endpoint: { path: o.path, property: "MonitoredVariable" },
        label: last(o.path),
        key:
          scope.dest_prefix || scope.dest_suffix
            ? stripAffix(last(o.path), scope.dest_prefix, scope.dest_suffix)
            : stripAlarmSuffix(last(o.path)),
        context: contextOf(o.path, scope.destination),
        alarmType: o.type,
        learned: alarmEvidence(project).get(o.type),
        // An enumeration alarm watches an enumeration (Reliability, VALIDATION…): without a bound
        // example and outside the fault-alarm rule, what it reads is not known.
        propertyUnknown: (s) =>
          o.type === "alarm.EnumerationAlarm" && !alarmEvidence(project).get(o.type)?.get(s.type) && !reliability(o, scope),
        // Fault alarms read Reliability, which only IO points report.
        accepts: (s) => (reliability(o, scope) ? s.type.startsWith("io.point.") : true),
      })),
    sources: (project, scope) => under(project, scope.source, (o) => isValuePoint(o.type)),
    candidateName: (obj, scope) => stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix),
    // The property your existing alarms of this type read on this kind of point, when they all agree
    // (unit 13: comm-loss alarms read a variable's VALIDATION); else fault alarms (EnumerationAlarm
    // "_Flt") watch the IO point's Reliability, and the rest the Value.
    sourceProperty: (obj, dest, scope) =>
      dest.learned?.get(obj.type) || (reliability({ type: dest.alarmType, path: dest.endpoint.path }, scope) ? "Reliability" : "Value"),
  },
  point_to_trend: {
    destinations: (project, scope) =>
      // Every trend log that logs a point: interval and change-of-value logs (trend.TLog…), not extended
      // logs (trend.ETLog), which log another log.
      under(project, scope.destination, (o) => /^trend\.TLog/.test(o.type)).map((o) => ({
        endpoint: { path: o.path, property: "LogPoint" },
        label: last(o.path),
        key:
          scope.dest_prefix || scope.dest_suffix
            ? stripAffix(last(o.path), scope.dest_prefix, scope.dest_suffix)
            : stripTrendSuffix(last(o.path)),
        context: contextOf(o.path, scope.destination),
        accepts: () => true,
      })),
    sources: (project, scope) => under(project, scope.source, (o) => isValuePoint(o.type)),
    candidateName: (obj, scope) => stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix),
    sourceProperty: () => "Value",
  },
  point_to_program: {
    destinations: (project, scope) =>
      under(project, scope.destination, (o) => PROGRAM_BASES.has(project.types.get(o.type)?.base)).flatMap((o) =>
        project.types
          .get(o.type)
          .slots.filter((s) => s.kind === "Variable" && s.variableReference === "Application")
          .map((slot) => ({
            endpoint: { path: o.path, property: slot.name },
            label: slot.name,
            key: stripAffix(slot.name, scope.dest_prefix, scope.dest_suffix),
            context: [...contextOf(o.path, scope.destination), last(o.path)],
            // An input named like an alarm ("TT_01_HiAlm") reads that alarm's state; others read points.
            accepts: (s) => (isAlarm(s.type) ? ALARM_INPUT.test(slot.name) : fitsData(slot.dataType, s)),
          })),
      ),
    sources: (project, scope) => under(project, scope.source, (o) => isValuePoint(o.type) || isAlarm(o.type)),
    candidateName: (obj, scope) => stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix),
    sourceProperty: (obj) => (isAlarm(obj.type) ? "BasicEvaluationState" : "Value"),
  },
  point_to_graphic: {
    destinations: (project, scope) =>
      under(project, scope.destination, (o) => project.types.get(o.type)?.base === "tgml.TGML").flatMap((o) =>
        project.types
          .get(o.type)
          .slots.filter((s) => s.kind === "PropertyReference")
          .map((slot) => {
            const want = parseGraphicSlot(slot.name);
            return {
              endpoint: { path: o.path, property: slot.name },
              label: slot.name,
              key: stripAffix(want.key, scope.dest_prefix, scope.dest_suffix),
              context: [...contextOf(o.path, scope.destination), last(o.path)],
              wantsAlarm: want.alarm,
              property: want.property,
              accepts: (s) =>
                want.alarm
                  ? s.type.startsWith("alarm.") && s.type !== "alarm.categories.Category"
                  : want.reliability
                    ? s.type.startsWith("io.point.")
                    : isValuePoint(s.type),
            };
          }),
      ),
    sources: (project, scope) =>
      under(project, scope.source, (o) => isValuePoint(o.type) || (o.type.startsWith("alarm.") && o.type !== "alarm.categories.Category")),
    candidateName: (obj, scope, dest) => {
      const name = stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix);
      return name && dest?.wantsAlarm ? stripAlarmSuffix(name) : name;
    },
    sourceProperty: (obj, dest) => dest.property,
  },
  // Internal variables are the hub: besides IO and Modbus they are fed by program outputs and by
  // any other point (BACnet, another variable).
  program_output_to_iv: {
    destinations: variables((o, s) => fitsData(s.dataType, o)),
    // Candidates are (program, output) pairs: the reference reads Property = the output name.
    sources: (project, scope) =>
      under(project, scope.source, (o) => isProgram(project, o)).flatMap((p) =>
        project.types
          .get(p.type)
          .slots.filter((s) => s.kind === "Variable" && OUTPUT_TABS.has(s.tab))
          .map((s) => ({ path: p.path, type: p.type, property: s.name, dataType: s.dataType })),
      ),
    candidateName: (item, scope) => stripAffix(item.property, scope.source_prefix, scope.source_suffix),
    sourceProperty: (item) => item.property,
  },
  point_to_iv: {
    destinations: variables(sameSignal),
    sources: (project, scope) => under(project, scope.source, (o) => isValuePoint(o.type)),
    candidateName: (obj, scope) => stripAffix(last(obj.path), scope.source_prefix, scope.source_suffix),
    sourceProperty: () => "Value",
  },
  // Copy: each unbound slot of the new graphic/program takes the binding of the reference
  // object's slot with the same (or a similar) name. Source = reference object(s), destination = new object(s).
  copy_bindings: {
    destinations: (project, scope) =>
      atOrUnder(project, scope.destination, (o) => bindableSlots(project, o).length > 0).flatMap((o) =>
        bindableSlots(project, o).map((slot) => {
          const want = parseGraphicSlot(slot.name);
          const alarmSlot = slot.kind === "PropertyReference" && want.alarm;
          return {
            endpoint: { path: o.path, property: slot.name },
            label: slot.name,
            key: slot.kind === "PropertyReference" ? want.key : slot.name,
            context: [],
            accepts: (s) => isAlarm(s.type) === alarmSlot && (slot.kind !== "Variable" || fitsData(slot.dataType, s)),
          };
        }),
      ),
    sources: (project, scope) => {
      const items = project.bindings
        .filter((b) => isUnder(b.destination.path, scope.source) && b.source?.property)
        .map((b) => {
          const o = project.object(b.source.path);
          const name = parseGraphicSlot(b.destination.property).key;
          return o && { path: o.path, type: o.type, property: b.source.property, slot: b.destination.property, name };
        })
        .filter(Boolean);
      // "Start Stop.SysCmd" also answers to "Start Stop" when no other slot of that kind uses that element.
      const aliases = items.flatMap((i) => {
        const element = elementOf(i.name)?.toLowerCase();
        if (!element) return [];
        const sameKind = items.filter((x) => isAlarm(x.type) === isAlarm(i.type)).map((x) => x.name.toLowerCase());
        const uses = sameKind.filter((k) => k === element || elementOf(k) === element).length;
        return uses === 1 ? [{ ...i, name: elementOf(i.name), alias: true }] : [];
      });
      return [...items, ...aliases];
    },
    candidateName: (item) => item.name,
    sourceProperty: (item) => item.property,
    // An element match is weaker evidence: only with similar matching, shown as "Same element: review".
    adjust: (ranked, scope) =>
      ranked
        .filter((r) => !r.obj.alias || scope.matching === "similar")
        .map((r) => (r.obj.alias ? { ...r, method: "element", score: 0.8 } : r))
        .sort((a, b) => Boolean(a.obj.alias) - Boolean(b.obj.alias)),
  },
});
