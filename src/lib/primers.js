// Beginner-mode copy: why each kind of finding matters to real viewers, and a primer per results section.

export const CATEGORY_WHY = {
  structure: "Players read the manifest like a recipe. Missing or wrong details make some players guess, pick a version the device can't play, or refuse to start.",
  ladder: "Viewers' internet speeds vary wildly. The ladder decides whether someone on a slow connection gets a smaller picture — or a frozen one.",
  live: "Live playlists are reloaded every few seconds. Timing mistakes make viewers fall behind, or ask for segments that don't exist yet or were already deleted.",
  drm: "If protection is set up inconsistently, paying viewers see an error instead of the show — or the content isn't protected at all.",
  compat: "Not every device can decode every format. This decides who can watch at all, especially on older TVs.",
  accessibility: "Captions and labelled languages make the video usable for deaf and hard-of-hearing viewers, and for anyone watching muted or in another language.",
};

export const SECTION_PRIMERS = {
  findings: {
    title: "New to stream reports?",
    text: "Each line is one rule the stream broke. Errors usually stop playback for someone; warnings hurt quality or some devices; notes are good practice. Open a finding to see why it matters and how to fix it. Underlined words explain themselves — hover or tap them.",
    terms: ["manifest", "segment", "rendition"],
  },
  ladder: {
    title: "What's a bitrate ladder?",
    text: "The same video is encoded at several sizes. Each bar is one rung. A healthy ladder starts light (for phones on weak signal), climbs in small steps (about ×1.5–2) and ends sharp (for big screens).",
    terms: ["ladder", "bitrate", "codec", "bpp"],
  },
  network: {
    title: "How to read the network ward",
    text: "We pretend six different viewers press play: one on fibre, one on a train, and so on. Green = smooth. Amber = a little waiting. Red = the video froze. The chart shows the buffer (green) draining and refilling, and the quality the player chose (amber).",
    terms: ["abr", "buffer", "stall"],
  },
  lab: {
    title: "What is the player lab?",
    text: "This actually plays the stream with Shaka Player — the same open-source player many streaming services use — while we slow your network down on purpose. Try 3G, then switch to fibre mid-play and watch the quality climb.",
    terms: ["abr", "buffer", "license"],
  },
  drm: {
    title: "DRM in one minute",
    text: "Premium video is encrypted. The player sends a request (built from the PSSH) to a license server; if you're allowed to watch, it returns a key that only your device's secure module can use. Each layer below checks one step of that journey.",
    terms: ["drm", "pssh", "kid", "cbcs", "cenc"],
  },
  live: {
    title: "Why monitor a live stream?",
    text: "A live playlist keeps growing as new segments are made. If it stops growing, every viewer runs out of video — even though the URL still works. We reload it on schedule and note anything unusual.",
    terms: ["live", "media-sequence", "discontinuity", "dvr-window"],
  },
  devices: {
    title: "Why do devices differ?",
    text: "Phones, browsers and TVs each support different codecs and DRM systems. A stream only plays where the device supports at least one of its video codecs, one audio codec and one DRM system.",
    terms: ["codec", "smart-tv", "mse"],
  },
  report: {
    title: "Sharing a report",
    text: "Send the link to whoever owns the stream. They'll see exactly what you see, with the same explanations. Nothing is stored on a server — the whole report lives inside the link.",
    terms: [],
  },
};
