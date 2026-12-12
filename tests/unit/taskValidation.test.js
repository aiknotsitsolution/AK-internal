import { describe, it, expect } from 'vitest';
import {
  TASK_STEP_TYPES,
  TASK_LIMITS,
  getStepDefinition,
  validateRunStatus,
  validateTaskInput,
  validateTaskStep,
} from '../../src/shared/validation/task.js';

const validSteps = [
  { type: TASK_STEP_TYPES.NAVIGATE, config: { url: 'http://127.0.0.1:8080/' } },
  { type: TASK_STEP_TYPES.FILL, config: { selector: '#name', value: 'AK' } },
  { type: TASK_STEP_TYPES.CLICK, config: { selector: 'button#go' } },
  { type: TASK_STEP_TYPES.WAIT, config: { ms: 250 } },
  { type: TASK_STEP_TYPES.ASSERT_TEXT, config: { selector: '#out', expected: 'AK' } },
];

describe('Task and step validation', () => {
  it('accepts a task from the fixed step catalog', () => {
    const result = validateTaskInput({ name: 'Smoke task', description: 'demo', steps: validSteps });
    expect(result.valid).toBe(true);
    expect(result.value.steps).toHaveLength(5);
    expect(result.value.steps[0].type).toBe(TASK_STEP_TYPES.NAVIGATE);
    expect(result.value.steps[0].config.url).toBe('http://127.0.0.1:8080/');
  });

  it('rejects tasks without a name or steps and over the step limit', () => {
    expect(validateTaskInput({ name: '', steps: validSteps }).valid).toBe(false);
    expect(validateTaskInput({ name: 'No steps', steps: [] }).valid).toBe(false);
    expect(validateTaskInput({ name: 'Not array', steps: 'nope' }).valid).toBe(false);
    const tooMany = Array.from({ length: TASK_LIMITS.steps + 1 }, () => ({
      type: TASK_STEP_TYPES.WAIT,
      config: { ms: 10 },
    }));
    expect(validateTaskInput({ name: 'Many', steps: tooMany }).valid).toBe(false);
  });

  it('rejects unknown step types and unknown config fields (no arbitrary code)', () => {
    const unknownType = validateTaskStep({ type: 'evaluate', config: { code: 'alert(1)' } }, 0);
    expect(unknownType.valid).toBe(false);
    expect(unknownType.error).toMatch(/unknown step type/i);

    const extraField = validateTaskStep(
      { type: TASK_STEP_TYPES.CLICK, config: { selector: '#a', script: 'alert(1)' } },
      0
    );
    expect(extraField.valid).toBe(false);
    expect(extraField.error).toMatch(/unsupported field/i);
  });

  it('enforces required fields and per-type limits', () => {
    expect(validateTaskStep({ type: TASK_STEP_TYPES.CLICK, config: {} }, 0).error).toMatch(
      /Selector is required/
    );
    expect(
      validateTaskStep({ type: TASK_STEP_TYPES.WAIT, config: { ms: 0 } }, 0).valid
    ).toBe(false);
    expect(
      validateTaskStep({ type: TASK_STEP_TYPES.WAIT, config: { ms: TASK_LIMITS.waitMs + 1 } }, 0).valid
    ).toBe(false);
    expect(
      validateTaskStep({ type: TASK_STEP_TYPES.WAIT, config: { ms: 'abc' } }, 0).valid
    ).toBe(false);
    expect(
      validateTaskStep(
        { type: TASK_STEP_TYPES.CLICK, config: { selector: 'x'.repeat(TASK_LIMITS.selector + 1) } },
        0
      ).valid
    ).toBe(false);
    expect(
      validateTaskStep(
        { type: TASK_STEP_TYPES.EXTRACT_TEXT, config: { selector: '#a', variable: '1bad' } },
        0
      ).valid
    ).toBe(false);
  });

  it('restricts navigate to http(s) URLs', () => {
    for (const url of ['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'chrome://settings', 'not-a-url']) {
      expect(validateTaskStep({ type: TASK_STEP_TYPES.NAVIGATE, config: { url } }, 0).valid).toBe(false);
    }
    expect(
      validateTaskStep({ type: TASK_STEP_TYPES.NAVIGATE, config: { url: 'https://example.com/x' } }, 0)
        .valid
    ).toBe(true);
  });

  it('rejects control characters and reports the step number', () => {
    const bad = validateTaskStep(
      { type: TASK_STEP_TYPES.CLICK, config: { selector: `#a${String.fromCharCode(7)}` } },
      2
    );
    expect(bad.valid).toBe(false);
    expect(bad.error).toContain('Step 3');
  });

  it('exposes the catalog used by the editor', () => {
    expect(getStepDefinition(TASK_STEP_TYPES.FILL).fields.map((f) => f.key)).toEqual([
      'selector',
      'value',
    ]);
    expect(getStepDefinition('nope')).toBe(null);
  });

  it('validates run statuses', () => {
    expect(validateRunStatus('completed').valid).toBe(true);
    expect(validateRunStatus('queued').valid).toBe(true);
    expect(validateRunStatus('exploded').valid).toBe(false);
    expect(validateRunStatus(undefined).valid).toBe(false);
  });
});
