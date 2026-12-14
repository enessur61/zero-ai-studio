export type ExecutionMode = 'LOCAL ON-DEVICE' | 'FREE CLOUD' | 'SELF-HOSTED';

export type ModelStatus =
  | 'FUNKTIONIERT'
  | 'LOKAL INSTALLIERT'
  | 'Ready for Deployment'
  | 'INSTALLATION ERFORDERLICH'
  | 'BROWSER TEST ERFORDERLICH'
  | 'ADAPTER FEHLT'
  | 'NICHT KOMPATIBEL'
  | 'FREE-TIER AUSGESCHÖPFT'
  | 'RATE LIMIT'
  | 'VORÜBERGEHEND AUSGELASTET'
  | 'GESPERRT';

export type ModelCategory =
  | 'Text & Reasoning'
  | 'Bildgenerierung'
  | 'Videogenerierung'
  | 'Sprache & Audio'
  | 'Musik & SFX'
  | 'Multimodal & Vision'
  | 'Embeddings & Suche'
  | 'Code & Automatisierung';

export type FreeTierClassification =
  | 'DAUERHAFT KOSTENLOS (LOKAL)'
  | 'DAUERHAFT KOSTENLOS (OPEN CLOUD)'
  | 'EINGESCHRÄNKT KOSTENLOS (FREE TIER)'
  | 'HARDWARE / SERVER ERFORDERLICH'
  | 'GESPERRT (KOSTENPFLICHTIG)'
  | 'DERZEIT NICHT VERFÜGBAR';

export interface ModelDefinition {
  id: string;
  name: string;
  family: string;
  category: ModelCategory;
  executionMode: ExecutionMode;
  status: ModelStatus;
  license: string;
  commercialUse: string;
  sizeGB: number;
  ramRequirementGB: number;
  iosCompatible: boolean;
  iosNotes: string;
  provider: string;
  adapterId: string;
  hasRealAdapter: boolean;
  requiresPaidKey: boolean;
  requiresExternalGpu: boolean;
  costEur: number;
  enabled: boolean;
  capabilities: string[];
  lastTestedAt: string | null;
  lastTestLatencyMs: number | null;
  lastTestMessage: string;
  testPassed: boolean;
  version: string;
  limitations: string;
  freeTierType?: FreeTierClassification;
  prerequisites?: string;
}

export interface BudgetAuditEvent {
  id: string;
  timestamp: string;
  adapterId: string;
  modelId: string;
  action: string;
  decision: 'ERLAUBT_0_EUR' | 'BLOCKIERT_BUDGET_GUARD' | 'GESTOPPT_KONTINGENT' | 'RESET_BESTAETIGT_MANUELL';
  reason: string;
  costEur: number;
}

export interface BudgetGuardState {
  budgetLimitEur: number;
  totalSpentEur: number;
  paidProvidersDisabled: boolean;
  autoFallbackDisabled: boolean;
  autoUpgradeDisabled: boolean;
  freeQuotaUsage: Record<
    string,
    { requestsToday: number; dailySoftLimit: number; exhausted: boolean; lastResetDate?: string }
  >;
  auditLog: BudgetAuditEvent[];
}

export type MemoryType =
  | 'conversation'
  | 'project'
  | 'preference'
  | 'character'
  | 'knowledge'
  | 'production'
  | 'series'
  | 'style'
  | 'workflow';

export interface MemoryRevision {
  version: number;
  title: string;
  content: string;
  tags: string[];
  source?: { label: string; url?: string };
  topic?: string;
  relatedIds?: string[];
  updatedAt: string;
}

export interface MemoryEntry {
  id: string;
  type: MemoryType;
  title: string;
  content: string;
  tags: string[];
  projectId?: string;
  ownerId?: string;
  version?: number;
  revokedAt?: string;
  source?: MemoryRevision['source'];
  topic?: string;
  relatedIds?: string[];
  sharedProjectIds?: string[];
  revisions?: MemoryRevision[];
  revisionHistory?: Array<Pick<MemoryRevision, 'version' | 'updatedAt'>>;
  /** Persisted link for character-associated memories. */
  sourceCharacterId?: string;
  embedding?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface CharacterProfile {
  /** Server-assigned; legacy global library entries remain unowned. */
  ownerId?: string;
  id: string;
  /** Set only for automatically created cast members of a director project. */
  sourceProjectId?: string;
  name: string;
  role: string;
  age: string;
  appearance: string;
  faceFeatures: string;
  clothing: string;
  voiceStyle: string;
  voiceName: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  referenceImageUrl: string;
  consistencyPrompt: string;
  notes: string;
  createdAt: string;
}

export interface FilmSpeechTurn {
  /** 'narrator' or a persistent character ID. */
  speakerId: string;
  text: string;
  audioAssetId?: string;
  geminiVoice?: CharacterProfile['voiceName'];
  performance?: import('../../lib/narratorDirection.ts').NarratorDirection;
}

export interface FilmScene {
  id: string;
  index: number;
  title: string;
  location: string;
  timeOfDay: string;
  durationSec: number;
  cameraMovement: 'Statisch' | 'Langsamer Zoom-In' | 'Sanfter Zoom-Out' | 'Schwenk Links' | 'Schwenk Rechts' | 'Vertikaler Tilt';
  characterIds: string[];
  narrationText: string;
  dialogueText: string;
  speechTurns?: FilmSpeechTurn[];
  subtitleText: string;
  soundCue: string;
  imagePrompt: string;
  videoPrompt: string;
  imageUrl?: string;
  /** Temporary browser object URL for a generated scene clip; the clip itself is stored separately. */
  videoUrl?: string;
  audioDataUrl?: string;
  /** Model and source text of the currently attached recording. */
  voiceover?: { modelId: string; sourceText: string; castSignature?: string; castTimeline?: import('../../lib/castTimeline.mjs').CastTimeline };
  status: 'Entwurf' | 'Bild bereit' | 'Audio bereit' | 'Szenenbereit' | 'Bildgenerierung nicht verfügbar';
}

export interface ProjectAsset {
  id: string;
  type: 'image' | 'audio' | 'music' | 'video' | 'script';
  title: string;
  url: string;
  modelId: string;
  /** Complete original voiceover text or image prompt, retained for exact media matching and restoration. */
  sourceText?: string;
  /** Display label for the exact voice used to render this asset. */
  voiceLabel?: string;
  /** Historical server-side delivery receipt, never an authorization grant. */
  studioDelivery?: Omit<StudioDeliveryOrigin, 'projectTitle'> & { kind: StudioDeliverySummary['kind']; sha256: string; manualScope?: import('../../lib/directorRoleScope.ts').DirectorManualRoleScope };
  /** SHA-256 of the exact archived data URL for local role takes. */
  audioDigest?: string;
  durationSec?: number;
  createdAt: string;
}

export interface ProjectSnapshotState {
  directorVoice?: StudioProject['directorVoice'];
  directorLocalRoleFallback?: boolean;
  productionSpecification?: import('../../lib/productionSpecification.ts').ProductionSpecification;
  title: string;
  logline: string;
  genre: string;
  targetDurationSec: number;
  concept: string;
  story: string;
  screenplay: string;
  characterIds: string[];
  scenes: FilmScene[];
  assets: ProjectAsset[];
  status: StudioProject['status'];
}

export interface ProjectSnapshot {
  id: string;
  version: number;
  note: string;
  createdAt: string;
  sceneCount: number;
  totalDurationSec: number;
  state?: ProjectSnapshotState;
}

export interface StudioProject {
  forkedFrom?: { projectId: string; snapshotId: string; version: number };
  /** Original director input, immutable after creation; legacy episodes may lack it. */
  directorInput?: import('../../lib/directorProjectForm.ts').DirectorSavedInput;
  productionSpecification?: import('../../lib/productionSpecification.ts').ProductionSpecification;
  id: string;
  /** Server-assigned; optional only while hydrating legacy persisted projects. */
  ownerId?: string;
  title: string;
  logline: string;
  genre: string;
  targetDurationSec: number;
  concept: string;
  story: string;
  screenplay: string;
  characterIds: string[];
  scenes: FilmScene[];
  assets: ProjectAsset[];
  snapshots: ProjectSnapshot[];
  status: 'Konzept' | 'In Produktion' | 'Schnittbereit' | 'Exportiert';
  /** Production mode selected when the Director created the episode. */
  directorMode?: 'storyboard' | 'ltx-full';
  directorVoice?: 'device' | 'local' | 'piper' | 'gemini' | 'qwen' | 'none';
  /** Explicitly authorized local replacement for missing role takes. */
  directorLocalRoleFallback?: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  ownerId?: string;
  projectId?: string;
  memoryContextUsed?: true;
  role: 'user' | 'assistant' | 'system';
  content: string;
  modelUsed?: string;
  routingSteps?: string[];
  sources?: Array<{ title: string; uri: string }>;
  timestamp: string;
}

export type StudioWorkflowKind = 'project-review-v1' | 'film-delivery-v1' | 'speech-review-v1' |
  'project-research-v1' | 'scene-sfx-v1' | 'studio-assets-v1' | 'project-research-batch-v1' | 'studio-score-v1' | 'studio-text-v1' | 'studio-image-reuse-v1' | 'studio-model-v1';

export interface AutomationArtifact {
  format: 'srt' | 'txt' | 'wav' | 'json' | 'jpg';
  text: string;
  memoryRefs?: Array<{ id: string; version: number }>;
}

export interface AutomationStep {
  id: string;
  title: string;
  module: string;
  modelId: string;
  status: 'wartend' | 'läuft' | 'erfolgreich' | 'bestätigung_erforderlich' | 'freigegeben' | 'fehler' | 'abgebrochen';
  requiresConfirmation: boolean;
  outputSummary?: string;
  artifact?: AutomationArtifact;
  durationMs?: number;
  checkpointDigest?: string;
  recoveryAttempts?: 1;
  failureCode?: 'unavailable' | 'quality' | 'execution' | 'stale-input' | 'invalid-checkpoint';
}

export interface AutomationRun {
  id: string;
  goal: string;
  status: 'geplant' | 'läuft' | 'pausiert_bestätigung' | 'abgeschlossen' | 'fehler' | 'abgebrochen';
  steps: AutomationStep[];
  createdAt: string;
  finishedAt?: string;
  /** A manually authorized recovery is a new bounded run, never a reset of the old one. */
  recoverySourceId?: string;
  recoverySuccessorId?: string;
  recoveryRetainedSteps?: number;
  execution?: {
    kind: StudioWorkflowKind;
    ownerId: string;
    projectId: string;
    projectVersion: number;
    projectUpdatedAt: string;
    recoveryVersion?: 1;
    query?: string;
    /** Versioned digest of the complete currently authorized research corpus. */
    knowledgeDigest?: string;
    /** Versioned identity of the bounded local music plan. */
    scorePlanDigest?: string;
    /** Bound local creative command and exact projected sources. */
    creativePlanDigest?: string;
    /** Bound explicit model input and selected image identity. */
    modelPlanDigest?: string;
    /** Unique durable dispatch claim, never reused by a different invocation. */
    modelClaimToken?: string;
    /** Server receipt for an explicitly archived generic model result. The
     * duplicate binary payload is removed only in the same project CAS write. */
    modelMediaArchive?: {
      format: 'jpg' | 'wav'; sha256: string; byteLength: number;
      targetProjectId: string; assetId: string; requestDigest: string; assetDigest: string; receiptDigest: string;
    };
    /** Film adapter dispatch journal; only the server writes event and archive receipts. */
    directorClip?: {
      sceneId: string; signature: string; model: 'ltx23' | 'ltx25audio' | 'ltx25' | 'sadtalker'; endpoint: string; surface?: 'video-studio';
      requestDigest: string; eventId?: string; resultPath?: string; resultUrlDigest?: string;
      providerBytes?: { sha256: string; sizeBytes: number; contentType: 'video/mp4' };
      archive?: { id: string; sha256: string; sizeBytes: number; contentType: 'video/mp4' | 'video/webm' };
    };
    /** Server-owned Qwen role dispatch in the existing model journal. */
    directorRole?: {
      signature: string; lineSignature: string; requestDigest: string;
      manualScope?: import('../../lib/directorRoleScope.ts').DirectorManualRoleScope;
      eventId?: string; resultPath?: string; resultUrlDigest?: string;
      providerBytes?: import('../../lib/directorRoleScope.ts').DirectorRoleProof;
      archive?: { id: string; sha256: string; sizeBytes: number };
    };
    sharedKnowledge?: { projectId: string; version: number; updatedAt: string };
  };
}

/** Read-only delivery of already completed scheduler results. A listing is
 * metadata, never permission to bypass the fresh authenticated file request. */
export interface StudioDeliveryOrigin {
  runId: string;
  projectId: string;
  projectVersion: number;
  projectUpdatedAt: string;
  projectTitle: string;
}
export interface StudioDeliveryFileInfo {
  format: AutomationArtifact['format'];
  byteLength: number;
  sha256: string;
}
export interface StudioDeliverySummary extends StudioDeliveryOrigin {
  historical?: true;
  kind: 'studio-assets-v1' | 'scene-sfx-v1' | 'project-research-batch-v1' | 'studio-score-v1' | 'studio-text-v1' | 'studio-image-reuse-v1' | 'studio-model-v1';
  files: StudioDeliveryFileInfo[];
}
export interface StudioDelivery extends Omit<StudioDeliverySummary, 'files'> {
  files: Array<StudioDeliveryFileInfo & { text: string }>;
}

export interface StudioWorkspaceTask extends StudioDeliveryOrigin {
  kind: StudioDeliverySummary['kind'];
  status: 'geplant' | 'läuft' | 'abgeschlossen' | 'fehler' | 'abgebrochen';
  revision: string;
  current: boolean;
  completedSteps: number;
  totalSteps: number;
  canCancel: boolean;
  canResume: boolean;
  directorClip?: true;
  directorRole?: true;
  modelMediaArchived?: true;
  historicalModel?: true;
  recovery?: { retainedSteps: number; remainingSteps: number };
  recoverySourceId?: string;
  recoverySuccessorId?: string;
  recoveryRetainedSteps?: number;
}

export interface SystemBackupMeta {
  id: string;
  filename: string;
  createdAt: string;
  note: string;
  sizeBytes: number;
}

export interface ZipBackupVersion {
  id: string;
  version: string;
  filename: string;
  createdAt: string;
  changelog: string;
  trigger: 'manual' | 'auto' | 'pre_restore';
  fileCount: number;
  sizeBytes: number;
  verified: boolean;
  protected: boolean;
  excludedSecrets: string[];
}

export interface BackupConfigState {
  currentVersion: string;
  autoZipOnChange: boolean;
  lastVerifiedAt: string | null;
  zipBackups: ZipBackupVersion[];
  changelogHistory: Array<{
    version: string;
    date: string;
    summary: string;
  }>;
}

export interface IstZustandItem {
  area: string;
  status: 'vorhanden' | 'neu_implementiert' | 'hardware_abhängig' | 'gesperrt_0eur';
  summary: string;
  details: string;
}

export interface DevelopmentPhase {
  phase: number;
  title: string;
  status: 'abgeschlossen' | 'aktiv' | 'nativ_ios_roadmap';
  deliverables: string[];
}

export type NavigationTab =
  | 'home'
  | 'create'
  | 'brain'
  | 'models'
  | 'image'
  | 'video'
  | 'audio'
  | 'music'
  | 'director'
  | 'projects'
  | 'memory'
  | 'automation'
  | 'settings';
