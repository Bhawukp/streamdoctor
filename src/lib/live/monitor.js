// Live manifest health tracking. Each poll's parsed model is fed to `observe`; the tracker
// compares it with the previous poll and emits plain-English events.

const MAX_SAMPLES = 120;

function hlsSnapshot(model, now) {
  const last = model.segments[model.segments.length - 1];
  return {
    now,
    mediaSequence: model.mediaSequence ?? 0,
    segmentCount: model.segments.length,
    lastSequence: (model.mediaSequence ?? 0) + model.segments.length - 1,
    window: model.totalSegmentDuration ?? 0,
    targetDuration: model.targetDuration,
    discontinuities: model.segments.filter((s) => s.discontinuity).length,
    discontinuitySequence: model.discontinuitySequence ?? 0,
    endList: Boolean(model.endList),
  };
}

function dashSnapshot(model, now) {
  const durations = model.variants[0]?.segmentDurations ?? [];
  return {
    now,
    publishTime: model.publishTime,
    type: model.type,
    timelineLength: durations.length,
    window: model.timeShiftBufferDepth ?? durations.reduce((a, b) => a + b, 0),
    minimumUpdatePeriod: model.minimumUpdatePeriod,
    hasUtcTiming: model.hasUtcTiming,
    periods: model.periods.length,
  };
}

/** Recommended poll interval in seconds (HLS: target duration; DASH: minimumUpdatePeriod), clamped to 2–10 s. */
export function pollInterval(model) {
  const raw = model.format === "hls" ? model.targetDuration : model.minimumUpdatePeriod || model.maxSegmentDurationAttr || model.variants[0]?.segmentDuration;
  return Math.min(10, Math.max(2, raw || 6));
}

export function createLiveTracker() {
  const samples = [];
  const events = [];
  let lastChangeAt = null;

  const emit = (severity, message, now) => events.unshift({ severity, message, at: now });
  const result = (snap) => ({ snapshot: snap, samples: [...samples], events: [...events] });

  function observe(model, now = Date.now()) {
    const snap = model.format === "hls" ? hlsSnapshot(model, now) : dashSnapshot(model, now);
    const prev = samples[samples.length - 1];
    samples.push(snap);
    if (samples.length > MAX_SAMPLES) samples.shift();

    if (!prev) {
      lastChangeAt = now;
      emit(
        "info",
        model.format === "hls"
          ? `Started watching at media sequence ${snap.mediaSequence} (${snap.segmentCount} segments, ${snap.window.toFixed(1)}s window).`
          : `Started watching. publishTime ${snap.publishTime ?? "not set"}, ${snap.periods} period(s).`,
        now,
      );
      if (model.format === "dash" && !snap.hasUtcTiming) {
        emit("warning", "No <UTCTiming> element: players use the device clock to find the live edge, so devices with a wrong clock (common on TVs) request segments that don't exist yet.", now);
      }
      return result(snap);
    }

    if (model.format === "hls") {
      if (snap.endList && !prev.endList) emit("info", "EXT-X-ENDLIST appeared — the live event has ended.", now);
      const advanced = snap.lastSequence - prev.lastSequence;
      snap.advanced = advanced;
      if (advanced > 0) {
        lastChangeAt = now;
        const elapsed = (now - prev.now) / 1000;
        const expected = elapsed / (snap.targetDuration || 6);
        if (advanced > Math.max(2, expected * 2 + 1)) emit("warning", `Playlist jumped ${advanced} segments in ${elapsed.toFixed(1)}s — the encoder or packager may have caught up after a stall.`, now);
      } else if (advanced < 0) {
        lastChangeAt = now;
        emit("error", `Media sequence went backwards (${prev.lastSequence} → ${snap.lastSequence}). Players treat this as a broken playlist; usually two origins out of sync behind a load balancer.`, now);
      }
      if (snap.mediaSequence < prev.mediaSequence) emit("error", "EXT-X-MEDIA-SEQUENCE decreased between reloads, which RFC 8216 forbids.", now);
      if (snap.discontinuitySequence > prev.discontinuitySequence || (snap.discontinuities > prev.discontinuities && advanced > 0)) {
        emit("info", "A discontinuity entered the window (ad break, encoder restart or source switch). Watch for audio/video glitches on Smart TVs.", now);
      }
      if (snap.targetDuration !== prev.targetDuration) emit("error", `EXT-X-TARGETDURATION changed from ${prev.targetDuration} to ${snap.targetDuration}; it must stay constant.`, now);
      const staleFor = (now - lastChangeAt) / 1000;
      if (!snap.endList && snap.targetDuration && advanced === 0 && staleFor > snap.targetDuration * 1.5) {
        snap.stale = true;
        if (!prev.stale) emit("error", `No new segment for ${staleFor.toFixed(1)}s (> 1.5 × target duration). Players will run out of buffer — the encoder, packager or CDN cache is stuck.`, now);
      } else if (prev.stale && advanced > 0) {
        emit("info", "Playlist is advancing again.", now);
      }
    } else {
      snap.advanced = snap.publishTime !== prev.publishTime ? 1 : 0;
      if (snap.advanced) lastChangeAt = now;
      if (snap.type === "static" && prev.type === "dynamic") emit("info", "MPD switched from dynamic to static — the live event has ended.", now);
      if (snap.periods !== prev.periods) emit("info", `Period count changed (${prev.periods} → ${snap.periods}) — likely an ad break or programme boundary.`, now);
      const staleFor = (now - lastChangeAt) / 1000;
      const mup = snap.minimumUpdatePeriod;
      if (snap.timelineLength && mup && !snap.advanced && staleFor > Math.max(mup * 3, 10)) {
        snap.stale = true;
        if (!prev.stale) emit("warning", `MPD hasn't changed for ${staleFor.toFixed(0)}s although minimumUpdatePeriod is ${mup}s and it uses a SegmentTimeline.`, now);
      }
    }
    return result(snap);
  }

  return { observe };
}
