import type { Metadata } from "next";
import JourneysView from "../journeys-view";

export const metadata: Metadata = {
  title: "Journeys — USMLE Vault",
  description: "Student Journeys: internal, passcode-locked.",
  robots: { index: false, follow: false },
};

// The same view as the Journeys tab, on its own address so it can be bookmarked.
export default function JourneysPage() {
  return (
    <main className="shell">
      <header className="masthead">
        <div className="wordmark">
          <b>USMLE Vault</b> &nbsp;·&nbsp; Founder&rsquo;s Office &nbsp;·&nbsp; Journeys
        </div>
        <div className="masthead-right">
          <a href="/" className="jr-back">
            &larr; Back to the office
          </a>
        </div>
      </header>
      <JourneysView />
    </main>
  );
}
