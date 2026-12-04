import { simulateAllProfiles } from "./simulate.js";

self.onmessage = (event) => {
  try {
    self.postMessage({ ok: true, results: simulateAllProfiles(event.data) });
  } catch (err) {
    self.postMessage({ ok: false, error: err.message });
  }
};
