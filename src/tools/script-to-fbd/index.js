// Script to Function Block: tool entry point used by the shell (see src/shell/registry.js).
import { createView } from "./view.js";

/**
 * @param {HTMLElement} container  the shell's main area
 * @returns {() => void} unmount
 */
export async function mount(container) {
  const view = createView(container);
  return () => view.destroy();
}
