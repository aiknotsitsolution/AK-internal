// Thin OS adapter for encrypting per-session secrets (e.g. proxy credentials)
// using Electron's safeStorage (DPAPI on Windows, libsecret/kwallet on Linux).
// Never writes plaintext secrets to disk.

import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';

/**
 * @param {string} directory
 * @param {{ warn: Function }} [logger]
 */
export function createSecretStore(directory, logger = null) {
  const memoryFallback = new Map();

  function secretPath(key) {
    const safeKey = path.basename(String(key));
    return path.join(directory, `${safeKey}.bin`);
  }

  return {
    saveSecret(key, value) {
      const serialized = JSON.stringify(value);
      memoryFallback.set(key, serialized);

      if (!safeStorage.isEncryptionAvailable()) {
        logger?.warn('OS secure storage unavailable; secret kept in memory for current session only', {
          sessionId: key,
        });
        return;
      }

      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const encrypted = safeStorage.encryptString(serialized);
      fs.writeFileSync(secretPath(key), encrypted, { mode: 0o600 });
    },

    loadSecret(key) {
      if (memoryFallback.has(key)) {
        return JSON.parse(memoryFallback.get(key));
      }

      const file = secretPath(key);
      if (!fs.existsSync(file) || !safeStorage.isEncryptionAvailable()) {
        return null;
      }

      try {
        const encrypted = fs.readFileSync(file);
        const decrypted = safeStorage.decryptString(encrypted);
        memoryFallback.set(key, decrypted);
        return JSON.parse(decrypted);
      } catch {
        return null;
      }
    },

    deleteSecret(key) {
      memoryFallback.delete(key);
      const file = secretPath(key);
      try {
        fs.unlinkSync(file);
      } catch (err) {
        if (!err || err.code !== 'ENOENT') throw err;
      }
    },
  };
}
