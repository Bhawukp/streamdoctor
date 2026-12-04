import { formatBitrate } from "@/lib/ladder.js";
import { CODEC_LABELS } from "@/lib/codecs.js";
import { Term } from "./Learn.js";

export function LadderTable({ ladder, model, hot, onHover }) {
  return (
    <>
      {ladder.rungs.length > 0 && (
        <div className="table-wrap" style={{ marginTop: "1rem" }}>
          <table>
            <thead>
              <tr>
                <th scope="col">Resolution</th>
                <th scope="col">
                  <Term id="bitrate">Bitrate</Term>
                </th>
                <th scope="col">Peak</th>
                <th scope="col">
                  <Term id="codec">Codec</Term>
                </th>
                <th scope="col">FPS</th>
                <th scope="col" title="Bits per pixel per frame — compares compression efficiency across rungs">
                  <Term id="bpp">Bits/pixel</Term>
                </th>
                <th scope="col">Step</th>
              </tr>
            </thead>
            <tbody>
              {ladder.rungs.map((r, i) => {
                const step = ladder.steps[i - 1];
                return (
                  <tr key={r.id} data-hot={hot === i} onMouseEnter={() => onHover?.(i)} onMouseLeave={() => onHover?.(null)}>
                    <td>{r.width && r.height ? `${r.width}×${r.height}` : "—"}</td>
                    <td>{formatBitrate(r.bitrate)}</td>
                    <td className="muted">{formatBitrate(r.bandwidth)}</td>
                    <td className="small">{r.codecs ? <code>{r.codecs}</code> : <span className="muted">not declared</span>}</td>
                    <td>{r.frameRate ? Number(r.frameRate.toFixed(2)) : "—"}</td>
                    <td>{r.bitsPerPixel ? r.bitsPerPixel.toFixed(3) : "—"}</td>
                    <td className={step && step.ratio > 2.2 ? "st-no" : undefined}>{step ? `×${step.ratio.toFixed(2)}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <h3>Audio</h3>
      {model.audioTracks.length ? (
        <ul className="small">
          {model.audioTracks.map((a) => (
            <li key={a.id}>
              {a.name ?? a.language ?? a.id} {a.language ? <span className="muted">({a.language})</span> : <span className="st-partial">(no language)</span>}
              {a.codecs ? ` — ${CODEC_LABELS[a.codecInfo?.audio?.[0]?.family] ?? a.codecs}` : ""}
              {a.channels ? `, ${a.channels} ch` : ""}
              {a.bandwidth ? `, ${formatBitrate(a.bandwidth)}` : ""}
              {a.default ? " · default" : ""}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No separate audio tracks (audio is muxed into the video renditions, or absent).</p>
      )}

      <h3>Subtitles &amp; captions</h3>
      {model.textTracks.length ? (
        <ul className="small">
          {model.textTracks.map((t) => (
            <li key={t.id}>
              {t.name ?? t.language ?? t.id} {t.language && <span className="muted">({t.language})</span>} — {t.kind}
              {t.forced ? " · forced" : ""}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">None declared.</p>
      )}
      {model.iframeVariants?.length > 0 && <p className="small muted">{model.iframeVariants.length} trick-play (I-frame) rendition(s) available.</p>}
    </>
  );
}
