/** Sorted video ladder with bits-per-pixel and step ratios between adjacent renditions. */
export function analyzeLadder(model) {
  // HLS lists the same video playlist once per audio group (e.g. AAC, AC-3, E-AC-3); count it once.
  const unique = new Map();
  for (const v of model.variants.filter((x) => x.bandwidth > 0)) {
    const key = v.uri ?? v.id;
    const prev = unique.get(key);
    if (!prev || v.bandwidth < prev.bandwidth) unique.set(key, v);
  }
  const rungs = [...unique.values()]
    .filter((v) => v.height || v.codecInfo?.video?.length || model.format === "dash" || !v.codecs)
    .map((v) => {
      const bitrate = v.averageBandwidth ?? v.bandwidth;
      const pixels = v.width && v.height ? v.width * v.height : undefined;
      const fps = v.frameRate || 30;
      return {
        id: v.id,
        bandwidth: v.bandwidth,
        averageBandwidth: v.averageBandwidth,
        bitrate,
        width: v.width,
        height: v.height,
        frameRate: v.frameRate,
        codec: v.codecInfo?.video?.[0]?.family ?? (v.codecs ? "unknown" : undefined),
        codecs: v.codecs,
        bitsPerPixel: pixels ? bitrate / (pixels * fps) : undefined,
      };
    })
    .sort((a, b) => a.bitrate - b.bitrate);

  const steps = [];
  for (let i = 1; i < rungs.length; i++) {
    steps.push({ from: rungs[i - 1].id, to: rungs[i].id, ratio: rungs[i].bitrate / rungs[i - 1].bitrate });
  }

  const inverted = [];
  for (let i = 1; i < rungs.length; i++) {
    const lower = rungs[i - 1];
    const higher = rungs[i];
    if (lower.height && higher.height && lower.codec === higher.codec && higher.height < lower.height) {
      inverted.push({ lowerBitrateId: lower.id, higherBitrateId: higher.id });
    }
  }

  return {
    rungs,
    steps,
    inverted,
    min: rungs[0]?.bitrate,
    max: rungs[rungs.length - 1]?.bitrate,
    maxHeight: Math.max(0, ...rungs.map((r) => r.height ?? 0)) || undefined,
    codecs: [...new Set(rungs.map((r) => r.codec).filter(Boolean))],
  };
}

export function formatBitrate(bps) {
  if (bps === undefined || bps === null || Number.isNaN(bps)) return "–";
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(bps >= 1e7 ? 1 : 2)} Mbps`;
  return `${Math.round(bps / 1e3)} kbps`;
}

export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "–";
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}
