import { canonicalJson } from './topic-snapshot.js';
import type { ScriptDocumentV1 } from './script-model.js';

/**
 * Roadmap 120: the editorial approval of a script is bound to one version and its content
 * hash. Voice, media and render work records a fingerprint of the script it was made from;
 * when the script changes later, that work is derived as "recheck" — never carried over to
 * new text automatically. Pure functions; the database stores approvals and fingerprints.
 */
export const SCRIPT_APPROVAL_VERSION = 'script-approval-120-v1';
export const scriptDependencyKinds = ['voice', 'media', 'render'] as const;
export type ScriptDependencyKind = (typeof scriptDependencyKinds)[number];
export const scriptApprovalDecisions = ['approved', 'revoked'] as const;
export type ScriptApprovalDecision = (typeof scriptApprovalDecisions)[number];

/** 64-bit FNV-1a, hex; pure and stable across platforms. */
function fnv64(text: string) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

export type SectionFingerprint = { narration: string; direction: string };
export type ScriptFingerprint = {
  /** Whole document (what a render depends on). */
  script: string;
  sections: Record<string, SectionFingerprint>;
};

/** Narration = the spoken words (voice); direction = visual and animation intents (media). */
export function scriptFingerprint(doc: ScriptDocumentV1): ScriptFingerprint {
  const sections: Record<string, SectionFingerprint> = {};
  for (const s of doc.sections) {
    sections[s.id] = {
      narration: fnv64(canonicalJson(s.segments.map((g) => [g.id, g.text]))),
      direction: fnv64(
        canonicalJson(s.segments.map((g) => [g.id, g.visualIntent, g.animationIntent])),
      ),
    };
  }
  return {
    script: fnv64(canonicalJson(doc.sections.map((s) => [s.id, s.key, s.segments]))),
    sections,
  };
}

export type ScriptApprovalRecord = {
  scriptVersion: number;
  contentHash: string;
  decision: ScriptApprovalDecision;
  note: string;
  approver: string;
  createdAt: string;
};

/**
 * Why the latest version cannot be approved yet; empty means it can. Every scene must be
 * approved (119) and no fact-check issue may be open (118).
 */
export function scriptApprovalBlockers(doc: ScriptDocumentV1, openFactIssues: number): string[] {
  const out: string[] = [];
  const pending = doc.sections.filter((s) => s.status !== 'approved');
  if (pending.length)
    out.push(
      `${pending.length} scene(s) not approved yet: ${pending.map((s) => s.title).join(', ')}`,
    );
  if (openFactIssues > 0) out.push(`${openFactIssues} open fact-check issue(s)`);
  return out;
}

/**
 * The approval in force for the latest version: the newest decision counts, and only when
 * it names exactly this version and content hash. Any later version is unapproved.
 */
export function currentScriptApproval(
  latest: { version: number; contentHash: string },
  history: ScriptApprovalRecord[],
): { approved: boolean; record: ScriptApprovalRecord | null; staleSince: number | null } {
  const last = history.reduce<ScriptApprovalRecord | null>(
    (acc, r) => (!acc || r.createdAt >= acc.createdAt ? r : acc),
    null,
  );
  if (!last || last.decision !== 'approved')
    return { approved: false, record: last, staleSince: null };
  const same = last.scriptVersion === latest.version && last.contentHash === latest.contentHash;
  return { approved: same, record: last, staleSince: same ? null : last.scriptVersion };
}

export type ScriptDependency = {
  kind: ScriptDependencyKind;
  refId: string;
  scriptVersion: number;
  /** Sections the work covers; empty means the whole script. */
  sectionIds: string[];
  fingerprint: ScriptFingerprint;
};

export type DependencyState = {
  status: 'current' | 'recheck';
  reasons: string[];
};

/**
 * Derives whether earlier work still matches the latest script. Voice depends on the words
 * of its sections, media on their direction, a render on the whole script. Any difference,
 * a missing section or a script without a current approval means "recheck": the work is
 * never treated as approved for a text it was not made from.
 */
export function dependencyState(
  dep: ScriptDependency,
  latest: ScriptDocumentV1,
  approved: boolean,
): DependencyState {
  const now = scriptFingerprint(latest);
  const reasons: string[] = [];
  const sections = dep.sectionIds.length ? dep.sectionIds : Object.keys(dep.fingerprint.sections);
  if (dep.kind === 'render') {
    if (now.script !== dep.fingerprint.script) reasons.push('the script changed since the render');
  } else {
    const field = dep.kind === 'voice' ? 'narration' : 'direction';
    for (const id of sections) {
      const then = dep.fingerprint.sections[id];
      const cur = now.sections[id];
      if (!cur) reasons.push(`${id}: the scene no longer exists`);
      else if (!then || then[field] !== cur[field])
        reasons.push(
          dep.kind === 'voice'
            ? `${id}: the narration text changed`
            : `${id}: the visual direction changed`,
        );
    }
  }
  if (!approved) reasons.push('the current script version is not approved');
  return { status: reasons.length ? 'recheck' : 'current', reasons };
}
