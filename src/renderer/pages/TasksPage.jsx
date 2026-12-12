import { useState } from 'react';
import { useTasks } from '../hooks/useTasks.js';
import { useSessions } from '../hooks/useSessions.js';
import TaskQueuePanel from '../components/TaskQueuePanel.jsx';
import {
  TASK_STEP_CATALOG,
  getStepDefinition,
} from '../../shared/validation/task.js';
import styles from './TasksPage.module.css';

const EMPTY_FORM = Object.freeze({ name: '', description: '', steps: [] });

export default function TasksPage() {
  const tasksApi = useTasks();
  const { sessions } = useSessions();

  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [stepToAdd, setStepToAdd] = useState(TASK_STEP_CATALOG[0].type);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [runSessionId, setRunSessionId] = useState('');

  const runningSessions = sessions.filter((session) => session.status === 'running');
  const effectiveRunSessionId = runSessionId || runningSessions[0]?.id || '';

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function resetForm() {
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
    tasksApi.clearValidation();
  }

  async function startEdit(taskId) {
    try {
      const task = await tasksApi.getTask(taskId);
      setEditingId(task.id);
      setForm({
        name: task.name,
        description: task.description,
        steps: task.steps.map((step) => ({
          id: step.id,
          type: step.type,
          config: { ...step.config },
        })),
      });
      tasksApi.clearValidation();
    } catch {
      // The error is surfaced by the hook's list refresh.
    }
  }

  function addStep() {
    const definition = getStepDefinition(stepToAdd);
    if (!definition) return;
    setForm((prev) => ({
      ...prev,
      steps: [...prev.steps, { type: definition.type, config: {} }],
    }));
  }

  function updateStepConfig(index, key, value) {
    setForm((prev) => ({
      ...prev,
      steps: prev.steps.map((step, i) =>
        i === index ? { ...step, config: { ...step.config, [key]: value } } : step
      ),
    }));
  }

  function moveStep(index, direction) {
    setForm((prev) => {
      const next = [...prev.steps];
      const target = index + direction;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, steps: next };
    });
  }

  function removeStep(index) {
    setForm((prev) => ({ ...prev, steps: prev.steps.filter((_, i) => i !== index) }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (tasksApi.busy || !form.name.trim() || form.steps.length === 0) return;
    const payload = {
      name: form.name,
      description: form.description,
      steps: form.steps.map((step) => ({
        id: step.id,
        type: step.type,
        config: step.config,
      })),
    };
    const result = editingId
      ? await tasksApi.updateTask(editingId, payload)
      : await tasksApi.createTask(payload);
    if (result.ok) resetForm();
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Automation Tasks</h2>
          <p className={styles.subtitle}>
            Ordered, validated steps from a fixed catalog (no arbitrary code). Execution arrives
            with the Automation Engine; this page manages definitions and run history.
          </p>
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={() => { resetForm(); tasksApi.refresh(); }}>
          + New task
        </button>
      </header>

      {tasksApi.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{tasksApi.error}</span>
          <button type="button" className={styles.dismissBtn} onClick={tasksApi.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}
      {tasksApi.notice ? (
        <div className={styles.successBanner} role="status">
          <span>{tasksApi.notice}</span>
          <button type="button" className={styles.dismissBtn} onClick={tasksApi.clearNotice}>
            Dismiss
          </button>
        </div>
      ) : null}
      {tasksApi.validation ? (
        <div
          className={tasksApi.validation.valid ? styles.successBanner : styles.errorBanner}
          role="status"
        >
          <span>
            {tasksApi.validation.valid
              ? `Task is valid (${tasksApi.validation.stepCount} steps).`
              : `Task is invalid: ${tasksApi.validation.error}`}
          </span>
          <button type="button" className={styles.dismissBtn} onClick={tasksApi.clearValidation}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className={styles.filters}>
        <input
          type="search"
          className={styles.input}
          placeholder="Search tasks by name or description"
          value={tasksApi.search}
          onChange={(e) => tasksApi.setSearch(e.target.value)}
          aria-label="Search tasks"
        />
        <label className={styles.runTarget}>
          Run on
          <select
            className={styles.select}
            value={effectiveRunSessionId}
            onChange={(e) => setRunSessionId(e.target.value)}
            aria-label="Session to run tasks on"
          >
            {runningSessions.length === 0 ? (
              <option value="">No running session</option>
            ) : (
              runningSessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name} ({session.id})
                </option>
              ))
            )}
          </select>
        </label>
      </div>

      <div className={styles.layout}>
        <section className={styles.listSection}>
          <h3 className={styles.sectionTitle}>Tasks ({tasksApi.tasks.length})</h3>
          {tasksApi.tasks.length === 0 ? (
            <p className={styles.empty}>No tasks yet. Create one on the right.</p>
          ) : (
            tasksApi.tasks.map((task) => (
              <article key={task.id} className={styles.taskCard}>
                <div className={styles.taskTop}>
                  <strong className={styles.taskName}>{task.name}</strong>
                  <span className={styles.badge}>{task.stepCount ?? 0} steps</span>
                </div>
                {task.description ? (
                  <p className={styles.taskDescription}>{task.description}</p>
                ) : null}
                <div className={styles.taskMeta}>
                  Updated {new Date(task.updatedAt).toLocaleString()}
                </div>
                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={
                      tasksApi.busy ||
                      !effectiveRunSessionId ||
                      tasksApi.activeRuns.some(
                        (activeRun) => activeRun.sessionId === effectiveRunSessionId
                      )
                    }
                    title={
                      !effectiveRunSessionId
                        ? 'Start a browser session first'
                        : 'Run this task on the selected session'
                    }
                    onClick={async () => {
                      const result = await tasksApi.runTask(task.id, effectiveRunSessionId);
                      if (result.ok) tasksApi.loadRuns(task.id);
                    }}
                  >
                    Run
                  </button>
                  <button type="button" className={styles.secondaryBtn} onClick={() => startEdit(task.id)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={tasksApi.busy}
                    onClick={() => tasksApi.duplicateTask(task.id)}
                  >
                    Duplicate
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={tasksApi.busy}
                    onClick={() => tasksApi.validateTask(task.id)}
                  >
                    Validate
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => tasksApi.loadRuns(task.id)}
                  >
                    History
                  </button>
                  {confirmDeleteId === task.id ? (
                    <>
                      <button
                        type="button"
                        className={styles.dangerBtn}
                        disabled={tasksApi.busy}
                        onClick={() => {
                          tasksApi.deleteTask(task.id);
                          setConfirmDeleteId(null);
                          if (editingId === task.id) resetForm();
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      onClick={() => setConfirmDeleteId(task.id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            ))
          )}

          <div className={styles.historySection}>
            <h3 className={styles.sectionTitle}>Active runs ({tasksApi.activeRuns.length})</h3>
            {tasksApi.activeRuns.length === 0 ? (
              <p className={styles.empty}>No active runs.</p>
            ) : (
              tasksApi.activeRuns.map((activeRun) => (
                <div key={activeRun.runId} className={styles.runRow}>
                  <span className={styles.taskName}>{activeRun.taskName}</span>
                  <span className={styles.badge}>{activeRun.status}</span>
                  <span className={styles.runMeta}>{activeRun.sessionId}</span>
                  <span className={styles.runMeta}>
                    {activeRun.currentStepType
                      ? `step ${activeRun.currentStepIndex + 1}: ${activeRun.currentStepType}`
                      : `${activeRun.completedSteps} step(s) done`}
                  </span>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    onClick={() => tasksApi.cancelRun(activeRun.runId)}
                  >
                    Stop
                  </button>
                </div>
              ))
            )}
          </div>

          <div className={styles.historySection}>
            <h3 className={styles.sectionTitle}>
              Run history{tasksApi.runsTaskId ? ` - ${tasksApi.runsTaskId}` : ''}
            </h3>
            {!tasksApi.runsTaskId ? (
              <p className={styles.empty}>Select History on a task.</p>
            ) : tasksApi.runs.length === 0 ? (
              <p className={styles.empty}>No runs recorded yet (execution is CF-09).</p>
            ) : (
              <table className={styles.runsTable}>
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Started</th>
                    <th>Duration</th>
                    <th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {tasksApi.runs.map((run) => (
                    <tr key={run.id}>
                      <td>{run.status}</td>
                      <td>{run.startedAt ? new Date(run.startedAt).toLocaleString() : '-'}</td>
                      <td>{run.durationMs === null ? '-' : `${run.durationMs} ms`}</td>
                      <td title={run.error || ''}>{run.error || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <aside className={styles.editorSection}>
          <h3 className={styles.sectionTitle}>{editingId ? 'Edit task' : 'New task'}</h3>
          <form className={styles.form} onSubmit={handleSubmit}>
            <label className={styles.field}>
              <span>Name *</span>
              <input
                className={styles.input}
                maxLength={80}
                value={form.name}
                onChange={(e) => updateField('name', e.target.value)}
                required
              />
            </label>
            <label className={styles.field}>
              <span>Description</span>
              <textarea
                className={styles.textarea}
                rows={2}
                maxLength={1000}
                value={form.description}
                onChange={(e) => updateField('description', e.target.value)}
              />
            </label>

            <div className={styles.stepHeader}>
              <span>Steps ({form.steps.length}/50)</span>
              <div className={styles.stepAddRow}>
                <select
                  className={styles.select}
                  value={stepToAdd}
                  onChange={(e) => setStepToAdd(e.target.value)}
                  aria-label="Step type to add"
                >
                  {TASK_STEP_CATALOG.map((entry) => (
                    <option key={entry.type} value={entry.type}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={addStep}
                  disabled={form.steps.length >= 50}
                >
                  Add step
                </button>
              </div>
            </div>

            {form.steps.length === 0 ? (
              <p className={styles.empty}>Add at least one step.</p>
            ) : (
              form.steps.map((step, index) => {
                const definition = getStepDefinition(step.type);
                return (
                  <fieldset key={`${step.type}-${index}`} className={styles.stepCard}>
                    <legend className={styles.stepLegend}>
                      {index + 1}. {definition?.label || step.type}
                    </legend>
                    <div className={styles.stepActions}>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        disabled={index === 0}
                        onClick={() => moveStep(index, -1)}
                        aria-label="Move step up"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        disabled={index === form.steps.length - 1}
                        onClick={() => moveStep(index, 1)}
                        aria-label="Move step down"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={() => removeStep(index)}
                        aria-label="Remove step"
                      >
                        ×
                      </button>
                    </div>
                    {definition?.fields.map((field) => (
                      <label key={field.key} className={styles.field}>
                        <span>
                          {field.label}
                          {field.required ? ' *' : ''}
                        </span>
                        <input
                          className={styles.input}
                          type={field.kind === 'number' ? 'number' : 'text'}
                          min={field.min}
                          max={field.max}
                          value={step.config[field.key] ?? ''}
                          onChange={(e) =>
                            updateStepConfig(
                              index,
                              field.key,
                              field.kind === 'number' && e.target.value !== ''
                                ? Number(e.target.value)
                                : e.target.value
                            )
                          }
                        />
                      </label>
                    ))}
                  </fieldset>
                );
              })
            )}

            <div className={styles.formActions}>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={tasksApi.busy || !form.name.trim() || form.steps.length === 0}
              >
                {editingId ? 'Save changes' : 'Create task'}
              </button>
              {editingId ? (
                <button type="button" className={styles.secondaryBtn} onClick={resetForm}>
                  Cancel
                </button>
              ) : null}
            </div>
            <p className={styles.hint}>
              Execution is intentionally not available here; the Automation Engine (CF-09) will
              run these steps and write into the history above.
            </p>
          </form>
        </aside>
      </div>

      <TaskQueuePanel tasks={tasksApi.tasks} sessions={sessions} />
    </div>
  );
}
