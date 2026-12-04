import { Fraunces, Instrument_Sans, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import { AUTHOR_URL, REPO_URL, SITE_URL } from "@/lib/site.js";
import { Pulse } from "@/components/Pulse.js";
import { HomeLink } from "@/components/HomeLink.js";
import "./theme.css";

const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], axes: ["SOFT", "WONK", "opsz"], style: ["normal", "italic"] });
const instrument = Instrument_Sans({ variable: "--font-instrument", subsets: ["latin"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"] });

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "StreamDoctor — a check-up for your video streams", template: "%s · StreamDoctor" },
  description:
    "Paste an HLS or DASH URL and get a diagnosis: spec checks with plain-English fixes, bitrate ladder review, network simulations, a throttled Shaka player lab, DRM diagnostics, live monitoring and Smart TV compatibility.",
  openGraph: { title: "StreamDoctor — a check-up for your video streams", type: "website" },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${instrument.variable} ${jetbrains.variable}`}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <header className="masthead">
          <HomeLink className="wordmark" aria-label="StreamDoctor home — start a new examination">
            <Pulse />
            <span className="wordmark-name">
              Stream<em>Doctor</em>
            </span>
          </HomeLink>
          <span className="masthead-meta">HLS · DASH · DRM · Smart TV — diagnostics in your browser</span>
          <nav className="nav" aria-label="Main">
            <HomeLink>Examine</HomeLink>
            <Link href="/learn">Learn</Link>
            <Link href="/errors">Error codes</Link>
            <a href={REPO_URL} rel="noopener noreferrer" target="_blank">
              Source
            </a>
          </nav>
        </header>
        <main id="main" className="page">
          {children}
        </main>
        <footer className="colophon">
          <p>
            StreamDoctor runs its examination in your browser. It never stores stream URLs, tokens or license details, and it never bypasses DRM —
            use it on streams you own or are authorised to test.
          </p>
          <p>
            Made by{" "}
            <a href={AUTHOR_URL} rel="noopener" target="_blank">
              Bhawuk Pahuja
            </a>{" "}
            · MIT
          </p>
        </footer>
      </body>
    </html>
  );
}
