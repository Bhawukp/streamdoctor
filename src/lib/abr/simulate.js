// Seeded PRNG so every run (and every shared report) gives identical numbers.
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

/** Each profile yields a throughput trace: [{ until: seconds, kbps }]. */
export const NETWORK_PROFILES = [
  {
    id: "fiber",
    name: "Home fibre / good Wi-Fi",
    description: "~25 Mbps, low latency",
    latencyMs: 20,
    trace: (rand) => steady(rand, 25000, 0.15),
  },
  {
    id: "4g",
    name: "4G",
    description: "6–12 Mbps with normal variation",
    latencyMs: 60,
    trace: (rand) => steady(rand, 9000, 0.35),
  },
  {
    id: "4g-congested",
    name: "Congested 4G",
    description: "Evening peak: 1.5–4 Mbps",
    latencyMs: 120,
    trace: (rand) => steady(rand, 2600, 0.45),
  },
  {
    id: "3g",
    name: "3G",
    description: "~1 Mbps, high latency",
    latencyMs: 300,
    trace: (rand) => steady(rand, 1000, 0.3),
  },
  {
    id: "flaky-wifi",
    name: "Flaky Wi-Fi",
    description: "Fast, but drops to ~300 kbps for a few seconds every ~20 s",
    latencyMs: 40,
    trace: (rand) => {
      const out = [];
      let t = 0;
      while (t < 3600) {
        const good = 15 + rand() * 10;
        out.push({ until: (t += good), kbps: 8000 + rand() * 4000 });
        out.push({ until: (t += 3 + rand() * 4), kbps: 200 + rand() * 200 });
      }
      return out;
    },
  },
  {
    id: "train",
    name: "Commuter train",
    description: "Tunnels: 10-second outages between 2–5 Mbps stretches",
    latencyMs: 150,
    trace: (rand) => {
      const out = [];
      let t = 0;
      while (t < 3600) {
        out.push({ until: (t += 30 + rand() * 30), kbps: 2000 + rand() * 3000 });
        out.push({ until: (t += 8 + rand() * 6), kbps: 30 });
      }
      return out;
    },
  },
];

function steady(rand, meanKbps, jitter) {
  const out = [];
  let t = 0;
  while (t < 3600) {
    const factor = 1 + (rand() * 2 - 1) * jitter;
    out.push({ until: (t += 2), kbps: Math.max(50, meanKbps * factor) });
  }
  return out;
}

/** Seconds needed to download `bits` starting at time `start` over a piecewise-constant trace. */
export function downloadTime(trace, start, bits, latencySec) {
  let t = start + latencySec;
  let remaining = bits;
  let idx = trace.findIndex((p) => p.until > t);
  while (remaining > 0) {
    const pastEnd = idx === -1 || idx >= trace.length;
    const seg = pastEnd ? trace[trace.length - 1] : trace[idx];
    const bps = seg.kbps * 1000;
    const windowEnd = pastEnd ? Infinity : seg.until;
    const capacity = (windowEnd - t) * bps;
    if (capacity >= remaining) {
      t += remaining / bps;
      remaining = 0;
    } else {
      remaining -= capacity;
      t = windowEnd;
      idx++;
    }
  }
  return t - start;
}

/**
 * Simulates segment-by-segment playback with a throughput-based ABR (dual EWMA, as in
 * Shaka/hls.js) plus a buffer safety rule. No media is downloaded.
 */
export function simulatePlayback({
  bitrates,
  segmentDuration,
  contentDuration = 180,
  profile,
  seed = 42,
  startupBufferSec,
  maxBufferSec = 30,
  safetyFactor = 0.85,
}) {
  if (!bitrates?.length) throw new Error("No renditions to simulate");
  if (!(segmentDuration > 0)) throw new Error("Unknown segment duration");
  const ladder = [...bitrates].sort((a, b) => a - b);
  const rand = mulberry32(seed);
  const trace = profile.trace(rand);
  const latency = (profile.latencyMs ?? 50) / 1000;
  const startupTarget = startupBufferSec ?? Math.min(segmentDuration, 4);
  const segments = Math.max(1, Math.ceil(contentDuration / segmentDuration));

  const fast = { estimate: 0, weight: 0, alpha: Math.exp(Math.log(0.5) / 2) };
  const slow = { estimate: 0, weight: 0, alpha: Math.exp(Math.log(0.5) / 5) };
  const sample = (ewma, dur, bps) => {
    const a = ewma.alpha ** dur;
    ewma.estimate = bps * (1 - a) + a * ewma.estimate;
    ewma.weight += dur;
  };
  const value = (ewma) => ewma.estimate / (1 - ewma.alpha ** ewma.weight);
  const estimateBps = () => (fast.weight > 0 ? Math.min(value(fast), value(slow)) : 1_000_000);

  let wall = 0;
  let buffer = 0;
  let playing = false;
  let startupTime = null;
  let rebufferCount = 0;
  let rebufferTime = 0;
  let switches = 0;
  let prevIndex = -1;
  let bitrateSeconds = 0;
  const timeline = [];
  const chosen = [];

  for (let i = 0; i < segments; i++) {
    if (playing && buffer > maxBufferSec) {
      const wait = buffer - maxBufferSec;
      wall += wait;
      buffer -= wait;
    }

    const budget = estimateBps() * safetyFactor;
    let index = 0;
    for (let k = 0; k < ladder.length; k++) if (ladder[k] <= budget) index = k;
    // Buffer rule: when the buffer is nearly empty, never pick more than the lowest rung above it.
    if (playing && buffer < segmentDuration * 1.5 && index > 0 && prevIndex >= 0) index = Math.min(index, prevIndex);
    if (prevIndex >= 0 && index !== prevIndex) switches++;
    prevIndex = index;

    const bits = ladder[index] * segmentDuration;
    const dl = downloadTime(trace, wall, bits, latency);
    sample(fast, dl, bits / dl);
    sample(slow, dl, bits / dl);

    let stalled = false;
    if (playing) {
      if (dl > buffer) {
        rebufferCount++;
        rebufferTime += dl - buffer;
        buffer = 0;
        stalled = true;
      } else {
        buffer -= dl;
      }
    }
    wall += dl;
    buffer += segmentDuration;
    bitrateSeconds += ladder[index] * segmentDuration;
    chosen.push(ladder[index]);

    if (!playing && buffer >= startupTarget) {
      playing = true;
      startupTime = wall;
    }
    timeline.push({ t: Number(wall.toFixed(2)), buffer: Number(buffer.toFixed(2)), bitrate: ladder[index], throughput: Math.round(bits / dl), ...(stalled ? { stalled } : {}) });
  }
  if (!playing) startupTime = wall;

  const watched = segments * segmentDuration;
  return {
    profileId: profile.id,
    startupTime,
    rebufferCount,
    rebufferTime,
    rebufferRatio: rebufferTime / (watched + rebufferTime),
    averageBitrate: bitrateSeconds / watched,
    switches,
    timeShareTop: chosen.filter((b) => b === ladder[ladder.length - 1]).length / chosen.length,
    lowestUsed: Math.min(...chosen),
    timeline,
    verdict: verdictFor({ startupTime, rebufferCount, rebufferTime, watched }),
  };
}

function verdictFor({ startupTime, rebufferCount, rebufferTime, watched }) {
  if (rebufferTime / watched > 0.05 || rebufferCount >= 4) return "poor";
  if (rebufferCount > 0 || startupTime > 5) return "fair";
  return "good";
}

export function simulateAllProfiles(input) {
  return NETWORK_PROFILES.map((profile) => ({ profile: { id: profile.id, name: profile.name, description: profile.description }, ...simulatePlayback({ ...input, profile }) }));
}
