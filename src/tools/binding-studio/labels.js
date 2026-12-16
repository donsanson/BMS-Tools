// Words and tones shown on the Binding Studio screen (from the 4.0 UI labels).

export const SCENARIO_LABELS = {
  tcp_to_iv: {
    label: "Modbus read → internal variables",
    help: "Modbus TCP/RTU device points into AV/BV",
    source: "Modbus device",
    destination: "Internal variable folder",
  },
  device_status_to_iv: {
    label: "Device status → internal variable",
    help: "Device communication Status into a BV",
    source: "Modbus device",
    destination: "Internal variable folder",
  },
  iv_to_local: {
    label: "Internal variables → Modbus local",
    help: "Publish AV/BV to a local (slave) device",
    source: "Internal variable folder",
    destination: "Modbus local folder",
  },
  iv_to_output: {
    label: "Internal variable → Modbus command",
    help: "BV writes a Modbus BinaryOutput, AV writes an AnalogOutput (explicit only)",
    source: "Internal variable folder",
    destination: "Modbus device",
  },
};

Object.assign(SCENARIO_LABELS, {
  io_to_iv: {
    label: "IO point → internal variable",
    help: "IO input points into the internal variables that mirror them",
    source: "IO bus / module folder",
    destination: "Internal variable folder",
  },
  iv_to_io_output: {
    label: "Internal variable → IO output",
    help: "AV/BV values write the IO output points",
    source: "Internal variable folder",
    destination: "IO bus / module folder",
  },
  point_to_alarm: {
    label: "Point → alarm",
    help: "Each alarm's monitored variable, by alarm name without its _Alm/_Flt suffix",
    source: "Folder with the points (e.g. Application)",
    destination: "Alarms folder",
  },
  point_to_trend: {
    label: "Point → trend log",
    help: "Each trend log's logged point, by trend log name",
    source: "Folder with the points (e.g. Application)",
    destination: "Trend Log folder",
  },
  point_to_program: {
    label: "Point → program input",
    help: "Function Block / Script program inputs, by input name (inputs named like an alarm read the alarm state)",
    source: "Folder with the points (e.g. Application)",
    destination: "Programs folder",
  },
  point_to_graphic: {
    label: "Point → graphic",
    help: "Graphic bindings (X.Value, X.Display.AlarmState), by name",
    source: "Folder with the points (e.g. Application)",
    destination: "Graphics folder",
  },
  program_output_to_iv: {
    label: "Program output → internal variable",
    help: "Function Block / Script program outputs write the internal variables with the same name",
    source: "Folder with the programs",
    destination: "Internal variable folder",
  },
  point_to_iv: {
    label: "Any point → internal variable",
    help: "BACnet, IO or other variables feed the internal variables with the same name",
    source: "Folder with the points",
    destination: "Internal variable folder",
  },
  copy_bindings: {
    label: "Copy bindings from a reference",
    help: "A new graphic or program takes the bindings of the old one, slot by slot (names may differ slightly)",
    source: "Reference (bound) graphic or program",
    destination: "New graphic or program",
  },
  graphic_links: {
    label: "Graphic links → graphics",
    help: "Link slots (… X.Link) open the graphic, trend log or schedule named X",
    source: "Folder with the linked graphics (e.g. Application)",
    destination: "Folder with the graphics that have links",
  },
  program_task: {
    label: "Task → programs",
    help: "Every Function Block / Script program in the folder runs on the chosen task",
    source: "Task (e.g. /Server/System/Tasks/Task 1)",
    destination: "Folder with the programs",
  },
  from_reference: {
    label: "Bind like a reference system",
    help: "A folder of this system takes every binding of the same folder in a bound similar system (unit names swapped when they differ)",
    source: "Folder in the reference system",
    destination: "Same folder in this system",
  },
  replicate_equipment: {
    label: "Replicate a unit's bindings",
    help: "Another unit (FCU, fan, zone) takes every binding of the template unit with its equipment tag swapped: A-01 → A-02",
    source: "Template unit folder (fully bound)",
    destination: "Other unit folder",
  },
});

Object.freeze(SCENARIO_LABELS);

/** Workflows grouped the way an engineer thinks: internal variables are the hub. */
export const WORKFLOW_SECTIONS = Object.freeze([
  { label: "Into internal variables", scenarios: ["tcp_to_iv", "device_status_to_iv", "io_to_iv", "program_output_to_iv", "point_to_iv"] },
  { label: "Out to field devices", scenarios: ["iv_to_local", "iv_to_output", "iv_to_io_output"] },
  {
    label: "Used by the application",
    scenarios: ["point_to_alarm", "point_to_trend", "point_to_program", "point_to_graphic", "graphic_links", "program_task"],
  },
  { label: "Copy", scenarios: ["from_reference", "copy_bindings", "replicate_equipment"] },
]);

export const MATCH_LABELS = Object.freeze({
  exact: "Exact",
  normalized: "Normalized",
  numbers: "Leading zeros ignored",
  element: "Same element: review",
  context: "Without equipment words",
  segment: "Last part of name",
  similar: "Similar: review",
  replicate: "Replicated",
  reference: "Like the reference",
  explicit: "Your choice",
});

export const STATUS_LABELS = Object.freeze({
  proposed: { label: "Proposed", tone: "info" },
  already_bound: { label: "Already bound", tone: "ok" },
  occupied: { label: "Occupied, preserved", tone: "neutral" },
  ambiguous: { label: "Ambiguous", tone: "warn" },
  unmatched: { label: "Unmatched", tone: "warn" },
  upstream_not_established: { label: "Upstream missing", tone: "error" },
  cycle: { label: "Feedback cycle", tone: "error" },
  unsupported_role: { label: "Unsupported role", tone: "error" },
  export_needed: { label: "Export needed", tone: "neutral" },
  other_unit: { label: "Another unit's object", tone: "warn" },
});

export const SEVERITY_LABELS = Object.freeze({
  blocker: { label: "Blocker", tone: "error" },
  error: { label: "Error", tone: "error" },
  warning: { label: "Warning", tone: "warn" },
  info: { label: "Info", tone: "info" },
});

export const CATEGORY_LABELS = Object.freeze({
  graph: "Reference graph",
  exports: "Exports",
  references: "References",
  modbus: "Modbus bindings",
  modbus_config: "Modbus configuration",
  internal: "Internal variables",
  graphics: "Graphics",
  programs: "Programs",
  alarms: "Alarms",
  trends: "Trend logs",
  modbus_read: "Modbus reads",
  modbus_write: "Modbus writes",
  equipment: "Equipment units",
  other: "Other",
});

/** Last `keep` tokens of a path with a leading ellipsis. */
export const shortPath = (path, keep = 3) => (path.length > keep ? "…/" + path.slice(-keep).join("/") : "/" + path.join("/"));
