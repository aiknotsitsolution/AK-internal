// Validation for account metadata and the optional credential vault.
// Passwords are never validated into any persisted metadata structure.

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ACCOUNT_LIMITS = Object.freeze({
  name: 60,
  username: 120,
  email: 160,
  group: 40,
  notes: 500,
  secret: 512,
  importRows: 500,
});

export const ACCOUNT_STATUS = Object.freeze({
  ACTIVE: 'active',
  DISABLED: 'disabled',
});

export const ACCOUNT_EXPORT_FORMAT = 'ak-accounts-export';
export const ACCOUNT_EXPORT_VERSION = 1;

/**
 * Generate a short, filesystem-safe account ID.
 * @returns {string}
 */
export function generateAccountId() {
  const ts = Date.now().toString(36);
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `acct_${ts}_${rand}`;
}

function validateText(value, { label, max, required = false }) {
  if (value === undefined || value === null) {
    if (required) return { valid: false, error: `${label} is required.` };
    return { valid: true, value: '' };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: `${label} must be a string.` };
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    return { valid: false, error: `${label} is required.` };
  }
  if (trimmed.length > max) {
    return { valid: false, error: `${label} must be ${max} characters or fewer.` };
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return { valid: false, error: `${label} contains invalid control characters.` };
  }
  return { valid: true, value: trimmed };
}

/**
 * Validate account metadata. Unknown fields are dropped.
 * @param {unknown} input
 * @param {{ requireName?: boolean }} [options]
 * @returns {{ valid: boolean, value?: object, error?: string }}
 */
export function validateAccountInput(input, { requireName = true } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Account payload must be an object.' };
  }

  const name = validateText(input.name, {
    label: 'Account name',
    max: ACCOUNT_LIMITS.name,
    required: requireName,
  });
  if (!name.valid) return name;

  const username = validateText(input.username, {
    label: 'Username',
    max: ACCOUNT_LIMITS.username,
  });
  if (!username.valid) return username;

  const email = validateText(input.email, { label: 'Email', max: ACCOUNT_LIMITS.email });
  if (!email.valid) return email;
  if (email.value && !EMAIL_RE.test(email.value)) {
    return { valid: false, error: 'Email must be a valid address.' };
  }

  const group = validateText(input.group, { label: 'Group', max: ACCOUNT_LIMITS.group });
  if (!group.valid) return group;

  const notes = validateText(input.notes, { label: 'Notes', max: ACCOUNT_LIMITS.notes });
  if (!notes.valid) return notes;

  let status = ACCOUNT_STATUS.ACTIVE;
  if (input.status !== undefined) {
    if (input.status !== ACCOUNT_STATUS.ACTIVE && input.status !== ACCOUNT_STATUS.DISABLED) {
      return { valid: false, error: 'Status must be "active" or "disabled".' };
    }
    status = input.status;
  }

  const value = {
    name: name.value,
    username: username.value,
    email: email.value,
    group: group.value,
    notes: notes.value,
    status,
  };
  if (!requireName && input.name === undefined) delete value.name;
  return { valid: true, value };
}

/**
 * Validate a vault secret. The value is returned to the caller only so it can
 * be handed to the OS-encrypted store - never persisted in metadata.
 * @param {unknown} secret
 * @returns {{ valid: boolean, value?: string, error?: string }}
 */
export function validateAccountSecret(secret) {
  if (typeof secret !== 'string') {
    return { valid: false, error: 'Credential must be a string.' };
  }
  if (!secret) {
    return { valid: false, error: 'Credential must not be empty.' };
  }
  if (secret.length > ACCOUNT_LIMITS.secret) {
    return { valid: false, error: `Credential must be ${ACCOUNT_LIMITS.secret} characters or fewer.` };
  }
  if (CONTROL_CHAR_RE.test(secret)) {
    return { valid: false, error: 'Credential contains invalid control characters.' };
  }
  return { valid: true, value: secret };
}

/**
 * Validate an accounts export payload before import.
 * @param {unknown} payload
 */
export function validateAccountImportPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Import payload must be an object.' };
  }
  if (payload.format !== ACCOUNT_EXPORT_FORMAT) {
    return { valid: false, error: 'Not an AK accounts export file.' };
  }
  if (payload.version !== ACCOUNT_EXPORT_VERSION) {
    return { valid: false, error: `Unsupported accounts export version: ${payload.version}.` };
  }
  if (!Array.isArray(payload.accounts)) {
    return { valid: false, error: 'Import payload must contain an accounts array.' };
  }
  if (payload.accounts.length > ACCOUNT_LIMITS.importRows) {
    return {
      valid: false,
      error: `Import is limited to ${ACCOUNT_LIMITS.importRows} accounts per file.`,
    };
  }
  return { valid: true, value: { accounts: payload.accounts } };
}
