import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  fetchOutcomes,
  projectStatuses,
  videoStatuses,
  renderJobStatuses,
  stepStatuses,
  approvalStatuses,
  approvalScopes,
  artifactKinds,
  assetRightsStatuses,
  auditTargetKinds,
  sourceKinds,
} from '@bluedotatlas/core';
import {
  claimConfidences,
  claimKinds,
  claimStatuses,
  evidenceKinds,
  evidenceStances,
} from '@bluedotatlas/core/claims';
import { licenseKinds, mediaKinds, usageContexts } from '@bluedotatlas/core/media-assets';

/** M02/023 technical baseline: unchanged, preserving the existing first migration. */
export const appMetadata = pgTable(
  'app_metadata',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').notNull(),
    value: text('value').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('app_metadata_key_unique').on(table.key)],
);

export const projectStatusEnum = pgEnum('bda_project_status', projectStatuses);
export const stepStatusEnum = pgEnum('bda_step_status', stepStatuses);
export const videoStatusEnum = pgEnum('bda_video_status', videoStatuses);
export const renderJobStatusEnum = pgEnum('bda_render_job_status', renderJobStatuses);
export const approvalStatusEnum = pgEnum('bda_approval_status', approvalStatuses);
export const approvalScopeEnum = pgEnum('bda_approval_scope', approvalScopes);
export const artifactKindEnum = pgEnum('bda_artifact_kind', artifactKinds);
export const artifactRightsStatusEnum = pgEnum('bda_artifact_rights', assetRightsStatuses);
export const auditTargetKindEnum = pgEnum('bda_audit_target', auditTargetKinds);
export const sourceKindEnum = pgEnum('bda_source_kind', sourceKinds);

/** Operational entities use timestamptz and explicit, nullable soft deletion. */
function timestamps() {
  return {
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  };
}

export const videoProjects = pgTable(
  'video_projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    title: text('title').notNull(),
    status: projectStatusEnum('status').default('draft').notNull(),
    currentVersion: integer('current_version').default(1).notNull(),
    // Roadmap 094: the topic chosen in studio step 3 (stable cluster key, label at selection).
    topicKey: text('topic_key'),
    topicLabel: text('topic_label'),
    topicSelectedAt: timestamp('topic_selected_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('video_projects_title_not_blank', sql`length(btrim(${table.title})) > 0`),
    check(
      'video_projects_topic',
      sql`(${table.topicKey} IS NULL AND ${table.topicLabel} IS NULL AND ${table.topicSelectedAt} IS NULL) OR (${table.topicKey} ~ '^c-[0-9a-f-]{36}$' AND ${table.topicLabel} IS NOT NULL AND length(${table.topicLabel}) <= 200 AND ${table.topicSelectedAt} IS NOT NULL)`,
    ),
    check('video_projects_version_positive', sql`${table.currentVersion} > 0`),
    index('video_projects_status_idx').on(table.status),
  ],
);

export const projectVersions = pgTable(
  'project_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull(),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().default({}).notNull(),
    ...timestamps(),
  },
  (table) => [
    check('project_versions_revision_positive', sql`${table.revision} > 0`),
    uniqueIndex('project_versions_project_revision_unique').on(table.projectId, table.revision),
    uniqueIndex('project_versions_project_id_unique').on(table.projectId, table.id),
  ],
);

export const stepProgress = pgTable(
  'step_progress',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectVersionId: uuid('project_version_id')
      .notNull()
      .references(() => projectVersions.id, { onDelete: 'restrict' }),
    stepNumber: integer('step_number').notNull(),
    status: stepStatusEnum('status').default('pending').notNull(),
    draft: jsonb('draft').$type<Record<string, unknown>>().default({}).notNull(),
    ...timestamps(),
  },
  (table) => [
    check('step_progress_step_valid', sql`${table.stepNumber} BETWEEN 1 AND 7`),
    uniqueIndex('step_progress_version_step_unique').on(table.projectVersionId, table.stepNumber),
  ],
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectVersionId: uuid('project_version_id')
      .notNull()
      .references(() => projectVersions.id, { onDelete: 'restrict' }),
    kind: artifactKindEnum('kind').notNull(),
    rightsStatus: artifactRightsStatusEnum('rights_status').default('unreviewed').notNull(),
    storageKey: text('storage_key'),
    sourceUri: text('source_uri'),
    licenseEvidence: text('license_evidence'),
    checksumSha256: text('checksum_sha256'),
    ...timestamps(),
  },
  (table) => [
    check(
      'artifacts_require_location',
      sql`${table.storageKey} IS NOT NULL OR ${table.sourceUri} IS NOT NULL`,
    ),
    uniqueIndex('artifacts_storage_key_unique').on(table.storageKey),
    index('artifacts_version_idx').on(table.projectVersionId),
  ],
);

export const videos = pgTable(
  'videos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    projectVersionId: uuid('project_version_id').notNull(),
    title: text('title').notNull(),
    slug: text('slug'),
    // 067: publication metadata (description, BCP-47 language, explicit poster).
    description: text('description'),
    language: text('language').default('en').notNull(),
    thumbnailArtifactId: uuid('thumbnail_artifact_id').references(() => artifacts.id, {
      onDelete: 'restrict',
    }),
    status: videoStatusEnum('status').default('draft').notNull(),
    durationMs: integer('duration_ms'),
    finalArtifactId: uuid('final_artifact_id').references(() => artifacts.id, {
      onDelete: 'restrict',
    }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    foreignKey({
      name: 'videos_project_version_fk',
      columns: [table.projectId, table.projectVersionId],
      foreignColumns: [projectVersions.projectId, projectVersions.id],
    }),
    check('videos_title_not_blank', sql`length(btrim(${table.title})) > 0`),
    check('videos_duration_valid', sql`${table.durationMs} IS NULL OR ${table.durationMs} >= 0`),
    check(
      'videos_published_require_artifact',
      sql`${table.status} <> 'published' OR (${table.finalArtifactId} IS NOT NULL AND ${table.publishedAt} IS NOT NULL)`,
    ),
    // 067: only publishable records can be published; a withdrawn video loses its date.
    check(
      'videos_published_require_slug',
      sql`${table.status} <> 'published' OR ${table.slug} IS NOT NULL`,
    ),
    check(
      'videos_published_at_only_when_published',
      sql`${table.status} = 'published' OR ${table.publishedAt} IS NULL`,
    ),
    check(
      'videos_slug_format',
      sql`${table.slug} IS NULL OR (length(${table.slug}) <= 120 AND ${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$')`,
    ),
    check('videos_language_format', sql`${table.language} ~ '^[a-z]{2,3}(-[A-Z]{2})?$'`),
    check(
      'videos_description_length',
      sql`${table.description} IS NULL OR length(${table.description}) <= 2000`,
    ),
    uniqueIndex('videos_slug_unique').on(table.slug),
    index('videos_project_status_idx').on(table.projectId, table.status),
  ],
);

export const renderJobs = pgTable(
  'render_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectVersionId: uuid('project_version_id')
      .notNull()
      .references(() => projectVersions.id, { onDelete: 'restrict' }),
    videoId: uuid('video_id').references(() => videos.id, { onDelete: 'restrict' }),
    status: renderJobStatusEnum('status').default('queued').notNull(),
    progressPct: integer('progress_pct').default(0).notNull(),
    attempt: integer('attempt').default(0).notNull(),
    maxAttempts: integer('max_attempts').default(3).notNull(),
    manifest: jsonb('manifest').$type<Record<string, unknown>>().default({}).notNull(),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    leaseToken: uuid('lease_token'),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    errorCode: text('error_code'),
    /** Roadmap 137: a cancel request the worker honours at its next heartbeat. */
    cancelRequestedAt: timestamp('cancel_requested_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check('render_jobs_progress_valid', sql`${table.progressPct} BETWEEN 0 AND 100`),
    check('render_jobs_attempt_valid', sql`${table.attempt} >= 0 AND ${table.maxAttempts} > 0`),
    index('render_jobs_status_idx').on(table.status, table.createdAt),
    index('render_jobs_version_idx').on(table.projectVersionId),
    index('render_jobs_dispatch_idx').on(table.status, table.availableAt, table.createdAt),
    check(
      'render_jobs_lease_ownership_valid',
      sql`(${table.status} = 'running' AND ${table.leaseToken} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL) OR (${table.status} <> 'running' AND ${table.leaseToken} IS NULL AND ${table.leaseExpiresAt} IS NULL)`,
    ),
  ],
);

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectVersionId: uuid('project_version_id')
      .notNull()
      .references(() => projectVersions.id, { onDelete: 'restrict' }),
    videoId: uuid('video_id').references(() => videos.id, { onDelete: 'restrict' }),
    scope: approvalScopeEnum('scope').notNull(),
    status: approvalStatusEnum('status').default('pending').notNull(),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check(
      'approvals_decision_time_valid',
      sql`(${table.status} = 'pending' AND ${table.decidedAt} IS NULL) OR (${table.status} <> 'pending' AND ${table.decidedAt} IS NOT NULL)`,
    ),
    index('approvals_version_scope_idx').on(table.projectVersionId, table.scope),
  ],
);

/** Append-only audit ledger: deliberately no deleted_at or update operation. */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    targetKind: auditTargetKindEnum('target_kind').notNull(),
    targetId: uuid('target_id').notNull(),
    eventType: text('event_type').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check('audit_events_type_not_blank', sql`length(btrim(${table.eventType})) > 0`),
    index('audit_events_project_created_idx').on(table.projectId, table.createdAt),
  ],
);

/** Single-admin auth database: no plaintext sessions, password or personal-profile records. */
export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('admin_sessions_token_hash_unique').on(table.tokenHash),
    index('admin_sessions_expires_idx').on(table.expiresAt),
    check('admin_sessions_expires_after_created', sql`${table.expiresAt} > ${table.createdAt}`),
  ],
);

export const adminLoginState = pgTable(
  'admin_login_state',
  {
    key: text('key').primaryKey(),
    failedAttempts: integer('failed_attempts').default(0).notNull(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [check('admin_login_state_nonnegative_attempts', sql`${table.failedAttempts} >= 0`)],
);

/**
 * Roadmap 075: a news source, configured once and reused by every video.
 * `api_key_ref` holds only the NAME of a server-side secret, never its value;
 * the check below refuses anything that is not such a name.
 */
export const newsSources = pgTable(
  'news_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    kind: sourceKindEnum('kind').notNull(),
    baseUrl: text('base_url').notNull(),
    apiKeyRef: text('api_key_ref'),
    active: boolean('active').default(false).notNull(),
    fetchIntervalMinutes: integer('fetch_interval_minutes').default(360).notNull(),
    usageTerms: text('usage_terms').notNull(),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    // Roadmap 083: scheduling, conditional requests and the per-source lease.
    nextFetchAt: timestamp('next_fetch_at', { withTimezone: true }),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    failureCount: integer('failure_count').default(0).notNull(),
    lastErrorCode: text('last_error_code'),
    etag: text('etag'),
    lastModified: text('last_modified'),
    leaseToken: uuid('lease_token'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    ...timestamps(),
  },
  (table) => [
    check(
      'news_sources_name_valid',
      sql`length(btrim(${table.name})) > 0 AND length(${table.name}) <= 120`,
    ),
    check(
      'news_sources_base_url_http',
      sql`length(${table.baseUrl}) <= 2048 AND ${table.baseUrl} ~ '^https?://[^/@[:space:]]+(/[^[:space:]]*)?$'`,
    ),
    check(
      'news_sources_api_key_ref_name_only',
      sql`${table.apiKeyRef} IS NULL OR (length(${table.apiKeyRef}) <= 64 AND ${table.apiKeyRef} ~ '^BDA_SOURCE_[A-Z0-9]+(_[A-Z0-9]+)*$')`,
    ),
    check(
      'news_sources_active_api_has_key_ref',
      sql`NOT (${table.active} AND ${table.kind} = 'api' AND ${table.apiKeyRef} IS NULL)`,
    ),
    check('news_sources_interval_range', sql`${table.fetchIntervalMinutes} BETWEEN 15 AND 10080`),
    check(
      'news_sources_usage_terms_valid',
      sql`length(btrim(${table.usageTerms})) > 0 AND length(${table.usageTerms}) <= 2000`,
    ),
    uniqueIndex('news_sources_name_live_unique')
      .on(sql`lower(${table.name})`)
      .where(sql`${table.deletedAt} IS NULL`),
    index('news_sources_active_idx').on(table.active),
    check('news_sources_failure_count_range', sql`${table.failureCount} BETWEEN 0 AND 1000`),
    check(
      'news_sources_last_error_code_valid',
      sql`${table.lastErrorCode} IS NULL OR ${table.lastErrorCode} ~ '^[a-z_]{1,40}$'`,
    ),
    check(
      'news_sources_validators_bounded',
      sql`(${table.etag} IS NULL OR length(${table.etag}) <= 512) AND (${table.lastModified} IS NULL OR length(${table.lastModified}) <= 128)`,
    ),
    index('news_sources_due_idx')
      .on(table.nextFetchAt)
      .where(sql`${table.active} AND ${table.deletedAt} IS NULL`),
  ],
);

export const fetchOutcomeEnum = pgEnum('bda_fetch_outcome', fetchOutcomes);

/** Roadmap 083: one row per scheduled fetch attempt (the fetch log). */
export const sourceFetchRuns = pgTable(
  'source_fetch_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => newsSources.id),
    worker: text('worker').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).defaultNow().notNull(),
    durationMs: integer('duration_ms').notNull(),
    outcome: fetchOutcomeEnum('outcome').notNull(),
    errorCode: text('error_code'),
    httpStatus: integer('http_status'),
    feedFormat: text('feed_format'),
    entriesTotal: integer('entries_total').default(0).notNull(),
    entriesNew: integer('entries_new').default(0).notNull(),
  },
  (table) => [
    check('source_fetch_runs_worker_valid', sql`${table.worker} ~ '^[A-Za-z0-9._:-]{1,64}$'`),
    check(
      'source_fetch_runs_error_code_valid',
      sql`${table.errorCode} IS NULL OR ${table.errorCode} ~ '^[a-z_]{1,40}$'`,
    ),
    check(
      'source_fetch_runs_counts_valid',
      sql`${table.durationMs} >= 0 AND ${table.entriesTotal} >= 0 AND ${table.entriesNew} BETWEEN 0 AND ${table.entriesTotal}`,
    ),
    check(
      'source_fetch_runs_feed_format_valid',
      sql`${table.feedFormat} IS NULL OR ${table.feedFormat} IN ('rss2', 'rss1', 'atom')`,
    ),
    index('source_fetch_runs_source_started_idx').on(table.sourceId, table.startedAt),
  ],
);

/**
 * Roadmap 083: imported feed entries, metadata only. The unique (source, dedupe key) pair is
 * the duplicate lock: parallel workers can never store the same entry twice.
 */
export const sourceEntries = pgTable(
  'source_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => newsSources.id),
    dedupeKey: text('dedupe_key').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    author: text('author'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    firstRunId: uuid('first_run_id').references(() => sourceFetchRuns.id),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    // Roadmap 085: NewsItem fields for provenance. This table IS the NewsItem store.
    guid: text('guid'),
    language: text('language'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    credit: text('credit'),
    contentAccess: text('content_access').default('metadata_only').notNull(),
    lastRunId: uuid('last_run_id').references(() => sourceFetchRuns.id),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('source_entries_source_dedupe_unique').on(table.sourceId, table.dedupeKey),
    check('source_entries_dedupe_key_hex', sql`${table.dedupeKey} ~ '^[0-9a-f]{64}$'`),
    check(
      'source_entries_url_http',
      sql`length(${table.url}) <= 2048 AND ${table.url} ~ '^https?://'`,
    ),
    check(
      'source_entries_text_bounded',
      sql`length(btrim(${table.title})) > 0 AND length(${table.title}) <= 500 AND (${table.summary} IS NULL OR length(${table.summary}) <= 1000) AND (${table.author} IS NULL OR length(${table.author}) <= 200)`,
    ),
    index('source_entries_source_published_idx').on(table.sourceId, table.publishedAt),
    check(
      'source_entries_language_tag',
      sql`${table.language} IS NULL OR ${table.language} ~ '^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$'`,
    ),
    check(
      'source_entries_provenance_bounded',
      sql`(${table.guid} IS NULL OR length(${table.guid}) <= 1024) AND (${table.credit} IS NULL OR length(${table.credit}) <= 200)`,
    ),
    check('source_entries_content_access_known', sql`${table.contentAccess} IN ('metadata_only')`),
  ],
);

/**
 * Roadmap 086: topic clusters (news items about the same event). Derived data: rebuilt from
 * `source_entries` by the clustering service; every member keeps the reasons for its link.
 */
export const topicClusters = pgTable(
  'topic_clusters',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clusterKey: text('cluster_key').notNull(),
    label: text('label').notNull(),
    eventType: text('event_type'),
    namedEvent: text('named_event'),
    places: jsonb('places').$type<string[]>().default([]).notNull(),
    institutions: jsonb('institutions').$type<string[]>().default([]).notNull(),
    topTerms: jsonb('top_terms').$type<string[]>().default([]).notNull(),
    keptApartFrom: jsonb('kept_apart_from')
      .$type<{ key: string; reason: string }[]>()
      .default([])
      .notNull(),
    firstPublishedAt: timestamp('first_published_at', { withTimezone: true }),
    lastPublishedAt: timestamp('last_published_at', { withTimezone: true }),
    itemCount: integer('item_count').notNull(),
    // Roadmap 088: taxonomy and map reference.
    categories: jsonb('categories').$type<string[]>().default([]).notNull(),
    primaryCategory: text('primary_category'),
    categoryReasons: jsonb('category_reasons')
      .$type<{ id: string; score: number; reasons: string[] }[]>()
      .default([])
      .notNull(),
    placeChain: jsonb('place_chain').$type<string[]>().default([]).notNull(),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    pointSource: text('point_source'),
    bbox: jsonb('bbox').$type<[number, number, number, number] | null>(),
    taxonomyVersion: text('taxonomy_version'),
    algorithmVersion: text('algorithm_version').notNull(),
    builtAt: timestamp('built_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('topic_clusters_key_unique').on(table.clusterKey),
    check(
      'topic_clusters_bounded',
      sql`length(${table.clusterKey}) <= 200 AND length(btrim(${table.label})) > 0 AND length(${table.label}) <= 200 AND ${table.itemCount} > 0`,
    ),
    index('topic_clusters_last_published_idx').on(table.lastPublishedAt),
    index('topic_clusters_categories_idx').using('gin', table.categories),
    index('topic_clusters_place_chain_idx').using('gin', table.placeChain),
    check(
      'topic_clusters_point_valid',
      sql`(${table.latitude} IS NULL AND ${table.longitude} IS NULL) OR (${table.latitude} BETWEEN -90 AND 90 AND ${table.longitude} BETWEEN -180 AND 180 AND ${table.pointSource} IN ('text', 'place'))`,
    ),
  ],
);

export const topicClusterMembers = pgTable(
  'topic_cluster_members',
  {
    clusterId: uuid('cluster_id')
      .notNull()
      .references(() => topicClusters.id, { onDelete: 'cascade' }),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => sourceEntries.id, { onDelete: 'cascade' }),
    score: integer('score_milli').notNull(),
    linkedTo: uuid('linked_to').references(() => sourceEntries.id, { onDelete: 'set null' }),
    reasons: jsonb('reasons').$type<string[]>().default([]).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clusterId, table.entryId] }),
    uniqueIndex('topic_cluster_members_entry_unique').on(table.entryId),
    check('topic_cluster_members_score_range', sql`${table.score} BETWEEN 0 AND 1000`),
  ],
);

/** Roadmap 090: claims (concrete statements of a topic) and their evidence. */
export const claimKindEnum = pgEnum('bda_claim_kind', claimKinds);
export const claimStatusEnum = pgEnum('bda_claim_status', claimStatuses);
export const claimConfidenceEnum = pgEnum('bda_claim_confidence', claimConfidences);
export const evidenceKindEnum = pgEnum('bda_evidence_kind', evidenceKinds);
export const evidenceStanceEnum = pgEnum('bda_evidence_stance', evidenceStances);

export const claims = pgTable(
  'claims',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Topic cluster key (`c-<uuid>`, stable across rebuilds); 095 freezes it in a snapshot. */
    topicKey: text('topic_key'),
    projectId: uuid('project_id').references(() => videoProjects.id),
    statement: text('statement').notNull(),
    kind: claimKindEnum('kind').notNull(),
    keyFigure: boolean('key_figure').notNull(),
    value: doublePrecision('value'),
    unit: text('unit'),
    observedAt: timestamp('observed_at', { withTimezone: true }),
    // Roadmap 091: end of the observation period (null = point in time).
    observedUntil: timestamp('observed_until', { withTimezone: true }),
    status: claimStatusEnum('status').default('unverified').notNull(),
    confidence: claimConfidenceEnum('confidence').default('low').notNull(),
    uncertaintyNote: text('uncertainty_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('claims_topic_idx').on(table.topicKey),
    index('claims_project_idx').on(table.projectId),
    check('claims_scope', sql`${table.topicKey} IS NOT NULL OR ${table.projectId} IS NOT NULL`),
    check(
      'claims_bounded',
      sql`length(btrim(${table.statement})) > 0 AND length(${table.statement}) <= 1000 AND (${table.unit} IS NULL OR length(${table.unit}) <= 40) AND (${table.uncertaintyNote} IS NULL OR length(${table.uncertaintyNote}) <= 1000) AND (${table.topicKey} IS NULL OR ${table.topicKey} ~ '^c-[0-9a-f-]{36}$')`,
    ),
    check(
      'claims_measurement_value',
      sql`${table.kind} <> 'measurement' OR ${table.value} IS NOT NULL`,
    ),
    check(
      'claims_observation_period',
      sql`${table.observedUntil} IS NULL OR (${table.observedAt} IS NOT NULL AND ${table.observedUntil} >= ${table.observedAt})`,
    ),
    // A visible uncertainty marker always carries its explanation.
    check(
      'claims_uncertainty_note',
      sql`${table.status} NOT IN ('uncertain', 'disputed') OR ${table.uncertaintyNote} IS NOT NULL`,
    ),
  ],
);

export const claimEvidence = pgTable(
  'claim_evidence',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    claimId: uuid('claim_id')
      .notNull()
      .references(() => claims.id, { onDelete: 'cascade' }),
    kind: evidenceKindEnum('kind').notNull(),
    stance: evidenceStanceEnum('stance').default('supports').notNull(),
    newsItemId: uuid('news_item_id').references(() => sourceEntries.id),
    url: text('url').notNull(),
    publisher: text('publisher').notNull(),
    locator: text('locator').notNull(),
    excerpt: text('excerpt'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    // Roadmap 091: last revision of the source and the data status it reflects.
    sourceUpdatedAt: timestamp('source_updated_at', { withTimezone: true }),
    dataAsOf: timestamp('data_as_of', { withTimezone: true }),
    // Roadmap 092: the figure this source itself reports, in the claim's unit.
    reportedValue: doublePrecision('reported_value'),
    note: text('note'),
    addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
    /** Evidence is never deleted; a wrong link is withdrawn and stops counting. */
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  },
  (table) => [
    index('claim_evidence_claim_idx').on(table.claimId),
    check(
      'claim_evidence_bounded',
      sql`length(${table.url}) <= 2048 AND ${table.url} ~ '^https?://' AND length(btrim(${table.publisher})) > 0 AND length(${table.publisher}) <= 200 AND length(btrim(${table.locator})) > 0 AND length(${table.locator}) <= 300 AND (${table.excerpt} IS NULL OR length(${table.excerpt}) <= 500) AND (${table.note} IS NULL OR length(${table.note}) <= 1000)`,
    ),
  ],
);

/**
 * Roadmap 095: frozen topic state per project (brief, claims, reports, data stand). Append
 * only: a snapshot is never updated or deleted, so a script written against it stays
 * reproducible; later news become a new version only when an editor accepts them.
 */
export const topicSnapshots = pgTable(
  'topic_snapshots',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    topicKey: text('topic_key').notNull(),
    reason: text('reason').notNull(),
    content: jsonb('content').$type<Record<string, unknown>>().notNull(),
    contentHash: text('content_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('topic_snapshots_project_version_unique').on(table.projectId, table.version),
    check('topic_snapshots_version_positive', sql`${table.version} > 0`),
    check('topic_snapshots_reason', sql`${table.reason} IN ('selected', 'accepted_updates')`),
    check('topic_snapshots_hash', sql`${table.contentHash} ~ '^[0-9a-f]{64}$'`),
    check('topic_snapshots_key', sql`${table.topicKey} ~ '^c-[0-9a-f-]{36}$'`),
  ],
);

export const mediaKindEnum = pgEnum('bda_media_kind', mediaKinds);

/**
 * Roadmap 097: one file from one provider (NASA, Pixabay, Commons, Pexels, own upload, …).
 * Technical facts only; rights live in asset_licenses. Never deleted: a file that must not be
 * used is blocked or rejected there, and a new SHA-256 voids clearances for the old file.
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: text('provider').notNull(),
    providerAssetId: text('provider_asset_id').notNull(),
    kind: mediaKindEnum('kind').notNull(),
    title: text('title').notNull(),
    originUrl: text('origin_url').notNull(),
    creator: text('creator'),
    mimeType: text('mime_type'),
    fileSha256: text('file_sha256'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    /** Roadmap 104: the provider's preview rendition (https, host checked at import). */
    previewUrl: text('preview_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'media_assets_preview',
      sql`${table.previewUrl} IS NULL OR (length(${table.previewUrl}) <= 2048 AND ${table.previewUrl} ~ '^https://')`,
    ),
    uniqueIndex('media_assets_provider_unique').on(table.provider, table.providerAssetId),
    index('media_assets_kind_idx').on(table.kind),
    check(
      'media_assets_bounded',
      sql`${table.provider} ~ '^[a-z][a-z0-9_]{1,39}$' AND length(btrim(${table.providerAssetId})) > 0 AND length(${table.providerAssetId}) <= 300 AND length(btrim(${table.title})) > 0 AND length(${table.title}) <= 300 AND length(${table.originUrl}) <= 2048 AND ${table.originUrl} ~ '^https?://' AND (${table.creator} IS NULL OR length(${table.creator}) <= 300)`,
    ),
    check(
      'media_assets_file',
      sql`(${table.fileSha256} IS NULL OR ${table.fileSha256} ~ '^[0-9a-f]{64}$') AND (${table.mimeType} IS NULL OR ${table.mimeType} ~ '^(image|video|audio)/[a-z0-9.+-]{1,60}$') AND (${table.sizeBytes} IS NULL OR ${table.sizeBytes} > 0)`,
    ),
    check(
      'media_assets_shape',
      sql`(${table.durationMs} IS NULL OR ${table.durationMs} > 0) AND (${table.kind} IN ('video', 'audio') OR ${table.durationMs} IS NULL) AND ((${table.width} IS NULL) = (${table.height} IS NULL)) AND (${table.width} IS NULL OR (${table.width} > 0 AND ${table.height} > 0 AND ${table.kind} <> 'audio'))`,
    ),
  ],
);

/**
 * Roadmap 097: rights decisions per asset (014 minimal record). Append only (trigger): every
 * review is a new revision, the newest counts. A `cleared` revision without license basis,
 * evidence, check date, covered use, file version or required credit cannot be stored.
 */
export const assetLicenses = pgTable(
  'asset_licenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull(),
    status: artifactRightsStatusEnum('status').notNull(),
    licenseKind: text('license_kind').notNull(),
    licenseName: text('license_name'),
    licenseVersion: text('license_version'),
    licenseUrl: text('license_url'),
    licenseText: text('license_text'),
    attributionRequired: boolean('attribution_required').default(false).notNull(),
    attribution: text('attribution'),
    conditions: text('conditions'),
    usageContexts: jsonb('usage_contexts').$type<string[]>().default([]).notNull(),
    /** The file version this decision covers (SHA-256 of the asset at review time). */
    fileSha256: text('file_sha256'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    reviewer: text('reviewer').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('asset_licenses_asset_revision_unique').on(table.assetId, table.revision),
    check('asset_licenses_revision_positive', sql`${table.revision} > 0`),
    check(
      'asset_licenses_kind',
      sql.raw(`license_kind IN (${licenseKinds.map((k) => `'${k}'`).join(', ')})`),
    ),
    check(
      'asset_licenses_contexts',
      sql.raw(
        `jsonb_typeof(usage_contexts) = 'array' AND usage_contexts <@ '${JSON.stringify(usageContexts)}'::jsonb`,
      ),
    ),
    check(
      'asset_licenses_bounded',
      sql`length(btrim(${table.reason})) > 0 AND length(${table.reason}) <= 1000 AND length(btrim(${table.reviewer})) > 0 AND length(${table.reviewer}) <= 100 AND (${table.licenseName} IS NULL OR length(${table.licenseName}) <= 200) AND (${table.licenseVersion} IS NULL OR length(${table.licenseVersion}) <= 40) AND (${table.licenseUrl} IS NULL OR (length(${table.licenseUrl}) <= 2048 AND ${table.licenseUrl} ~ '^https?://')) AND (${table.licenseText} IS NULL OR length(${table.licenseText}) <= 4000) AND (${table.attribution} IS NULL OR length(${table.attribution}) <= 500) AND (${table.conditions} IS NULL OR length(${table.conditions}) <= 1000) AND (${table.fileSha256} IS NULL OR ${table.fileSha256} ~ '^[0-9a-f]{64}$') AND (${table.expiresAt} IS NULL OR ${table.checkedAt} IS NULL OR ${table.expiresAt} > ${table.checkedAt})`,
    ),
    // Assets without documented rights stay blocked: "cleared" needs the full record.
    check(
      'asset_licenses_cleared_documented',
      sql`${table.status} <> 'cleared' OR (${table.licenseKind} <> 'unknown' AND ${table.licenseName} IS NOT NULL AND (${table.licenseUrl} IS NOT NULL OR ${table.licenseText} IS NOT NULL) AND ${table.checkedAt} IS NOT NULL AND ${table.fileSha256} IS NOT NULL AND jsonb_array_length(${table.usageContexts}) > 0 AND (NOT ${table.attributionRequired} OR ${table.attribution} IS NOT NULL))`,
    ),
  ],
);

export const scriptVersionOrigins = ['manual', 'generated', 'edited', 'regenerated'] as const;

/**
 * Roadmap 112: append-only script versions (`script.v1`) per project. Every save is a new
 * version bound to the topic snapshot it was written from; nothing is overwritten.
 */
export const scriptVersions = pgTable(
  'script_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    parentVersion: integer('parent_version'),
    origin: text('origin').notNull(),
    note: text('note').notNull().default(''),
    snapshotVersion: integer('snapshot_version').notNull(),
    content: jsonb('content').$type<Record<string, unknown>>().notNull(),
    contentHash: text('content_hash').notNull(),
    /** Roadmap 113: the LLM generation a generated version came from. */
    generationId: uuid('generation_id').references((): AnyPgColumn => llmGenerations.id, {
      onDelete: 'restrict',
    }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'script_versions_generated_traceable',
      sql`${table.origin} NOT IN ('generated', 'regenerated') OR ${table.generationId} IS NOT NULL`,
    ),
    uniqueIndex('script_versions_project_version_unique').on(table.projectId, table.version),
    check('script_versions_version_positive', sql`${table.version} > 0`),
    check(
      'script_versions_parent',
      sql`${table.parentVersion} IS NULL OR (${table.parentVersion} > 0 AND ${table.parentVersion} < ${table.version})`,
    ),
    check(
      'script_versions_origin',
      sql.raw(`origin IN (${scriptVersionOrigins.map((k) => `'${k}'`).join(', ')})`),
    ),
    check('script_versions_hash', sql`${table.contentHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'script_versions_bounded',
      sql`length(${table.note}) <= 500 AND length(btrim(${table.createdBy})) > 0 AND length(${table.createdBy}) <= 100 AND ${table.snapshotVersion} > 0`,
    ),
  ],
);

/**
 * Roadmap 113: every LLM call — prompt id/version/hash, model and reported version, input,
 * usage, estimated and actual cost, output or error. Append-only; the monthly sum feeds the
 * budget check (016).
 */
export const llmGenerations = pgTable(
  'llm_generations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').references(() => videoProjects.id, { onDelete: 'restrict' }),
    purpose: text('purpose').notNull(),
    promptId: text('prompt_id').notNull(),
    promptVersion: text('prompt_version').notNull(),
    promptHash: text('prompt_hash').notNull(),
    inputHash: text('input_hash').notNull(),
    input: jsonb('input').$type<unknown>().notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    modelVersion: text('model_version'),
    temperature: doublePrecision('temperature').notNull(),
    status: text('status').notNull(),
    errorCode: text('error_code'),
    output: text('output'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    thinkingTokens: integer('thinking_tokens').notNull().default(0),
    estimatedCostEur: numeric('estimated_cost_eur', { precision: 12, scale: 6 }).notNull(),
    costEur: numeric('cost_eur', { precision: 12, scale: 6 }).notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('llm_generations_created_idx').on(table.createdAt),
    index('llm_generations_project_idx').on(table.projectId, table.createdAt),
    check('llm_generations_status', sql`${table.status} IN ('succeeded', 'failed')`),
    check(
      'llm_generations_outcome',
      sql`(${table.status} = 'succeeded' AND ${table.output} IS NOT NULL AND ${table.errorCode} IS NULL) OR (${table.status} = 'failed' AND ${table.output} IS NULL AND ${table.errorCode} IS NOT NULL)`,
    ),
    check(
      'llm_generations_hashes',
      sql`${table.promptHash} ~ '^[0-9a-f]{64}$' AND ${table.inputHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'llm_generations_bounded',
      sql`length(${table.purpose}) BETWEEN 1 AND 60 AND length(${table.promptId}) BETWEEN 1 AND 64 AND length(${table.promptVersion}) BETWEEN 1 AND 20 AND length(${table.provider}) BETWEEN 1 AND 40 AND length(${table.model}) BETWEEN 1 AND 80 AND (${table.modelVersion} IS NULL OR length(${table.modelVersion}) <= 120) AND (${table.errorCode} IS NULL OR length(${table.errorCode}) <= 40) AND (${table.output} IS NULL OR length(${table.output}) <= 400000)`,
    ),
    check(
      'llm_generations_non_negative',
      sql`${table.inputTokens} >= 0 AND ${table.outputTokens} >= 0 AND ${table.thinkingTokens} >= 0 AND ${table.estimatedCostEur} >= 0 AND ${table.costEur} >= 0 AND ${table.durationMs} >= 0`,
    ),
  ],
);

export const outlineOrigins = ['drafted', 'generated', 'edited'] as const;

/**
 * Roadmap 114: append-only outline versions (`outline.v1`) per project, bound to a topic
 * snapshot; generated versions name their LLM generation. `checkOk` stores whether every
 * chapter had a purpose and claims of the snapshot when the version was saved.
 */
export const scriptOutlines = pgTable(
  'script_outlines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    parentVersion: integer('parent_version'),
    origin: text('origin').notNull(),
    snapshotVersion: integer('snapshot_version').notNull(),
    content: jsonb('content').$type<Record<string, unknown>>().notNull(),
    contentHash: text('content_hash').notNull(),
    checkOk: boolean('check_ok').notNull(),
    generationId: uuid('generation_id').references(() => llmGenerations.id, {
      onDelete: 'restrict',
    }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('script_outlines_project_version_unique').on(table.projectId, table.version),
    check('script_outlines_version_positive', sql`${table.version} > 0`),
    check(
      'script_outlines_parent',
      sql`${table.parentVersion} IS NULL OR (${table.parentVersion} > 0 AND ${table.parentVersion} < ${table.version})`,
    ),
    check(
      'script_outlines_origin',
      sql.raw(`origin IN (${outlineOrigins.map((k) => `'${k}'`).join(', ')})`),
    ),
    check(
      'script_outlines_generated_traceable',
      sql`${table.origin} <> 'generated' OR ${table.generationId} IS NOT NULL`,
    ),
    check('script_outlines_hash', sql`${table.contentHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'script_outlines_bounded',
      sql`${table.snapshotVersion} > 0 AND length(btrim(${table.createdBy})) > 0 AND length(${table.createdBy}) <= 100`,
    ),
  ],
);

export const factReviewDecisionValues = ['false_positive', 'will_fix', 'accepted'] as const;

/**
 * Roadmap 118: review decisions on ScriptFactCheck findings, append-only. The latest decision
 * per finding counts; an issue closes only as a false positive.
 */
export const scriptFactReviews = pgTable(
  'script_fact_reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    scriptVersion: integer('script_version').notNull(),
    findingId: text('finding_id').notNull(),
    severity: text('severity').notNull(),
    code: text('code').notNull(),
    decision: text('decision').notNull(),
    note: text('note').notNull().default(''),
    reviewer: text('reviewer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('script_fact_reviews_project_idx').on(table.projectId, table.createdAt),
    check('script_fact_reviews_finding', sql`${table.findingId} ~ '^[0-9a-f]{16}$'`),
    check(
      'script_fact_reviews_decision',
      sql.raw(`decision IN (${factReviewDecisionValues.map((k) => `'${k}'`).join(', ')})`),
    ),
    check('script_fact_reviews_severity', sql`${table.severity} IN ('issue', 'warning')`),
    check(
      'script_fact_reviews_issue_not_accepted',
      sql`NOT (${table.severity} = 'issue' AND ${table.decision} = 'accepted')`,
    ),
    check(
      'script_fact_reviews_false_positive_reason',
      sql`${table.decision} <> 'false_positive' OR length(btrim(${table.note})) >= 5`,
    ),
    check(
      'script_fact_reviews_bounded',
      sql`${table.scriptVersion} > 0 AND length(${table.code}) BETWEEN 1 AND 40 AND length(${table.note}) <= 1000 AND length(btrim(${table.reviewer})) > 0 AND length(${table.reviewer}) <= 100`,
    ),
  ],
);

/**
 * Roadmap 120: editorial approval of a script version, bound to its content hash.
 * Append-only; the newest decision counts and holds only for that exact version.
 */
export const scriptApprovals = pgTable(
  'script_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    scriptVersion: integer('script_version').notNull(),
    contentHash: text('content_hash').notNull(),
    decision: text('decision').notNull(),
    note: text('note').notNull().default(''),
    approver: text('approver').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('script_approvals_project_idx').on(table.projectId, table.createdAt),
    check('script_approvals_decision', sql`${table.decision} IN ('approved', 'revoked')`),
    check(
      'script_approvals_bounded',
      sql`${table.scriptVersion} > 0 AND ${table.contentHash} ~ '^[0-9a-f]{64}$' AND length(${table.note}) <= 1000 AND length(btrim(${table.approver})) > 0 AND length(${table.approver}) <= 100`,
    ),
    check(
      'script_approvals_revoke_reason',
      sql`${table.decision} <> 'revoked' OR length(btrim(${table.note})) >= 5`,
    ),
  ],
);

/**
 * Roadmap 120: voice, media and render work records the script fingerprint it was made
 * from. Whether it still matches is derived from the latest version, never stored.
 */
export const scriptDependencies = pgTable(
  'script_dependencies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    refId: text('ref_id').notNull(),
    scriptVersion: integer('script_version').notNull(),
    sectionIds: jsonb('section_ids').$type<string[]>().notNull().default([]),
    fingerprint: jsonb('fingerprint').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('script_dependencies_project_idx').on(table.projectId, table.createdAt),
    check('script_dependencies_kind', sql`${table.kind} IN ('voice', 'media', 'render')`),
    check(
      'script_dependencies_bounded',
      sql`${table.scriptVersion} > 0 AND length(btrim(${table.refId})) > 0 AND length(${table.refId}) <= 120 AND jsonb_typeof(${table.sectionIds}) = 'array'`,
    ),
  ],
);

/** Roadmap 124: raw bytes (preview WAV). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

/**
 * Roadmap 124: every text-to-speech call (preview now, narration in 126) with voice,
 * settings, the spoken text, audio length and cost. Append-only; its monthly sum shares the
 * one AI/TTS pot with `llm_generations` (policy 016).
 */
export const ttsGenerations = pgTable(
  'tts_generations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').references(() => videoProjects.id, { onDelete: 'restrict' }),
    purpose: text('purpose').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    modelVersion: text('model_version'),
    voiceId: text('voice_id').notNull(),
    language: text('language').notNull(),
    speed: doublePrecision('speed').notNull(),
    style: text('style'),
    text: text('text').notNull(),
    status: text('status').notNull(),
    errorCode: text('error_code'),
    audioSeconds: doublePrecision('audio_seconds').notNull().default(0),
    estimatedCostEur: numeric('estimated_cost_eur', { precision: 12, scale: 6 }).notNull(),
    costEur: numeric('cost_eur', { precision: 12, scale: 6 }).notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('tts_generations_created_idx').on(table.createdAt),
    index('tts_generations_project_idx').on(table.projectId, table.createdAt),
    check('tts_generations_status', sql`${table.status} IN ('succeeded', 'failed')`),
    check(
      'tts_generations_outcome',
      sql`(${table.status} = 'succeeded' AND ${table.errorCode} IS NULL) OR (${table.status} = 'failed' AND ${table.errorCode} IS NOT NULL)`,
    ),
    check(
      'tts_generations_bounded',
      sql`length(${table.purpose}) BETWEEN 1 AND 60 AND length(${table.provider}) BETWEEN 1 AND 40 AND length(${table.model}) BETWEEN 1 AND 80 AND length(${table.voiceId}) BETWEEN 1 AND 60 AND length(${table.language}) BETWEEN 2 AND 10 AND ${table.speed} BETWEEN 0.5 AND 2 AND (${table.style} IS NULL OR length(${table.style}) <= 400) AND length(${table.text}) BETWEEN 1 AND 5000 AND (${table.errorCode} IS NULL OR length(${table.errorCode}) <= 40) AND (${table.modelVersion} IS NULL OR length(${table.modelVersion}) <= 120)`,
    ),
    check(
      'tts_generations_non_negative',
      sql`${table.audioSeconds} >= 0 AND ${table.estimatedCostEur} >= 0 AND ${table.costEur} >= 0 AND ${table.durationMs} >= 0`,
    ),
  ],
);

/**
 * Roadmap 124: cached voice previews. One row per project and cache key (provider, model,
 * voice, language, pace, delivery, text); the audio is a short PCM16 WAV kept for listening
 * in Voice Studio only (PRIVATE_INTERNAL_TEST_ONLY), never published.
 */
export const voicePreviews = pgTable(
  'voice_previews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    cacheKey: text('cache_key').notNull(),
    generationId: uuid('generation_id')
      .notNull()
      .references(() => ttsGenerations.id, { onDelete: 'restrict' }),
    /** 125: 'script' (excerpt of the approved script) or 'pronunciation' (a test phrase). */
    purpose: text('purpose').notNull().default('script'),
    /** Null for pronunciation tests, which are not made from a script. */
    scriptVersion: integer('script_version'),
    /** What the provider was given after the pronunciation rules (125). */
    spokenText: text('spoken_text'),
    presetId: text('preset_id').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    voiceId: text('voice_id').notNull(),
    language: text('language').notNull(),
    speed: doublePrecision('speed').notNull(),
    style: text('style'),
    text: text('text').notNull(),
    audio: bytea('audio').notNull(),
    sampleRate: integer('sample_rate').notNull(),
    audioSeconds: doublePrecision('audio_seconds').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('voice_previews_key_idx').on(table.projectId, table.cacheKey),
    index('voice_previews_project_idx').on(table.projectId, table.createdAt),
    check(
      'voice_previews_bounded',
      sql`${table.cacheKey} ~ '^[0-9a-f]{64}$' AND ${table.purpose} IN ('script', 'pronunciation') AND (${table.purpose} = 'pronunciation' OR (${table.scriptVersion} IS NOT NULL AND ${table.scriptVersion} > 0)) AND (${table.spokenText} IS NULL OR length(${table.spokenText}) <= 1200) AND length(${table.presetId}) BETWEEN 1 AND 60 AND length(${table.voiceId}) BETWEEN 1 AND 60 AND length(${table.text}) BETWEEN 1 AND 400 AND octet_length(${table.audio}) BETWEEN 44 AND 4000000 AND ${table.sampleRate} BETWEEN 8000 AND 48000 AND ${table.audioSeconds} > 0 AND ${table.audioSeconds} <= 60`,
    ),
  ],
);

/**
 * Roadmap 125: per-video pronunciation overrides. Every save is a new version (append-only);
 * the latest version applies on top of the defaults in `@bluedotatlas/core/pronunciation`.
 */
export const projectPronunciations = pgTable(
  'project_pronunciations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    entries: jsonb('entries').$type<unknown[]>().notNull(),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('project_pronunciations_version_idx').on(table.projectId, table.version),
    check(
      'project_pronunciations_bounded',
      sql`${table.version} > 0 AND jsonb_typeof(${table.entries}) = 'array' AND jsonb_array_length(${table.entries}) <= 200 AND length(${table.note}) <= 500`,
    ),
  ],
);

/**
 * Roadmap 126: NarrationAudio — the audio of one narration segment, stored once per project
 * and cache key (provider, model, voice, language, pace, delivery, spoken text) and reused by
 * every later take with the same key. Append-only; never published (PRIVATE_INTERNAL_TEST_ONLY).
 */
export const narrationAudio = pgTable(
  'narration_audio',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    cacheKey: text('cache_key').notNull(),
    generationId: uuid('generation_id')
      .notNull()
      .references(() => ttsGenerations.id, { onDelete: 'restrict' }),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    voiceId: text('voice_id').notNull(),
    language: text('language').notNull(),
    speed: doublePrecision('speed').notNull(),
    style: text('style'),
    spokenText: text('spoken_text').notNull(),
    audio: bytea('audio').notNull(),
    sampleRate: integer('sample_rate').notNull(),
    audioSeconds: doublePrecision('audio_seconds').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('narration_audio_key_idx').on(table.projectId, table.cacheKey),
    check(
      'narration_audio_bounded',
      sql`${table.cacheKey} ~ '^[0-9a-f]{64}$' AND length(${table.spokenText}) BETWEEN 1 AND 2000 AND octet_length(${table.audio}) BETWEEN 44 AND 12000000 AND ${table.sampleRate} BETWEEN 8000 AND 48000 AND ${table.audioSeconds} > 0 AND ${table.audioSeconds} <= 240`,
    ),
  ],
);

export const narrationTakeStatuses = ['running', 'succeeded', 'failed'] as const;

/**
 * Roadmap 126: AudioJob ("take") — one narration run of an approved script version with one
 * voice setting. Counters and status change while it runs; its segments say which audio was
 * reused and which was generated.
 */
export const narrationTakes = pgTable(
  'narration_takes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    scriptVersion: integer('script_version').notNull(),
    contentHash: text('content_hash').notNull(),
    presetId: text('preset_id').notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    voiceId: text('voice_id').notNull(),
    language: text('language').notNull(),
    speed: doublePrecision('speed').notNull(),
    style: text('style'),
    pronunciationVersion: integer('pronunciation_version'),
    status: text('status').notNull().default('running'),
    totalSegments: integer('total_segments').notNull(),
    reusedSegments: integer('reused_segments').notNull().default(0),
    generatedSegments: integer('generated_segments').notNull().default(0),
    failedSegments: integer('failed_segments').notNull().default(0),
    estimatedCostEur: numeric('estimated_cost_eur', { precision: 12, scale: 6 }).notNull(),
    costEur: numeric('cost_eur', { precision: 12, scale: 6 }).notNull().default('0'),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('narration_takes_project_idx').on(table.projectId, table.createdAt),
    uniqueIndex('narration_takes_one_running_idx')
      .on(table.projectId)
      .where(sql`${table.status} = 'running'`),
    check('narration_takes_status', sql`${table.status} IN ('running', 'succeeded', 'failed')`),
    check(
      'narration_takes_bounded',
      sql`${table.scriptVersion} > 0 AND ${table.contentHash} ~ '^[0-9a-f]{64}$' AND ${table.totalSegments} BETWEEN 1 AND 500 AND ${table.reusedSegments} >= 0 AND ${table.generatedSegments} >= 0 AND ${table.failedSegments} >= 0 AND ${table.reusedSegments} + ${table.generatedSegments} <= ${table.totalSegments} AND ${table.estimatedCostEur} >= 0 AND ${table.costEur} >= 0 AND (${table.errorCode} IS NULL OR length(${table.errorCode}) <= 40)`,
    ),
  ],
);

export const narrationSegmentStatuses = ['pending', 'reused', 'generated', 'failed'] as const;

export const narrationTakeSegments = pgTable(
  'narration_take_segments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    takeId: uuid('take_id')
      .notNull()
      .references(() => narrationTakes.id, { onDelete: 'restrict' }),
    sectionId: text('section_id').notNull(),
    segmentId: text('segment_id').notNull(),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    spokenText: text('spoken_text').notNull(),
    cacheKey: text('cache_key').notNull(),
    status: text('status').notNull().default('pending'),
    audioId: uuid('audio_id').references(() => narrationAudio.id, { onDelete: 'restrict' }),
    errorCode: text('error_code'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('narration_take_segments_position_idx').on(table.takeId, table.position),
    check(
      'narration_take_segments_status',
      sql`${table.status} IN ('pending', 'reused', 'generated', 'failed')`,
    ),
    check(
      'narration_take_segments_audio',
      sql`(${table.status} IN ('reused', 'generated')) = (${table.audioId} IS NOT NULL)`,
    ),
    check(
      'narration_take_segments_bounded',
      sql`${table.position} >= 0 AND ${table.cacheKey} ~ '^[0-9a-f]{64}$' AND length(${table.text}) BETWEEN 1 AND 600 AND length(${table.spokenText}) BETWEEN 1 AND 2000 AND (${table.errorCode} IS NULL OR length(${table.errorCode}) <= 40)`,
    ),
  ],
);

/**
 * Roadmap 127: audio QA report of a narration take (loudness, clipping, clicks, pauses,
 * sample rates, normalisation gain per segment). Append-only; the latest report of a take
 * decides which segments are flagged before render.
 */
export const audioQaReports = pgTable(
  'audio_qa_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    takeId: uuid('take_id')
      .notNull()
      .references(() => narrationTakes.id, { onDelete: 'restrict' }),
    version: text('version').notNull(),
    report: jsonb('report').$type<Record<string, unknown>>().notNull(),
    issues: integer('issues').notNull(),
    warnings: integer('warnings').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audio_qa_reports_take_idx').on(table.takeId, table.createdAt),
    check(
      'audio_qa_reports_bounded',
      sql`${table.issues} >= 0 AND ${table.warnings} >= 0 AND length(${table.version}) BETWEEN 1 AND 40 AND jsonb_typeof(${table.report}) = 'object'`,
    ),
  ],
);

/**
 * Roadmap 129: VoiceApproval (append-only, versioned per project). The latest record decides:
 * an approval names the take that is the film's narration, with the timing it was approved
 * with and the TimelineUpdate against the previous approval; a revocation withdraws it.
 */
export const voiceApprovals = pgTable(
  'voice_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    takeId: uuid('take_id')
      .notNull()
      .references(() => narrationTakes.id, { onDelete: 'restrict' }),
    decision: text('decision').notNull(),
    scriptVersion: integer('script_version').notNull(),
    timingVersion: text('timing_version').notNull(),
    timingHash: text('timing_hash').notNull(),
    durationSeconds: doublePrecision('duration_seconds').notNull(),
    timeline: jsonb('timeline').$type<Record<string, unknown>>().notNull(),
    timelineUpdate: jsonb('timeline_update').$type<Record<string, unknown>>(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('voice_approvals_project_version_idx').on(table.projectId, table.version),
    check(
      'voice_approvals_bounded',
      sql`${table.decision} IS NOT NULL AND ${table.decision} IN ('approved', 'revoked') AND ${table.version} >= 1 AND ${table.scriptVersion} >= 1 AND ${table.timingHash} ~ '^[0-9a-f]{64}$' AND length(${table.timingVersion}) BETWEEN 1 AND 40 AND ${table.durationSeconds} >= 0 AND jsonb_typeof(${table.timeline}) = 'object' AND (${table.note} IS NULL OR length(${table.note}) <= 500)`,
    ),
  ],
);

/**
 * Roadmap 103 (DEC-153): own uploads. A row is written when the bytes are in quarantine
 * (temp/quarantine/<id>.bin); the media worker moves it to `accepted` (file published into
 * uploads/library and registered as media asset, rights unreviewed) or `rejected` (reasons).
 * Only `quarantined` rows may change, and only to a final state (trigger).
 */
export const mediaUploads = pgTable(
  'media_uploads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    status: text('status').notNull().default('quarantined'),
    displayName: text('display_name').notNull(),
    declaredMime: text('declared_mime').notNull(),
    format: text('format').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: text('sha256').notNull(),
    quarantineKey: text('quarantine_key').notNull(),
    libraryKey: text('library_key'),
    assetId: uuid('asset_id').references(() => mediaAssets.id, { onDelete: 'restrict' }),
    problems: jsonb('problems').$type<string[]>().default([]).notNull(),
    probe: jsonb('probe'),
    attempts: integer('attempts').default(0).notNull(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lockedBy: text('locked_by'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('media_uploads_quarantine_key_idx').on(table.quarantineKey),
    index('media_uploads_status_idx').on(table.status, table.uploadedAt),
    check(
      'media_uploads_bounded',
      sql`${table.status} IN ('quarantined', 'accepted', 'rejected') AND ${table.format} IN ('jpeg', 'png', 'webp', 'mp4', 'mov', 'webm', 'wav', 'mp3') AND length(btrim(${table.displayName})) > 0 AND length(${table.displayName}) <= 120 AND length(${table.declaredMime}) <= 100 AND ${table.sizeBytes} > 0 AND ${table.sha256} ~ '^[0-9a-f]{64}$' AND ${table.quarantineKey} ~ '^temp/quarantine/[0-9a-f-]{36}[.]bin$' AND jsonb_typeof(${table.problems}) = 'array' AND ${table.attempts} >= 0`,
    ),
    check(
      'media_uploads_outcome',
      sql`(${table.status} = 'quarantined' AND ${table.processedAt} IS NULL AND ${table.assetId} IS NULL AND ${table.libraryKey} IS NULL) OR (${table.status} = 'accepted' AND ${table.processedAt} IS NOT NULL AND ${table.assetId} IS NOT NULL AND ${table.libraryKey} ~ '^uploads/library/[0-9a-f]{64}[.][a-z0-9]{3,4}$' AND jsonb_array_length(${table.problems}) = 0) OR (${table.status} = 'rejected' AND ${table.processedAt} IS NOT NULL AND ${table.assetId} IS NULL AND jsonb_array_length(${table.problems}) > 0)`,
    ),
  ],
);

/**
 * Roadmap 104: a project's decision on a library asset (studio step 4). Editorial only: the
 * rights gate (097) is not touched. Removing deletes the row; every change is audited.
 */
export const projectMedia = pgTable(
  'project_media',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    decision: text('decision').notNull(),
    note: text('note'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.assetId] }),
    index('project_media_asset_idx').on(table.assetId),
    check(
      'project_media_bounded',
      sql`${table.decision} IN ('approved', 'rejected') AND (${table.note} IS NULL OR (length(btrim(${table.note})) > 0 AND length(${table.note}) <= 500))`,
    ),
  ],
);

/**
 * Roadmap 105: one cache entry per provider asset. `media-fetch` downloads into temp/fetch
 * (status downloaded), the media worker checks and publishes cache/media/<sha>.<ext> (ready).
 * Missing files go back to requested; unreferenced files expire.
 */
export const mediaCache = pgTable(
  'media_cache',
  {
    assetId: uuid('asset_id')
      .primaryKey()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('requested'),
    renditionId: text('rendition_id'),
    fetchKey: text('fetch_key'),
    cacheKey: text('cache_key'),
    format: text('format'),
    sha256: text('sha256'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    reason: text('reason'),
    attempts: integer('attempts').default(0).notNull(),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lockedBy: text('locked_by'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    reuseCount: integer('reuse_count').default(0).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('media_cache_status_idx').on(table.status, table.nextAttemptAt),
    index('media_cache_sha_idx').on(table.sha256),
    check(
      'media_cache_bounded',
      sql`${table.status} IN ('requested', 'downloaded', 'ready', 'failed', 'expired') AND ${table.attempts} >= 0 AND ${table.reuseCount} >= 0 AND (${table.format} IS NULL OR ${table.format} IN ('jpeg', 'png', 'webp', 'mp4', 'mov', 'webm', 'wav', 'mp3')) AND (${table.sha256} IS NULL OR ${table.sha256} ~ '^[0-9a-f]{64}$') AND (${table.sizeBytes} IS NULL OR (${table.sizeBytes} > 0 AND ${table.sizeBytes} <= 524288000)) AND (${table.fetchKey} IS NULL OR ${table.fetchKey} ~ '^temp/fetch/[0-9a-f-]{36}[.]bin$') AND (${table.cacheKey} IS NULL OR ${table.cacheKey} ~ '^cache/media/[0-9a-f]{64}[.](jpg|png|webp|mp4|mov|webm|wav|mp3)$') AND (${table.renditionId} IS NULL OR length(${table.renditionId}) <= 200) AND (${table.reason} IS NULL OR ${table.reason} ~ '^[a-z_]{1,40}$')`,
    ),
    check(
      'media_cache_state',
      sql`(${table.status} <> 'downloaded' OR (${table.fetchKey} IS NOT NULL AND ${table.sha256} IS NOT NULL AND ${table.sizeBytes} IS NOT NULL AND ${table.format} IS NOT NULL)) AND (${table.status} <> 'ready' OR (${table.cacheKey} IS NOT NULL AND ${table.sha256} IS NOT NULL AND ${table.sizeBytes} IS NOT NULL AND ${table.format} IS NOT NULL AND ${table.readyAt} IS NOT NULL)) AND (${table.status} <> 'failed' OR ${table.reason} IS NOT NULL)`,
    ),
  ],
);

/**
 * Roadmap 106: rights confirmations per project and asset. Append only (trigger): every
 * decision is a new revision with a snapshot of the license record and file version it was
 * made on; the newest counts. "approved" needs the film gate to pass at that moment.
 */
export const projectMediaRights = pgTable(
  'project_media_rights',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull(),
    status: text('status').notNull(),
    reason: text('reason').notNull(),
    licenseId: uuid('license_id').references(() => assetLicenses.id, { onDelete: 'restrict' }),
    fileSha256: text('file_sha256'),
    creditRequired: boolean('credit_required').default(false).notNull(),
    credit: text('credit'),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    reviewer: text('reviewer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('project_media_rights_revision_unique').on(
      table.projectId,
      table.assetId,
      table.revision,
    ),
    check(
      'project_media_rights_bounded',
      sql`${table.revision} > 0 AND ${table.status} IN ('approved', 'pending', 'blocked') AND length(btrim(${table.reason})) >= 3 AND length(${table.reason}) <= 1000 AND (${table.fileSha256} IS NULL OR ${table.fileSha256} ~ '^[0-9a-f]{64}$') AND (${table.credit} IS NULL OR length(${table.credit}) <= 500) AND jsonb_typeof(${table.snapshot}) = 'object' AND length(${table.reviewer}) BETWEEN 1 AND 100`,
    ),
    // An approval is always tied to a license record, a file version and, if needed, a credit.
    check(
      'project_media_rights_approved',
      sql`${table.status} <> 'approved' OR (${table.licenseId} IS NOT NULL AND ${table.fileSha256} IS NOT NULL AND (NOT ${table.creditRequired} OR ${table.credit} IS NOT NULL))`,
    ),
  ],
);

/**
 * Roadmap 107 (DEC-157): the first media search of a project (InitialSearchJob). Each run is
 * the next version per project, bound to the topic snapshot version it was planned from;
 * plan, provider outcomes and ranked results are kept unchanged (append-only triggers).
 */
export const mediaSearchRuns = pgTable(
  'media_search_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    topicKey: text('topic_key').notNull(),
    snapshotVersion: integer('snapshot_version').notNull(),
    plan: jsonb('plan').$type<Record<string, unknown>>().notNull(),
    planHash: text('plan_hash').notNull(),
    outcomes: jsonb('outcomes').$type<unknown[]>().notNull(),
    resultCount: integer('result_count').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('media_search_runs_version_unique').on(table.projectId, table.version),
    check(
      'media_search_runs_bounded',
      sql`${table.version} > 0 AND ${table.snapshotVersion} > 0 AND length(${table.topicKey}) BETWEEN 1 AND 200 AND ${table.planHash} ~ '^[0-9a-f]{64}$' AND jsonb_typeof(${table.plan}) = 'object' AND jsonb_typeof(${table.outcomes}) = 'array' AND ${table.resultCount} BETWEEN 0 AND 40`,
    ),
  ],
);

export const mediaSearchResults = pgTable(
  'media_search_results',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => mediaSearchRuns.id, { onDelete: 'restrict' }),
    rank: integer('rank').notNull(),
    provider: text('provider').notNull(),
    providerAssetId: text('provider_asset_id').notNull(),
    kind: mediaKindEnum('kind').notNull(),
    title: text('title').notNull(),
    score: integer('score').notNull(),
    reasons: jsonb('reasons').$type<string[]>().notNull(),
    queryIds: jsonb('query_ids').$type<string[]>().notNull(),
    candidate: jsonb('candidate').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.rank] }),
    uniqueIndex('media_search_results_item_unique').on(
      table.runId,
      table.provider,
      table.providerAssetId,
    ),
    check(
      'media_search_results_bounded',
      sql`${table.rank} BETWEEN 1 AND 40 AND ${table.score} BETWEEN 0 AND 100 AND length(${table.provider}) BETWEEN 2 AND 40 AND length(${table.providerAssetId}) BETWEEN 1 AND 300 AND length(${table.title}) BETWEEN 1 AND 300 AND jsonb_typeof(${table.reasons}) = 'array' AND jsonb_typeof(${table.queryIds}) = 'array' AND jsonb_typeof(${table.candidate}) = 'object'`,
    ),
  ],
);

/**
 * Roadmap 108 (DEC-158): the scene-specific second media search (SceneMediaSearchJob). Each
 * run is the next version per project, bound to the approved script version and its content
 * hash; coverage per scene, provider outcomes and proposals stay unchanged (append-only).
 */
export const sceneMediaSearches = pgTable(
  'scene_media_searches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    scriptVersion: integer('script_version').notNull(),
    scriptHash: text('script_hash').notNull(),
    plan: jsonb('plan').$type<Record<string, unknown>>().notNull(),
    outcomes: jsonb('outcomes').$type<unknown[]>().notNull(),
    gapScenes: integer('gap_scenes').notNull(),
    proposalCount: integer('proposal_count').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('scene_media_searches_version_unique').on(table.projectId, table.version),
    check(
      'scene_media_searches_bounded',
      sql`${table.version} > 0 AND ${table.scriptVersion} > 0 AND ${table.scriptHash} ~ '^[0-9a-f]{64}$' AND jsonb_typeof(${table.plan}) = 'object' AND jsonb_typeof(${table.outcomes}) = 'array' AND ${table.gapScenes} >= 0 AND ${table.proposalCount} BETWEEN 0 AND 400`,
    ),
  ],
);

export const sceneMediaProposals = pgTable(
  'scene_media_proposals',
  {
    searchId: uuid('search_id')
      .notNull()
      .references(() => sceneMediaSearches.id, { onDelete: 'restrict' }),
    segmentId: text('segment_id').notNull(),
    rank: integer('rank').notNull(),
    provider: text('provider').notNull(),
    providerAssetId: text('provider_asset_id').notNull(),
    kind: mediaKindEnum('kind').notNull(),
    title: text('title').notNull(),
    score: integer('score').notNull(),
    reasons: jsonb('reasons').$type<string[]>().notNull(),
    queryIds: jsonb('query_ids').$type<string[]>().notNull(),
    candidate: jsonb('candidate').$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.searchId, table.segmentId, table.rank] }),
    check(
      'scene_media_proposals_bounded',
      sql`length(${table.segmentId}) BETWEEN 1 AND 80 AND ${table.rank} BETWEEN 1 AND 8 AND ${table.score} BETWEEN 0 AND 100 AND length(${table.provider}) BETWEEN 2 AND 40 AND length(${table.providerAssetId}) BETWEEN 1 AND 300 AND length(${table.title}) BETWEEN 1 AND 300 AND jsonb_typeof(${table.reasons}) = 'array' AND jsonb_typeof(${table.queryIds}) = 'array' AND jsonb_typeof(${table.candidate}) = 'object'`,
    ),
  ],
);

/**
 * Roadmap 109 (DEC-159): deliberate fallbacks for scenes with too little footage. Append-only;
 * the newest revision per scene applies, and only for the motif (subject) it was written for.
 */
export const mediaCoverageFallbacks = pgTable(
  'media_coverage_fallbacks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    segmentId: text('segment_id').notNull(),
    revision: integer('revision').notNull(),
    subject: text('subject').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    scriptVersion: integer('script_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('media_coverage_fallbacks_revision_unique').on(
      table.projectId,
      table.segmentId,
      table.revision,
    ),
    check(
      'media_coverage_fallbacks_bounded',
      sql`length(${table.segmentId}) BETWEEN 1 AND 64 AND ${table.revision} > 0 AND length(${table.subject}) BETWEEN 1 AND 500 AND ${table.kind} IN ('variant', 'generated_graphic', 'repeat_clip', 'longer_shots', 'continue_clip', 'withdrawn') AND length(${table.reason}) BETWEEN 10 AND 500 AND ${table.scriptVersion} > 0`,
    ),
  ],
);

/**
 * Roadmap 110 (DEC-160): media selection per scene (MediaSelectionVersion). Every change by the
 * editor or the automatic preselection is a new full snapshot; rows are append-only.
 */
export const mediaSelectionVersions = pgTable(
  'media_selection_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    scriptVersion: integer('script_version').notNull(),
    scriptHash: text('script_hash').notNull(),
    origin: text('origin').notNull(),
    changed: jsonb('changed').$type<string[]>().notNull(),
    selection: jsonb('selection').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('media_selection_versions_unique').on(table.projectId, table.version),
    check(
      'media_selection_versions_bounded',
      sql`${table.version} > 0 AND ${table.scriptVersion} > 0 AND ${table.scriptHash} ~ '^[0-9a-f]{64}$' AND ${table.origin} IN ('auto', 'manual') AND jsonb_typeof(${table.changed}) = 'array' AND jsonb_typeof(${table.selection}) = 'object'`,
    ),
  ],
);

/** Roadmap 130 (DEC-161): append-only lifecycle moves of a project; the last one is the stage. */
export const projectLifecycleEvents = pgTable(
  'project_lifecycle_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    seq: integer('seq').notNull(),
    fromStage: text('from_stage').notNull(),
    toStage: text('to_stage').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason'),
    facts: jsonb('facts').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('project_lifecycle_events_unique').on(table.projectId, table.seq),
    check(
      'project_lifecycle_events_bounded',
      sql`${table.seq} > 0 AND ${table.fromStage} ~ '^[a-z_]{1,32}$' AND ${table.toStage} ~ '^[a-z_]{1,32}$' AND ${table.kind} IN ('forward', 'back', 'retry', 'archive') AND (${table.reason} IS NULL OR char_length(${table.reason}) BETWEEN 1 AND 500) AND jsonb_typeof(${table.facts}) = 'object'`,
    ),
  ],
);

/** Roadmap 131 (DEC-162): append-only revisions of a project's "New Video" basics. */
export const projectBriefs = pgTable(
  'project_briefs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull(),
    language: text('language').notNull(),
    targetMinutes: integer('target_minutes'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('project_briefs_unique').on(table.projectId, table.revision),
    check(
      'project_briefs_bounded',
      sql`${table.revision} > 0 AND ${table.language} IN ('en', 'de', 'fr', 'es', 'it', 'pt', 'nl') AND (${table.targetMinutes} IS NULL OR ${table.targetMinutes} BETWEEN 1 AND 60) AND (${table.note} IS NULL OR char_length(${table.note}) BETWEEN 1 AND 2000)`,
    ),
  ],
);

/**
 * Roadmap 132 (DEC-163): every configuration change of a shared news source is a revision
 * (written by a trigger on news_sources, so no code path can skip it). Fetch status columns
 * (ETag, lease, failures, last success) are not configuration and never create a revision.
 */
export const newsSourceRevisions = pgTable(
  'news_source_revisions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => newsSources.id, { onDelete: 'restrict' }),
    revision: integer('revision').notNull(),
    change: text('change').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('news_source_revisions_unique').on(table.sourceId, table.revision),
    check(
      'news_source_revisions_bounded',
      sql`${table.revision} > 0 AND ${table.change} IN ('created', 'changed', 'deleted') AND jsonb_typeof(${table.config}) = 'object'`,
    ),
  ],
);

/** Roadmap 132 (DEC-163): the active source register frozen with each topic snapshot. */
export const topicSnapshotSources = pgTable(
  'topic_snapshot_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    snapshotVersion: integer('snapshot_version').notNull(),
    registerHash: text('register_hash').notNull(),
    sources: jsonb('sources').$type<unknown[]>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('topic_snapshot_sources_unique').on(table.projectId, table.snapshotVersion),
    check(
      'topic_snapshot_sources_bounded',
      sql`${table.snapshotVersion} > 0 AND ${table.registerHash} ~ '^[0-9a-f]{64}$' AND jsonb_typeof(${table.sources}) = 'array'`,
    ),
  ],
);

/**
 * Roadmap 134 (DEC-165): attempts of the media workflow orchestrator. Each automatic media job
 * (initial search, scene search, preselection) is recorded with the input fingerprint it ran
 * for; a fingerprint is never run twice automatically. Append-only.
 */
export const mediaWorkflowRuns = pgTable(
  'media_workflow_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    seq: integer('seq').notNull(),
    job: text('job').notNull(),
    fingerprint: text('fingerprint').notNull(),
    outcome: text('outcome').notNull(),
    detail: text('detail'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('media_workflow_runs_unique').on(table.projectId, table.seq),
    index('media_workflow_runs_job_idx').on(table.projectId, table.job, table.fingerprint),
    check(
      'media_workflow_runs_bounded',
      sql`${table.seq} > 0 AND ${table.job} IN ('initial_search', 'scene_search', 'preselection') AND length(${table.fingerprint}) BETWEEN 1 AND 300 AND ${table.outcome} IN ('created', 'unchanged', 'failed') AND (${table.detail} IS NULL OR length(${table.detail}) BETWEEN 1 AND 300)`,
    ),
  ],
);

/**
 * Roadmap 135 (DEC-166): scene plans of the SceneDirectorJob. Each version is the whole plan
 * for one approved script and one approved narration timing; append-only.
 */
export const scenePlans = pgTable(
  'scene_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    scriptVersion: integer('script_version').notNull(),
    scriptHash: text('script_hash').notNull(),
    takeId: uuid('take_id'),
    timingHash: text('timing_hash'),
    plan: jsonb('plan').$type<Record<string, unknown>>().notNull(),
    planHash: text('plan_hash').notNull(),
    ready: boolean('ready').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('scene_plans_unique').on(table.projectId, table.version),
    check(
      'scene_plans_bounded',
      sql`${table.version} > 0 AND ${table.scriptVersion} > 0 AND ${table.scriptHash} ~ '^[0-9a-f]{64}$' AND ${table.planHash} ~ '^[0-9a-f]{64}$' AND (${table.timingHash} IS NULL OR ${table.timingHash} ~ '^[0-9a-f]{64}$') AND jsonb_typeof(${table.plan}) = 'object'`,
    ),
  ],
);

/** Roadmap 137 (DEC-168): append-only log of a studio render job. */
export const renderJobEvents = pgTable(
  'render_job_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => renderJobs.id, { onDelete: 'restrict' }),
    seq: integer('seq').notNull(),
    event: text('event').notNull(),
    message: text('message').notNull(),
    progressPct: integer('progress_pct'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('render_job_events_unique').on(table.jobId, table.seq),
    check(
      'render_job_events_bounded',
      sql`${table.seq} > 0 AND ${table.event} IN ('queued', 'started', 'progress', 'cancel_requested', 'cancelled', 'failed', 'succeeded', 'retry') AND length(${table.message}) BETWEEN 1 AND 500 AND (${table.progressPct} IS NULL OR ${table.progressPct} BETWEEN 0 AND 100)`,
    ),
  ],
);

/**
 * Roadmap 141 (DEC-188): thumbnail of a rendered film (JPEG, 1280×720, ≤ 2 MB) made in the
 * publish step from a frame of the film and the approved thumbnail template (DEC-017).
 * Append-only: a new picture is a new row.
 */
export const publishThumbnails = pgTable(
  'publish_thumbnails',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    renderJobId: uuid('render_job_id')
      .notNull()
      .references(() => renderJobs.id, { onDelete: 'restrict' }),
    jpeg: bytea('jpeg').notNull(),
    sha256: text('sha256').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('publish_thumbnails_project_idx').on(table.projectId, table.createdAt),
    check(
      'publish_thumbnails_bounded',
      sql`${table.sha256} ~ '^[0-9a-f]{64}$' AND octet_length(${table.jpeg}) BETWEEN 1000 AND 2097152 AND ${table.width} = 1280 AND ${table.height} = 720`,
    ),
  ],
);

/**
 * Roadmap 141 (DEC-188): versioned publish package of a rendered film: title, description,
 * tags and the parts it was composed from. Append-only; the newest version counts. `approved`
 * marks the version the editor released for the upload (140); a later edit is a new draft.
 */
export const publishPackages = pgTable(
  'publish_packages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    renderJobId: uuid('render_job_id')
      .notNull()
      .references(() => renderJobs.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    tags: jsonb('tags').$type<string[]>().notNull(),
    parts: jsonb('parts').$type<Record<string, unknown>>().notNull(),
    thumbnailId: uuid('thumbnail_id').references(() => publishThumbnails.id, {
      onDelete: 'restrict',
    }),
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('publish_packages_unique').on(table.projectId, table.version),
    check(
      'publish_packages_bounded',
      sql`${table.version} > 0 AND length(btrim(${table.title})) BETWEEN 1 AND 100 AND octet_length(${table.description}) <= 5000 AND jsonb_typeof(${table.tags}) = 'array' AND jsonb_typeof(${table.parts}) = 'object' AND ${table.status} IN ('draft', 'approved') AND (${table.status} = 'draft' OR ${table.thumbnailId} IS NOT NULL)`,
    ),
  ],
);

/**
 * Roadmap 140 (DEC-189): the one YouTube channel the studio uploads to. The OAuth refresh
 * token is stored only encrypted (AES-256-GCM, key outside the database in the private
 * YouTube env file). A disconnect marks the row revoked; a new connect is a new row.
 */
export const youtubeConnections = pgTable(
  'youtube_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    channelId: text('channel_id').notNull(),
    channelTitle: text('channel_title').notNull(),
    tokenCipher: bytea('token_cipher').notNull(),
    tokenIv: bytea('token_iv').notNull(),
    tokenTag: bytea('token_tag').notNull(),
    scope: text('scope').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    // NULLs are distinct in a unique index, so the index is on a constant: one active row.
    uniqueIndex('youtube_connections_one_active')
      .on(sql`(true)`)
      .where(sql`${table.revokedAt} IS NULL`),
    check(
      'youtube_connections_bounded',
      sql`length(${table.channelId}) BETWEEN 1 AND 64 AND length(${table.channelTitle}) BETWEEN 1 AND 200 AND octet_length(${table.tokenIv}) = 12 AND octet_length(${table.tokenTag}) = 16 AND octet_length(${table.tokenCipher}) BETWEEN 1 AND 4096`,
    ),
  ],
);

/**
 * Roadmap 140 (DEC-189): private YouTube upload of an approved publish package, started only
 * by the editor's click. The uploader worker leases one at a time and resumes an interrupted
 * upload through the stored resumable session. Never sets a video public.
 */
export const youtubeUploads = pgTable(
  'youtube_uploads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => videoProjects.id, { onDelete: 'restrict' }),
    packageId: uuid('package_id')
      .notNull()
      .references(() => publishPackages.id, { onDelete: 'restrict' }),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => youtubeConnections.id, { onDelete: 'restrict' }),
    status: text('status').notNull(),
    attempt: integer('attempt').default(0).notNull(),
    leaseToken: uuid('lease_token'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    sessionUrl: text('session_url'),
    bytesSent: bigint('bytes_sent', { mode: 'number' }).default(0).notNull(),
    bytesTotal: bigint('bytes_total', { mode: 'number' }),
    youtubeVideoId: text('youtube_video_id'),
    thumbnailSet: boolean('thumbnail_set'),
    note: text('note'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('youtube_uploads_one_open')
      .on(table.packageId)
      .where(sql`${table.status} IN ('queued', 'uploading', 'uploaded')`),
    index('youtube_uploads_dispatch_idx').on(table.status, table.availableAt),
    check(
      'youtube_uploads_bounded',
      sql`${table.status} IN ('queued', 'uploading', 'uploaded', 'failed', 'cancelled') AND ${table.attempt} BETWEEN 0 AND 10 AND ${table.bytesSent} >= 0 AND (${table.status} <> 'uploaded' OR ${table.youtubeVideoId} ~ '^[A-Za-z0-9_-]{6,20}$') AND (${table.sessionUrl} IS NULL OR ${table.sessionUrl} LIKE 'https://www.googleapis.com/upload/youtube/v3/videos?%') AND (${table.errorMessage} IS NULL OR length(${table.errorMessage}) <= 500)`,
    ),
  ],
);
