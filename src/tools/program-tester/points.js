// The blocks through which a Function Block program meets the world outside it.

/** A value from outside: bound to a point, or given by the system. */
export const INPUTS = new Set(["BI", "RI", "II", "PI", "RST", "ERROR", "TSCHI"]);
export const OUTPUTS = new Set(["BO", "RO", "IO", "PO"]);
export const SETTINGS = new Set(["PVB", "PVR", "PVI"]);
/** Given by the system, often without a name; 0 in the simulation of the editor until a person sets something else. */
export const SYSTEM = new Set(["RST", "ERROR", "TSCHI"]);
/** Inputs that hold a whole number of 16 bits; the controller cuts what is larger. */
export const WHOLE_INPUTS = new Set(["II", "PI", "ERROR", "TSCHI"]);
/** Blocks whose value is On or Off. */
export const ON_OFF_POINTS = new Set(["BI", "BO", "PVB", "RST"]);
export const isSource = (b) => INPUTS.has(b.type) || SETTINGS.has(b.type);
/** @returns {"inputs" | "outputs" | "settings" | undefined} */
export const roleOf = ({ type }) =>
  INPUTS.has(type) ? "inputs" : OUTPUTS.has(type) ? "outputs" : SETTINGS.has(type) ? "settings" : undefined;
