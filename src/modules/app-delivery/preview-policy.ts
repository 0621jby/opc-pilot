// Forms need their submit events for normal app behavior. The preview response's
// form-action 'none' and connect-src 'none' still block actual outbound submissions.
export const appPreviewSandbox = "allow-scripts allow-same-origin allow-forms";
