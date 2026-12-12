// Upload kit (copied from pwa/src/features/media for provider plan PP4.T1, the onboarding photos): client rules
// (policy.ts), the upload state machine (engine.ts), uploads that outlive their form (store.ts) and the drop zone.
// The PWA's private-file preview and redaction choice are not copied: the onboarding photos stay private drafts.
export * from './policy';
export { runUpload, scanOutcome, waitForScan, initialState, POLL, type UploadDeps, type UploadFailure, type UploadPhase, type UploadState } from './engine';
export {
  checkAgain,
  discardGroup,
  releaseGroup,
  removeUpload,
  retryUpload,
  startUploads,
  uploadsOf,
  useUploads,
  whenReady,
  type UploadItem,
} from './store';
export { UploadZone, type UploadZoneProps } from './upload-zone';
