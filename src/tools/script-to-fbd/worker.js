// Converts in the background, so the page stays usable. In: {files, pida}. Out: {progress: {done, total, name}},
// then {rows} or {error}.
import { convertAll } from "./results.js";

self.onmessage = async ({ data }) => {
  try {
    const rows = await convertAll(data.files, {
      pida: data.pida,
      onProgress: (done, total, name) => self.postMessage({ progress: { done, total, name } }),
    });
    self.postMessage({ rows });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
