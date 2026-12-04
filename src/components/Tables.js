const STATUS = { yes: "Plays", partial: "Depends", no: "Won't play", unknown: "Not enough info" };
const VERDICT = { good: "Smooth", fair: "Some trouble", poor: "Stalls" };

export function CompatTable({ rows }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">Target</th>
            <th scope="col">Prognosis</th>
            <th scope="col">Why</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.target}>
              <td>{r.name}</td>
              <td className={`st-${r.status}`}>{STATUS[r.status] ?? r.status}</td>
              <td className="muted small">{r.reasons.join("; ") || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function verdictLabel(v) {
  return VERDICT[v] ?? v;
}
