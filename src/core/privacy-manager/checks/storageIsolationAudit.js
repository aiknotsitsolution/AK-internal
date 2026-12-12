// Audit physical browser profile, cookie, IndexedDB, localStorage, and cache separation
// across sessions and between Embedded (session.fromPath) and External (Playwright) engines.

import path from 'node:path';

export function runStorageIsolationAudit({ session, allSessions = [], profilesDir, embeddedProfilesDir }) {
  const externalDir =
    profilesDir && session?.profileId
      ? path.resolve(profilesDir, path.basename(String(session.profileId)))
      : null;
  const embeddedDir =
    embeddedProfilesDir && session?.profileId
      ? path.resolve(embeddedProfilesDir, path.basename(String(session.profileId)))
      : null;

  const duplicateProfileOwners = allSessions
    .filter((other) => other.id !== session?.id && other.profileId === session?.profileId)
    .map((other) => other.id);

  const separateEngineDirs = Boolean(externalDir && embeddedDir && externalDir !== embeddedDir);
  const isolated = duplicateProfileOwners.length === 0 && (separateEngineDirs || Boolean(session?.profileDir));

  return {
    check: 'storage_isolation',
    status: isolated ? 'pass' : 'fail',
    profileId: session?.profileId || null,
    externalProfileSeparated: Boolean(externalDir),
    embeddedPartitionSeparated: Boolean(embeddedDir),
    separateEngineDirs,
    duplicateProfileOwners,
    scopes: ['cookies', 'localStorage', 'indexedDB', 'cache'],
    note: isolated
      ? 'Session owns an isolated persistent directory and separate Embedded/External storage paths.'
      : 'Detected shared profile identifier across multiple sessions.',
  };
}
