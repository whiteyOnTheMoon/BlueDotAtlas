/** Narrow, server-only API imports. Do not import migration scripts into Next.js route bundles. */
export { openDatabase } from './client.js';
export {
  createProject,
  getProject,
  renameProject,
  archiveProject,
  ProjectNotFound,
  ProjectConflict,
} from './project-service.js';
export {
  listProjects,
  listVideos,
  getVideo,
  listRenderJobs,
  getRenderJob,
  listMediaArtifacts,
  getMediaArtifact,
} from './api-read-service.js';
export { hasAdminSession } from './auth-service.js';
export { readWizard, changeWizardStep } from './step-progress-service.js';
export {
  ApiValidationError,
  parseApiUuid,
  parseApiListQuery,
  parseApiCreateProject,
  parseApiProjectPatch,
  parseApiWizardStep,
  parseApiWizardChange,
} from '@bluedotatlas/core';
export type { ApiCollection, ApiListQuery, ApiWizardChange } from '@bluedotatlas/core';
export { listDashboard } from './dashboard-service.js';
export type { DashboardCard } from './dashboard-service.js';
export {
  createSource,
  deleteSource,
  getSource,
  listSources,
  recordSourceSuccess,
  setSourceActive,
  SourceRefused,
  updateSource,
} from './source-service.js';
export { SourceValidationError } from '@bluedotatlas/core';
export type { SourceDto } from '@bluedotatlas/core';
export { sourceHealth } from './ingestion-service.js';
export type { FetchRunDto, SourceHealthRow } from './ingestion-service.js';
export { getNewsItem, listNewsItems } from './news-item-service.js';
export type { NewsItemDto } from './news-item-service.js';
export {
  getTopicCluster,
  getTopicClusterByKey,
  listTopicClusters,
} from './topic-cluster-service.js';
export type { TopicClusterDto } from './topic-cluster-service.js';
export {
  acceptTopicUpdates,
  getTopicSnapshot,
  getTopicSnapshots,
  liveTopicState,
  NoProjectTopic,
} from './topic-snapshot-service.js';
export type {
  LiveTopicState,
  SnapshotSummary,
  TopicSnapshotDto,
} from './topic-snapshot-service.js';
export {
  getProjectTopic,
  ProjectTopicLocked,
  selectProjectTopic,
  TopicNotFound,
} from './project-topic-service.js';
export type { ProjectTopicDto } from './project-topic-service.js';
export {
  addEvidence,
  ClaimNotFound,
  ClaimReferenceError,
  ClaimRuleError,
  createClaim,
  getClaim,
  listClaims,
  updateClaim,
  withdrawEvidence,
} from './claim-service.js';
export type { ClaimDto, EvidenceDto } from './claim-service.js';
export {
  assetRightsGate,
  createMediaAsset,
  findLibraryAssets,
  getAssetLicenses,
  getMediaAsset,
  listMediaAssets,
  MediaAssetDuplicate,
  MediaAssetNoFileHash,
  MediaAssetNotFound,
  recordAssetLicense,
  updateMediaAsset,
} from './media-asset-service.js';
export type { AssetLicenseDto, MediaAssetDto, MediaAssetQuery } from './media-asset-service.js';
export {
  getScriptVersion,
  listScriptVersions,
  saveScriptVersion,
  scriptHash,
  ScriptGenerationMissing,
  ScriptInvalid,
  ScriptSnapshotMismatch,
  ScriptApprovalViolation,
  ScriptVersionConflict,
} from './script-service.js';
export type { ScriptOrigin, ScriptVersionDto, ScriptVersionSummary } from './script-service.js';
export {
  getLlmGeneration,
  listLlmGenerations,
  llmGenerationStore,
} from './llm-generation-service.js';
export type { LlmGenerationDto, LlmGenerationInput } from './llm-generation-service.js';
export {
  draftOutline,
  getOutline,
  latestSnapshotForOutline,
  listOutlineVersions,
  OutlineGenerationMissing,
  OutlineInvalid,
  OutlineNoSnapshot,
  OutlineSnapshotMismatch,
  OutlineVersionConflict,
  saveOutline,
  snapshotBrief,
} from './outline-service.js';
export type { OutlineOrigin, OutlineVersionDto } from './outline-service.js';
export { FactReviewInvalid, listFactReviews, recordFactReview } from './fact-review-service.js';
export {
  listScriptApprovals,
  listScriptDependencies,
  recordScriptApproval,
  recordScriptDependency,
  ScriptApprovalInvalid,
  ScriptApprovalNotReady,
  scriptApprovalState,
} from './script-approval-service.js';
export {
  findVoicePreview,
  listVoicePreviews,
  monthAiSpendEur,
  saveVoicePreview,
  ttsGenerationStore,
  voicePreviewAudio,
  voicePreviewKey,
} from './voice-preview-service.js';
export type { TtsGenerationInput, VoicePreviewDto } from './voice-preview-service.js';
export {
  getPronunciations,
  PronunciationVersionConflict,
  savePronunciations,
} from './pronunciation-service.js';
export type { PronunciationVersionDto } from './pronunciation-service.js';
export {
  completeNarrationSegment,
  createNarrationTake,
  existingNarrationKeys,
  failNarrationTake,
  finishNarrationTake,
  getNarrationTake,
  latestAudioQaReport,
  listNarrationTakes,
  narrationAudioBytes,
  narrationAudioId,
  narrationTakeAudio,
  NarrationTakeRunning,
  nextNarrationSegments,
  recordAudioQaReport,
  resumeNarrationTake,
  runningNarrationTake,
} from './narration-service.js';
export type {
  NarrationSegmentDto,
  NarrationTakeDto,
  NarrationTakeSettings,
} from './narration-service.js';
export {
  approvedNarration,
  listVoiceApprovals,
  recordVoiceApproval,
  VoiceApprovalConflict,
  voiceApprovalState,
} from './voice-approval-service.js';
export type { VoiceApprovalDto, VoiceApprovalState } from './voice-approval-service.js';
export {
  acceptMediaUpload,
  assetWithSha,
  claimQuarantinedUpload,
  getMediaUpload,
  listMediaUploads,
  mediaUploadUsage,
  quarantineKeyFor,
  quarantineKeyInUse,
  recordQuarantinedUpload,
  rejectMediaUpload,
} from './media-upload-service.js';
export type { MediaUploadDto } from './media-upload-service.js';
export {
  decideProjectMedia,
  libraryFileForAsset,
  listProjectMedia,
  ProjectMediaLocked,
} from './project-media-service.js';
export type { ProjectMediaItemDto } from './project-media-service.js';
export {
  cacheEntriesToVerify,
  cacheKeyInUse,
  claimCacheCheck,
  claimCacheFetch,
  expireUnreferencedCache,
  getMediaCache,
  listMediaCache,
  markCacheMissing,
  markCacheVerified,
  readyCacheFileWithSha,
  recordCacheDownloaded,
  recordCacheFailure,
  recordCacheReady,
  requestMediaCache,
  touchMediaCache,
} from './media-cache-service.js';
export type { ClaimedCacheEntry, MediaCacheDto } from './media-cache-service.js';
export {
  listProjectMediaRights,
  projectMediaRightsHistory,
  recordProjectMediaRights,
  renderableProjectMedia,
  ProjectMediaNotApproved,
  ProjectRightsNotApprovable,
} from './project-rights-service.js';
export type { ProjectRightsItemDto, ProjectRightsRecordDto } from './project-rights-service.js';
export {
  getMediaSearch,
  initialSearchSource,
  MediaSearchStale,
  recordMediaSearchRun,
} from './media-search-service.js';
export type { SearchCandidate, SearchSuggestionInput } from './media-search-service.js';
export {
  getSceneMediaSearch,
  recordSceneMediaSearch,
  sceneSearchSource,
  SceneSearchNotReady,
} from './scene-media-service.js';
export type { SceneProposalInput } from './scene-media-service.js';
export {
  CoverageSceneUnknown,
  coverageFallbackHistory,
  getMediaCoverage,
  mediaCoverageGaps,
  recordCoverageFallback,
} from './media-coverage-service.js';
export {
  getMediaSelection,
  recordSceneSelection,
  runAutoPreselection,
  SelectionAssetInvalid,
  SelectionConflict,
} from './media-selection-service.js';
export {
  getProjectLifecycle,
  LifecycleConflict,
  lifecycleFacts,
  LifecycleTransitionRefused,
  moveProjectLifecycle,
} from './project-lifecycle-service.js';
export {
  BriefConflict,
  BriefLocked,
  getProjectBrief,
  saveProjectBrief,
} from './project-brief-service.js';
export { getProjectSources, liveRegister, sourceRevisions } from './source-register-service.js';
export { getResearchHandoff, type ResearchHandoffDto } from './research-handoff-service.js';
export {
  buildScenePlan,
  getSavedScenePlans,
  recordScenePlan,
  ScenePlanStale,
} from './scene-director-service.js';
export { preflightMedia } from './render-preflight-service.js';
export {
  getMediaWorkflow,
  listMediaWorkflowRuns,
  mediaWorkflowFacts,
  recordMediaWorkflowRun,
} from './media-workflow-service.js';
export {
  cancelStudioRender,
  enqueueStudioRender,
  listStudioRenders,
  retryableStudioRender,
  STUDIO_KIND,
  StudioRenderActive,
  studioRenderEnabled,
  StudioRenderNotFound,
  StudioRenderState,
  type StudioRenderManifest,
} from './studio-render-service.js';

export { productionLogFacts } from './production-log-service.js';
export { saveExtractedFacts } from './fact-extraction-service.js';
export type { ExtractedClaim, SavedFacts } from './fact-extraction-service.js';
export {
  getPublishPackage,
  getThumbnail,
  jpegSize,
  latestFinishedRender,
  PublishPackageConflict,
  PublishPackageInvalid,
  savePublishPackage,
  saveThumbnail,
  scenePlanVersion,
  type PublishPackageDto,
  type PublishRender,
} from './publish-package-service.js';
export {
  activeYoutubeConnection,
  cancelYoutubeUpload,
  claimYoutubeUpload,
  enqueueYoutubeUpload,
  failYoutubeUpload,
  finishYoutubeUpload,
  latestYoutubeUpload,
  openToken,
  revokeYoutubeConnection,
  saveYoutubeConnection,
  sealToken,
  YoutubeUploadInvalid,
  youtubeRefreshToken,
  youtubeUploadProgress,
  type YoutubeConnection,
  type YoutubeUploadClaim,
  type YoutubeUploadDto,
} from './youtube-service.js';
