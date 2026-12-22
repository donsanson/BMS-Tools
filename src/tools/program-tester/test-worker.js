// Runs Test all in the background (unit 20), so the page stays usable while a long
// program is tested. Messages in: {programs, before, sheet} to start, {stop: true} to
// stop after the program being tested. Out: {progress}, then {result} or {error}.
import { testBackup } from "./test-all.js";

let stopping = false;
self.onmessage = async ({ data }) => {
  if (data.stop) {
    stopping = true;
    return;
  }
  try {
    const result = await testBackup(data.programs, {
      before: data.before,
      sheet: data.sheet,
      shouldStop: () => stopping,
      onProgress: (progress) => self.postMessage({ progress }),
    });
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
