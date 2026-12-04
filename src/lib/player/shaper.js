import { NETWORK_PROFILES } from "../abr/simulate.js";

// Seeded like the simulator so the lab replays the same traces the simulator used.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A network shaper for the player lab. `capAt(seconds)` returns the throughput cap in kbps at a point
 * in the session (null = unthrottled). Profiles reuse the simulator's traces; "custom" is a constant cap.
 */
export function createShaper({ profileId = "off", customKbps = 2000, latencyMs, seed = 42 } = {}) {
  if (profileId === "off") return { id: "off", capAt: () => null, latencyMs: 0 };
  if (profileId === "custom") return { id: "custom", capAt: () => customKbps, latencyMs: latencyMs ?? 60 };
  const profile = NETWORK_PROFILES.find((p) => p.id === profileId);
  if (!profile) throw new Error(`Unknown network profile "${profileId}"`);
  const trace = profile.trace(mulberry32(seed));
  const period = trace[trace.length - 1].until;
  return {
    id: profile.id,
    latencyMs: latencyMs ?? profile.latencyMs,
    capAt(seconds) {
      const t = seconds % period;
      return (trace.find((p) => p.until > t) ?? trace[trace.length - 1]).kbps;
    },
  };
}

/**
 * Extra delay (ms) to add to a response so that `bytes` effectively arrived at `capKbps`,
 * given it really took `actualMs`, plus the profile's round-trip latency.
 */
export function throttleDelayMs({ bytes, actualMs, capKbps, latencyMs = 0 }) {
  if (!capKbps) return 0;
  const targetMs = (bytes * 8) / capKbps;
  return Math.max(0, targetMs - actualMs) + latencyMs;
}
