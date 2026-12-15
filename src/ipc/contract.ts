// The IPC contract module: the ONLY place that imports the generated
// bindings (D-003). Everything else in the frontend reaches Tauri through
// `src/ipc` (this re-export), which is what lets a future ESLint pin forbid
// `../bindings` imports outside `src/ipc/**` without touching callers.
//
// The generated `commands` object is re-exported as `realCommands` for the
// backend switch in `src/ipc/index.ts`; the derived `IpcCommands` type is
// the facade's contract — a mock backend is a drop-in replacement because
// it is annotated with the very same type (every command, exact signature).

import { commands, events } from '../bindings'

/** The generated Tauri command surface, as the frontend must see it. */
export type IpcCommands = typeof commands

/**
 * The real backend's generated §7.10 events (T-417/D-373), verbatim —
 * `listen`/`once` with their generated payload types, plus the
 * `emit`/`emitTo` halves the webview must not use (SEC-001: the Rust side
 * emits; the facade lifts the subscription half only — see `./events`,
 * which wraps `listen` into the unified `on` → unsubscribe contract).
 */
export const realGeneratedEvents = events

/** A command's wire name in camelCase, e.g. `projectsList`. */
export type CommandName = keyof IpcCommands

/**
 * The real backend: the tauri-specta generated `commands`. Calls leave the
 * webview through `invoke` (inside `src/bindings.ts`, the only permitted
 * spot — no component calls `invoke()` directly).
 */
export const realCommands: IpcCommands = commands

// Wire types the mock layer produces. Only the `*_Serialize` halves are
// re-exported: those are the shapes the Rust side actually puts on the wire
// (the generated function return types), so the mock data matches them.
// The event payload types follow the same rule since the first generated
// event landed (T-079/D-112): the Rust side emits the `*_Serialize` half,
// so that is the shape the mock bus broadcasts.
// The sync domain's command answers and event payloads (T-155) follow the
// same rule — the stores' D-003 access point: production code reaches these
// shapes through this module, never through `../bindings` directly.
export type {
  ActivityEntry_Serialize as ActivityEntryWire,
  ActivityListQuery_Serialize as ActivityListQueryWire,
  ActivityPage_Serialize as ActivityPageWire,
  AddedProject_Serialize as AddedProjectWire,
  AssignmentRecord as AssignmentRecordWire,
  AssignmentTarget as AssignmentTargetWire,
  BaseName,
  Color,
  ExtraFile,
  ExtraFilePosition,
  HeadingLevel,
  InstructionState,
  LibraryItem,
  ProjectWriteSettings,
  Scheme,
  BackupCopyPage_Serialize as BackupCopyPageWire,
  BackupCopyRecord_Serialize as BackupCopyRecordWire,
  BuildPreview,
  BulkAssignmentResult as BulkAssignmentResultWire,
  CustomTextMode as CustomTextModeWire,
  AppError_Serialize as AppErrorWire,
  AppInfo,
  DbBackupInfo,
  DbVerifyViolation_Serialize as DbVerifyViolationWire,
  DirtyEvent as DirtyEventWire,
  ErrorCode,
  ExclusionEntry,
  FileChangedEvent as FileChangedEventWire,
  HeadingRecord as HeadingRecordWire,
  HeadingUpdate,
  InstructionCreated,
  LabelMode as LabelModeWire,
  LibraryHeadingEntry,
  LibraryInstructionEntry,
  LibraryTreeItem,
  LibraryGetResult_Serialize as LibraryGetResultWire,
  LibraryTreeItem_Serialize as LibraryTreeItemWire,
  LibraryVariantEntry,
  MarkdownPreview,
  MoveTarget,
  ProjectAddResult_Serialize as ProjectAddResultWire,
  ProjectAvailabilityEvent_Serialize as ProjectAvailabilityEventWire,
  ProjectColumnEntry_Serialize as ProjectColumnEntryWire,
  ProjectDirtyChange as ProjectDirtyChangeWire,
  ProjectFileChange as ProjectFileChangeWire,
  ProjectDto_Serialize as ProjectDtoWire,
  ProjectLabelEntry_Serialize as ProjectLabelEntry,
  RevisionRecord_Serialize as RevisionRecordWire,
  RevisionSummaryRecord_Serialize as RevisionSummaryRecordWire,
  ScanClassWire,
  ScanCommitEntry_Serialize as ScanCommitEntryWire,
  ScanCommitResult_Serialize as ScanCommitResultWire,
  ScanProgressEvent as ScanProgressEventWire,
  ScanRunOutcome_Serialize as ScanRunOutcomeWire,
  ScanSkipReason,
  ScanSkip_Serialize as ScanSkipWire,
  ScannedRepository,
  SettingChange,
  SettingItem,
  SyncCancelOutcome as SyncCancelOutcomeWire,
  SyncCloseConfirmationEvent as SyncCloseConfirmationEventWire,
  SyncLastResult_Serialize as SyncLastResultWire,
  SyncPhaseWire,
  SyncProgressEvent as SyncProgressEventWire,
  SyncRunOutcome_Serialize as SyncRunOutcomeWire,
  SyncRunSummary_Serialize as SyncRunSummaryWire,
  SyncStatus_Serialize as SyncStatusWire,
  UpdateCheckOutcome_Serialize as UpdateCheckOutcomeWire,
  UpdateCheckResult_Serialize as UpdateCheckResultWire,
  UpdateInstallOutcome as UpdateInstallOutcomeWire,
  UpdateStartupStatus_Serialize as UpdateStartupStatusWire,
  VariantGetResult_Serialize as VariantGetResultWire,
  VariantRecord_Serialize as VariantRecordWire,
  VariantSource,
} from '../bindings'
