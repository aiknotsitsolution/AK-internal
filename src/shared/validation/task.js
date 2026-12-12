// Task and step validation for the step-based automation model (v1).
// Steps come from a fixed catalog with allow-listed config fields - never
// arbitrary code or free-form script.

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const VARIABLE_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export const TASK_LIMITS = Object.freeze({
  name: 80,
  description: 1000,
  steps: 50,
  selector: 500,
  url: 2048,
  value: 5000,
  expected: 1000,
  key: 40,
  waitMs: 300000,
  timeoutMs: 120000,
  screenshotName: 60,
  runs: 200,
});

export const TASK_STEP_TYPES = Object.freeze({
  NAVIGATE: 'navigate',
  CLICK: 'click',
  FILL: 'fill',
  WAIT: 'wait',
  WAIT_FOR_SELECTOR: 'waitForSelector',
  EXTRACT_TEXT: 'extractText',
  ASSERT_TEXT: 'assertText',
  SCREENSHOT: 'screenshot',
});

export const TASK_RUN_STATUS = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

// The single source of truth for the UI editor and the validator.
export const TASK_STEP_CATALOG = Object.freeze([
  {
    type: TASK_STEP_TYPES.NAVIGATE,
    label: 'Navigate',
    description: 'Open an http(s) URL in the session browser.',
    fields: [{ key: 'url', label: 'URL', kind: 'url', required: true }],
  },
  {
    type: TASK_STEP_TYPES.CLICK,
    label: 'Click',
    description: 'Click the first element matching a CSS selector.',
    fields: [{ key: 'selector', label: 'Selector', kind: 'selector', required: true }],
  },
  {
    type: TASK_STEP_TYPES.FILL,
    label: 'Fill',
    description: 'Replace the value of an input matching a selector.',
    fields: [
      { key: 'selector', label: 'Selector', kind: 'selector', required: true },
      { key: 'value', label: 'Value', kind: 'text', required: true, maxLength: TASK_LIMITS.value },
    ],
  },
  {
    type: TASK_STEP_TYPES.WAIT,
    label: 'Wait',
    description: 'Pause for a bounded number of milliseconds.',
    fields: [{ key: 'ms', label: 'Milliseconds', kind: 'number', required: true, min: 1, max: TASK_LIMITS.waitMs }],
  },
  {
    type: TASK_STEP_TYPES.WAIT_FOR_SELECTOR,
    label: 'Wait for element',
    description: 'Wait until a selector appears.',
    fields: [
      { key: 'selector', label: 'Selector', kind: 'selector', required: true },
      { key: 'timeoutMs', label: 'Timeout (ms)', kind: 'number', required: false, min: 1000, max: TASK_LIMITS.timeoutMs },
    ],
  },
  {
    type: TASK_STEP_TYPES.EXTRACT_TEXT,
    label: 'Extract text',
    description: 'Read text from a selector into a run variable.',
    fields: [
      { key: 'selector', label: 'Selector', kind: 'selector', required: true },
      { key: 'variable', label: 'Variable', kind: 'variable', required: true },
    ],
  },
  {
    type: TASK_STEP_TYPES.ASSERT_TEXT,
    label: 'Assert text',
    description: 'Fail the step unless the selector text contains the expected value.',
    fields: [
      { key: 'selector', label: 'Selector', kind: 'selector', required: true },
      { key: 'expected', label: 'Expected text', kind: 'text', required: true, maxLength: TASK_LIMITS.expected },
    ],
  },
  {
    type: TASK_STEP_TYPES.SCREENSHOT,
    label: 'Screenshot',
    description: 'Capture the page when the task runs.',
    fields: [{ key: 'name', label: 'Name', kind: 'text', required: false, maxLength: TASK_LIMITS.screenshotName }],
  },
]);

const CATALOG_BY_TYPE = new Map(TASK_STEP_CATALOG.map((entry) => [entry.type, entry]));

export function getStepDefinition(type) {
  return CATALOG_BY_TYPE.get(type) || null;
}

export function generateTaskId() {
  const ts = Date.now().toString(36);
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `task_${ts}_${rand}`;
}

export function generateStepId() {
  const ts = Date.now().toString(36);
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `step_${ts}_${rand}`;
}

export function generateRunId() {
  const ts = Date.now().toString(36);
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `run_${ts}_${rand}`;
}

function validateText(value, { label, max, required = false }) {
  if (value === undefined || value === null) {
    return required
      ? { valid: false, error: `${label} is required.` }
      : { valid: true, value: '' };
  }
  if (typeof value !== 'string') {
    return { valid: false, error: `${label} must be a string.` };
  }
  const trimmed = value.trim();
  if (required && !trimmed) return { valid: false, error: `${label} is required.` };
  if (value.length > max) return { valid: false, error: `${label} must be ${max} characters or fewer.` };
  if (CONTROL_CHAR_RE.test(value)) {
    return { valid: false, error: `${label} contains invalid control characters.` };
  }
  return { valid: true, value };
}

export function validateTaskName(name) {
  return validateText(name, { label: 'Task name', max: TASK_LIMITS.name, required: true });
}

export function validateTaskDescription(description) {
  return validateText(description, { label: 'Task description', max: TASK_LIMITS.description });
}

function validateField(field, raw, stepNumber) {
  if (raw === undefined || raw === null || raw === '') {
    if (field.required) {
      return { valid: false, error: `Step ${stepNumber}: ${field.label} is required.` };
    }
    return { valid: true, value: undefined };
  }

  if (field.kind === 'number') {
    const num = Number(raw);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      return { valid: false, error: `Step ${stepNumber}: ${field.label} must be an integer.` };
    }
    if (field.min !== undefined && num < field.min) {
      return { valid: false, error: `Step ${stepNumber}: ${field.label} must be at least ${field.min}.` };
    }
    if (field.max !== undefined && num > field.max) {
      return { valid: false, error: `Step ${stepNumber}: ${field.label} must be at most ${field.max}.` };
    }
    return { valid: true, value: num };
  }

  if (typeof raw !== 'string') {
    return { valid: false, error: `Step ${stepNumber}: ${field.label} must be a string.` };
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    return { valid: false, error: `Step ${stepNumber}: ${field.label} contains invalid control characters.` };
  }

  const max =
    field.kind === 'selector'
      ? TASK_LIMITS.selector
      : field.kind === 'url'
        ? TASK_LIMITS.url
        : field.maxLength || TASK_LIMITS.value;
  if (raw.length > max) {
    return { valid: false, error: `Step ${stepNumber}: ${field.label} must be ${max} characters or fewer.` };
  }

  const trimmed = raw.trim();
  if (field.required && !trimmed) {
    return { valid: false, error: `Step ${stepNumber}: ${field.label} is required.` };
  }

  if (field.kind === 'url') {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { valid: false, error: `Step ${stepNumber}: URL must be a valid http:// or https:// URL.` };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: `Step ${stepNumber}: only http:// and https:// URLs are allowed.` };
    }
    return { valid: true, value: parsed.toString() };
  }

  if (field.kind === 'variable' && !VARIABLE_RE.test(trimmed)) {
    return {
      valid: false,
      error: `Step ${stepNumber}: variable must start with a letter and contain only letters, digits or underscore.`,
    };
  }

  return { valid: true, value: raw };
}

/**
 * Validate one step from the fixed catalog. Unknown step types and unknown
 * config fields are rejected.
 * @param {unknown} step
 * @param {number} index zero-based
 */
export function validateTaskStep(step, index = 0) {
  const stepNumber = index + 1;
  if (!step || typeof step !== 'object' || Array.isArray(step)) {
    return { valid: false, error: `Step ${stepNumber}: step must be an object.` };
  }
  const definition = CATALOG_BY_TYPE.get(step.type);
  if (!definition) {
    return { valid: false, error: `Step ${stepNumber}: unknown step type "${String(step.type)}".` };
  }
  if (!step.config || typeof step.config !== 'object' || Array.isArray(step.config)) {
    return { valid: false, error: `Step ${stepNumber}: config must be an object.` };
  }

  const allowedKeys = new Set(definition.fields.map((field) => field.key));
  for (const key of Object.keys(step.config)) {
    if (!allowedKeys.has(key)) {
      return { valid: false, error: `Step ${stepNumber}: unsupported field "${key}" for ${definition.type}.` };
    }
  }

  const config = {};
  for (const field of definition.fields) {
    const result = validateField(field, step.config[field.key], stepNumber);
    if (!result.valid) return result;
    if (result.value !== undefined) config[field.key] = result.value;
  }

  return { valid: true, value: { type: definition.type, config } };
}

/**
 * Validate a full task payload (name, description, ordered steps).
 * @param {unknown} input
 * @param {{ requireName?: boolean }} [options]
 */
export function validateTaskInput(input, { requireName = true } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Task payload must be an object.' };
  }

  const name = validateTaskName(input.name);
  if (!name.valid && (requireName || input.name !== undefined)) return name;

  const description = validateTaskDescription(input.description);
  if (!description.valid) return description;

  const rawSteps = input.steps === undefined ? [] : input.steps;
  if (!Array.isArray(rawSteps)) {
    return { valid: false, error: 'Steps must be an array.' };
  }
  if (rawSteps.length > TASK_LIMITS.steps) {
    return { valid: false, error: `A task supports at most ${TASK_LIMITS.steps} steps.` };
  }
  if (rawSteps.length === 0) {
    return { valid: false, error: 'A task requires at least one step.' };
  }

  const steps = [];
  for (let i = 0; i < rawSteps.length; i += 1) {
    const result = validateTaskStep(rawSteps[i], i);
    if (!result.valid) return result;
    steps.push({
      id: typeof rawSteps[i].id === 'string' ? rawSteps[i].id : undefined,
      type: result.value.type,
      config: result.value.config,
    });
  }

  return {
    valid: true,
    value: {
      ...(requireName || input.name !== undefined ? { name: name.value } : {}),
      description: description.value,
      steps,
    },
  };
}

/**
 * Validate a run status before it is written to history.
 * @param {unknown} status
 */
export function validateRunStatus(status) {
  const allowed = Object.values(TASK_RUN_STATUS);
  if (typeof status !== 'string' || !allowed.includes(status)) {
    return { valid: false, error: `Run status must be one of: ${allowed.join(', ')}.` };
  }
  return { valid: true, value: status };
}
