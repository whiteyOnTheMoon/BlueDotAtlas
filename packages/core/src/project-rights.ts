import type { RightsGate } from './media-assets.js';

/**
 * Roadmap 106 (DEC-156): rights per project. The asset's rights chain (097) says whether a file
 * may be used in a film at all; the project confirmation says that this project uses it, with
 * which credit, on the basis of which license record and file version (a snapshot). The
 * effective status is fail-closed: anything not explicitly approved on the current record is
 * pending or blocked, and the render must not use it.
 */
export const PROJECT_RIGHTS_VERSION = 'project-rights-106-v1';

export const projectRightsStatuses = ['approved', 'pending', 'blocked'] as const;
export type ProjectRightsStatus = (typeof projectRightsStatuses)[number];

export const projectRightsReasons = [
  'rights_unreviewed',
  'rights_blocked',
  'confirmation_missing',
  'confirmed_pending',
  'confirmed_blocked',
  'license_changed',
  'file_changed',
  'credit_missing',
] as const;
export type ProjectRightsReason = (typeof projectRightsReasons)[number];

export const PROJECT_RIGHTS_REASON_LABELS: Record<ProjectRightsReason, string> = {
  rights_unreviewed: 'The rights of this file are not reviewed yet',
  rights_blocked: 'The rights review does not allow this file in a film',
  confirmation_missing: 'Not yet confirmed for this project',
  confirmed_pending: 'Marked as pending for this project',
  confirmed_blocked: 'Blocked for this project',
  license_changed: 'The license record changed after the project confirmation',
  file_changed: 'The file changed after the project confirmation',
  credit_missing: 'A required credit line is missing',
};

/** The latest project confirmation of an asset (append-only, newest counts). */
export type ProjectRightsSnapshot = {
  status: ProjectRightsStatus;
  licenseId: string | null;
  fileSha256: string | null;
  credit: string | null;
  creditRequired: boolean;
};

export type CurrentLicense = {
  id: string;
  attributionRequired: boolean;
  attribution: string | null;
} | null;

export type EffectiveProjectRights = {
  status: ProjectRightsStatus;
  reasons: ProjectRightsReason[];
  /** The credit line to show in the film (only when approved). */
  credit: string | null;
  /** May the admin approve it for the project now? (film gate passes on the current record) */
  approvable: boolean;
};

/** Fail-closed evaluation for one asset approved for the project (104). */
export function effectiveProjectRights(input: {
  filmGate: RightsGate;
  license: CurrentLicense;
  fileSha256: string | null;
  snapshot: ProjectRightsSnapshot | null;
}): EffectiveProjectRights {
  const { filmGate, license, fileSha256, snapshot } = input;
  const approvable = filmGate.usable;
  const reasons: ProjectRightsReason[] = [];
  let status: ProjectRightsStatus = 'approved';
  const lower = (s: ProjectRightsStatus) => {
    if (s === 'blocked' || status === 'blocked') status = 'blocked';
    else status = 'pending';
  };
  if (!filmGate.usable) {
    if (filmGate.status === 'unreviewed') {
      reasons.push('rights_unreviewed');
      lower('pending');
    } else {
      reasons.push('rights_blocked');
      lower('blocked');
    }
  }
  if (!snapshot) {
    reasons.push('confirmation_missing');
    lower('pending');
  } else {
    if (snapshot.status === 'blocked') {
      reasons.push('confirmed_blocked');
      lower('blocked');
    } else if (snapshot.status === 'pending') {
      reasons.push('confirmed_pending');
      lower('pending');
    }
    if (snapshot.status === 'approved') {
      if (!license || snapshot.licenseId !== license.id) {
        reasons.push('license_changed');
        lower('pending');
      }
      if (!fileSha256 || snapshot.fileSha256 !== fileSha256) {
        reasons.push('file_changed');
        lower('pending');
      }
      if (snapshot.creditRequired && !snapshot.credit) {
        reasons.push('credit_missing');
        lower('blocked');
      }
    }
  }
  return {
    status,
    reasons,
    credit: status === 'approved' ? (snapshot?.credit ?? null) : null,
    approvable,
  };
}

export type ProjectRightsInput = {
  status: ProjectRightsStatus;
  reason: string;
};

type Parsed<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

export function parseProjectRightsInput(value: unknown): Parsed<ProjectRightsInput> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { ok: false, field: 'body', message: 'Expected { status, reason }' };
  const json = value as Record<string, unknown>;
  if (Object.keys(json).sort().join() !== 'reason,status')
    return { ok: false, field: 'body', message: 'Expected exactly { status, reason }' };
  if (!projectRightsStatuses.includes(json.status as ProjectRightsStatus))
    return { ok: false, field: 'status', message: 'Status must be approved, pending or blocked' };
  const reason = typeof json.reason === 'string' ? json.reason.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < 3 || reason.length > 1000)
    return { ok: false, field: 'reason', message: 'Give a reason (3–1000 characters)' };
  return { ok: true, value: { status: json.status as ProjectRightsStatus, reason } };
}

/** Render blockers for the project's approved media (studio step 7 checklist). */
export function mediaRightsSummary(items: readonly { status: ProjectRightsStatus }[]) {
  return {
    approved: items.filter((i) => i.status === 'approved').length,
    pending: items.filter((i) => i.status === 'pending').length,
    blocked: items.filter((i) => i.status === 'blocked').length,
  };
}
