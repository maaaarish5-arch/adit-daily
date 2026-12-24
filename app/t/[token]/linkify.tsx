// Every resource a tracker names becomes a link: full URLs, bare domains, and
// the names Dr. Marish uses in plans (USMLE Vault, FA Guide → system,
// University, NBME Booster Anki, MEGA, Osmosis, UWorld, NBME…). Done at render
// time, so every tracker ever published gets the links without re-publishing,
// and the plan text stays plain. Nothing from the plan is ever rendered as HTML.

import type { MouseEvent, ReactNode } from "react";

const V = "https://usmlevault.com";
const MEGA = "https://mega.nz/folder/4iBh3JLa#ve2EKFaG5ZOgiRHbrKCVMQ";
const OSMOSIS = "https://t.me/OsmosisVideosBot";

// FA Guide system pages: /vault/<id>. First system the line names wins.
const SYSTEMS: [RegExp, string][] = [
  [/\b(cardio|cardiology|cardiovascular|cvs)\b/i, "cvs"],
  [/\b(endo|endocrine|endocrinology)\b/i, "endo"],
  [/\b(gi|git|gastro\w*)\b/i, "git"],
  [/\b(heme|hemato\w*|hem\/?onc|oncology)\b/i, "hemonc"],
  [/\b(msk|musculoskeletal)\b/i, "msk"],
  [/\b(neuro\w*|cns)\b/i, "cns"],
  [/\b(psych\w*)\b/i, "psychiatry"],
  [/\b(renal|nephro\w*)\b/i, "renal"],
  [/\b(repro\w*)\b/i, "repro"],
  [/\b(respi\w*|pulm\w*)\b/i, "respi"],
  [/\b(biochem\w*)\b/i, "biochem"],
  [/\b(immuno\w*)\b/i, "immuno"],
  [/\b(micro\w*)\b/i, "micro"],
  [/\b(pharm\w*)\b/i, "genpharm"],
  [/\b(gen(eral)? ?path\w*)\b/i, "genpath"],
  [/\b(biostat\w*|public health|ethics|phs)\b/i, "phs"],
];

const isStep2 = (line: string) => /\bstep ?2\b|\bck\b/i.test(line);

type Rule = [RegExp, (m: string, line: string) => string];

// Order matters: longer, more specific names before the short ones.
const RULES: Rule[] = [
  [/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'’”]/, (m) => m],
  [/\b(?:mega\.nz|t\.me|meet\.google\.com|youtu\.be|youtube\.com)\/[^\s<>"]+[^\s<>".,;:!?)\]'’”]/, (m) => `https://${m}`],
  [/\busmlevault\.com(?:\/[\w\/-]+)?/, (m) => `https://${m}`],
  [/\bdrmarishasudani\.com(?:\/[\w\/-]+)?/, (m) => `https://${m}`],
  [/\bVault Assessments?\b/, () => `${V}/assessment`],
  [/\bUSMLE Vault\b/, () => V],
  [/\b(?:HY|High[- ]Yield) (?:Pharm\w*|Biostat\w*|[A-Z][\w]*) PDF\b/, () => `${V}/university`],
  [/\b(?:The )?(?:FA|First Aid) Guide\b/, (_m, line) => {
    const hit = SYSTEMS.find(([re]) => re.test(line));
    return hit && !isStep2(line) ? `${V}/vault/${hit[1]}` : `${V}/vault`;
  }],
  [/\b(?:(?:Step 2 )?(?:Foundation(?:al)?|General Series|NBME Booster) Anki|NBME Booster|Anki)\b/, (_m, line) =>
    isStep2(line) ? `${V}/anki/step2` : `${V}/anki`],
  [/\bUniversity\b/, () => `${V}/university`],
  // “How to …” titles are University videos, even when they name NBME.
  [/“How to [^”]+”/, () => `${V}/university`],
  [/\b(?:the )?Vault\b/, () => V],
  [/\bMEGA\b/, () => MEGA],
  [/\b(?:Osmosis(?:VideosBot)?|Telegram)\b/, () => OSMOSIS],
  [/\bUWorld\b/, () => "https://www.uworld.com"],
  [/\bAMBOSS\b/, () => "https://next.amboss.com"],
  [/\bNBME(?: (?:form )?\d+)?\b/, () => "https://www.nbme.org/examinees/self-assessments"],
  [/\bMehlman\b/, () => "https://mehlmanmedical.com"],
];

const ALL = new RegExp(RULES.map(([re]) => `(${re.source})`).join("|"), "g");

// A link inside a tappable task line must open the link, not tick the task.
const stop = (e: MouseEvent) => e.stopPropagation();

export function linkParts(line: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  let last = 0;
  for (const m of line.matchAll(ALL)) {
    const i = m.index ?? 0;
    // Rules use only (?:…) groups, so capture group n is rule n.
    const rule = RULES[m.slice(1).findIndex((x) => x !== undefined)];
    if (i > last) out.push({ text: line.slice(last, i) });
    out.push({ text: m[0], href: rule[1](m[0], line) });
    last = i + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

export function Linked({ text }: { text: string }): ReactNode {
  return linkParts(text).map((p, i) =>
    p.href ? (
      <a key={i} className="trk-a" href={p.href} target="_blank" rel="noopener noreferrer" onClick={stop}>
        {p.text}
      </a>
    ) : (
      p.text
    ),
  );
}
