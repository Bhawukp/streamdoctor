"use client";

import { useState } from "react";
import Link from "next/link";
import { SHAKA_ERRORS } from "@/lib/errors/shakaErrors.js";

export function ErrorIndex() {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = SHAKA_ERRORS.filter((e) => !needle || `${e.code} ${e.name} ${e.summary} ${e.causes.join(" ")}`.toLowerCase().includes(needle));
  const groups = [...new Set(list.map((e) => e.category))];

  return (
    <>
      <div className="error-filter">
        <input type="text" placeholder="Search: 7000, license, CORS, HDCP…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search error codes" />
        <span className="faint small">
          {list.length} of {SHAKA_ERRORS.length} codes
        </span>
      </div>
      {!list.length && (
        <div className="empty">
          <b>No match</b>Try a code number or a word like &quot;license&quot;.
        </div>
      )}
      {groups.map((g) => (
        <section key={g} className="error-group">
          <h2>{g}</h2>
          <ul className="error-list">
            {list
              .filter((e) => e.category === g)
              .map((e) => (
                <li key={e.code}>
                  <Link href={`/errors/${e.code}`}>
                    <span className="code">{e.code}</span>
                    <span>
                      <span className="name">{e.name}</span>
                      <span className="sum">{e.summary}</span>
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}
