// Audit browser permission restrictions, popup denial, and download safety.

// Permission APIs where the external Chromium prompt auto-deny was verified to
// produce an actual denial (not merely "not granted").
export const EXTERNAL_VERIFIED_DENY_APIS = Object.freeze(['notifications', 'geolocation']);

// Permission APIs exercised by the CF-04 automated matrix that were never
// granted. "Never granted" is weaker than "denied": camera/microphone can also
// fail with NotAllowedError for reasons unrelated to policy (no device, no
// focus), so this list is evidence, not a guarantee.
export const EXTERNAL_MATRIX_NEVER_GRANTED_APIS = Object.freeze([
  'notifications',
  'geolocation',
  'camera',
  'microphone',
  'clipboard-read',
]);

export function runPermissionAudit({ policy, runtimeMode }) {
  const blockPermissions = Boolean(policy?.blockPermissions ?? true);
  const restrictDownloads = Boolean(policy?.restrictDownloads ?? true);
  const isExternal = runtimeMode === 'external';
  // Embedded sessions register deny handlers. The external Playwright engine
  // has no deny API; it clears overrides and relies on Chromium's prompt
  // auto-deny switch, verified for notification and geolocation only.
  const permissionDenialEnforced = blockPermissions && !isExternal;
  const externalPromptAutoDeny = blockPermissions && isExternal;

  let status = 'pass';
  const notes = [];

  if (!blockPermissions) {
    status = 'warn';
    notes.push('Permission denial-by-default is disabled for this session.');
  } else if (isExternal) {
    notes.push(
      'External engine: permission overrides are cleared and Chromium prompt auto-deny is enabled. The CF-04 matrix verified denial for notification and geolocation; camera, microphone and clipboard-read were never granted; other permission APIs remain unverified.'
    );
  } else {
    notes.push('Permissions (camera, microphone, geolocation, notifications) are denied by default.');
  }

  if (!restrictDownloads) {
    status = 'warn';
    notes.push('Automatic file download blocking is disabled for this session.');
  } else {
    notes.push('Unexpected automatic downloads are blocked by session policy and counted in runtime health.');
  }

  notes.push('Popup/new-window creation is denied (setWindowOpenHandler deny) in Electron views.');
  notes.push('Global Privacy Control is sent as the Sec-GPC: 1 header only; navigator.globalPrivacyControl is not overridden.');

  return {
    check: 'permissions_and_downloads',
    status,
    runtimeMode: runtimeMode || 'configured',
    blockPermissions,
    restrictDownloads,
    permissionDenialEnforced,
    externalPromptAutoDeny,
    externalVerifiedDenyApis:
      isExternal && blockPermissions ? [...EXTERNAL_VERIFIED_DENY_APIS] : [],
    externalMatrixNeverGrantedApis:
      isExternal && blockPermissions ? [...EXTERNAL_MATRIX_NEVER_GRANTED_APIS] : [],
    gpcHeaderOnly: true,
    popupsBlocked: true,
    notes,
  };
}
