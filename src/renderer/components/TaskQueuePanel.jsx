import { useState } from 'react';
import { useTaskQueue } from '../hooks/useTaskQueue.js';
import { SCHEDULE_KINDS } from '../../shared/validation/queue.js';
import styles from './TaskQueuePanel.module.css';

const STATUS_TONE = {
  queued: 'neutral',
  running: 'ok',
  completed: 'ok',
  failed: 'bad',
  cancelled: 'warn',
  paused: 'warn',
};

function formatDate(iso) {
  if (!iso) return '-';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString();
}

export default function TaskQueuePanel({ tasks = [], sessions = [] }) {
  const queueApi = useTaskQueue();

  const [enqueueTaskId, setEnqueueTaskId] = useState('');
  const [enqueueSessionId, setEnqueueSessionId] = useState('');
  const [scheduleTaskId, setScheduleTaskId] = useState('');
  const [scheduleSessionId, setScheduleSessionId] = useState('');
  const [kind, setKind] = useState(SCHEDULE_KINDS.INTERVAL);
  const [runAt, setRunAt] = useState('');
  const [intervalMinutes, setIntervalMinutes] = useState(30);
  const [cronExpression, setCronExpression] = useState('*/30 * * * *');

  async function handleEnqueue() {
    if (!enqueueTaskId || !enqueueSessionId) return;
    await queueApi.enqueueTask({ taskId: enqueueTaskId, sessionId: enqueueSessionId });
    setEnqueueTaskId('');
  }

  async function handleCreateSchedule(e) {
    e.preventDefault();
    if (!scheduleTaskId || !scheduleSessionId) return;
    const payload = { taskId: scheduleTaskId, sessionId: scheduleSessionId, kind };
    if (kind === SCHEDULE_KINDS.ONCE) payload.runAt = runAt ? new Date(runAt).toISOString() : '';
    if (kind === SCHEDULE_KINDS.INTERVAL) payload.intervalMinutes = Number(intervalMinutes);
    if (kind === SCHEDULE_KINDS.CRON) payload.cronExpression = cronExpression;
    const result = await queueApi.createSchedule(payload);
    if (result.ok) setScheduleTaskId('');
  }

  const sessionOptions = sessions.map((session) => (
    <option key={session.id} value={session.id}>
      {session.name} ({session.status})
    </option>
  ));

  return (
    <section className={styles.panel} aria-label="Task queue and schedules">
      <div className={styles.header}>
        <div>
          <h3 className={styles.title}>Queue &amp; Schedules</h3>
          <p className={styles.subtitle}>
            Persistent queue with retries/backoff, pause/resume/cancel and one-off, interval or
            cron schedules. Missed occurrences coalesce into one catch-up run.
          </p>
        </div>
        <button type="button" className={styles.secondaryBtn} onClick={queueApi.refresh}>
          Refresh
        </button>
      </div>

      {queueApi.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{queueApi.error}</span>
          <button type="button" className={styles.dismissBtn} onClick={queueApi.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}
      {queueApi.notice ? (
        <div className={styles.successBanner} role="status">
          <span>{queueApi.notice}</span>
          <button type="button" className={styles.dismissBtn} onClick={queueApi.clearNotice}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className={styles.grid}>
        <div className={styles.column}>
          <h4 className={styles.sectionTitle}>Queue ({queueApi.queue.length})</h4>
          <div className={styles.inlineRow}>
            <select
              className={styles.input}
              value={enqueueTaskId}
              onChange={(e) => setEnqueueTaskId(e.target.value)}
              aria-label="Task to enqueue"
            >
              <option value="">Select task…</option>
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.name}
                </option>
              ))}
            </select>
            <select
              className={styles.input}
              value={enqueueSessionId}
              onChange={(e) => setEnqueueSessionId(e.target.value)}
              aria-label="Session for the queued task"
            >
              <option value="">Select session…</option>
              {sessionOptions}
            </select>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={queueApi.busy || !enqueueTaskId || !enqueueSessionId}
              onClick={handleEnqueue}
            >
              Add to queue
            </button>
          </div>

          {queueApi.queue.length === 0 ? (
            <p className={styles.empty}>Queue is empty.</p>
          ) : (
            queueApi.queue.map((item) => (
              <article key={item.id} className={styles.itemCard}>
                <div className={styles.itemTop}>
                  <strong>{item.taskName || item.taskId}</strong>
                  <span className={`${styles.badge} ${styles[`tone${STATUS_TONE[item.status] || 'neutral'}`]}`}>
                    {item.status}
                  </span>
                  <span className={styles.mono}>{item.sessionId}</span>
                </div>
                <div className={styles.itemMeta}>
                  attempts {item.attempts}/{item.maxAttempts} • source {item.source} • next{' '}
                  {formatDate(item.nextRunAt)}
                  {item.runId ? ` • run ${item.runId}` : ''}
                </div>
                {item.lastError ? <div className={styles.itemError}>{item.lastError}</div> : null}
                <div className={styles.actions}>
                  {item.status === 'queued' ? (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={queueApi.busy}
                      onClick={() => queueApi.pauseItem(item.id)}
                    >
                      Pause
                    </button>
                  ) : null}
                  {item.status === 'paused' ? (
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={queueApi.busy}
                      onClick={() => queueApi.resumeItem(item.id)}
                    >
                      Resume
                    </button>
                  ) : null}
                  {['queued', 'paused', 'running'].includes(item.status) ? (
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      disabled={queueApi.busy}
                      onClick={() => {
                        if (window.confirm(`Cancel queue item "${item.taskName || item.id}"?`)) {
                          queueApi.cancelItem(item.id);
                        }
                      }}
                    >
                      Cancel
                    </button>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </div>

        <div className={styles.column}>
          <h4 className={styles.sectionTitle}>Schedules ({queueApi.schedules.length})</h4>
          <form className={styles.scheduleForm} onSubmit={handleCreateSchedule}>
            <div className={styles.inlineRow}>
              <select
                className={styles.input}
                value={scheduleTaskId}
                onChange={(e) => setScheduleTaskId(e.target.value)}
                aria-label="Task to schedule"
              >
                <option value="">Select task…</option>
                {tasks.map((task) => (
                  <option key={task.id} value={task.id}>
                    {task.name}
                  </option>
                ))}
              </select>
              <select
                className={styles.input}
                value={scheduleSessionId}
                onChange={(e) => setScheduleSessionId(e.target.value)}
                aria-label="Session for the schedule"
              >
                <option value="">Select session…</option>
                {sessionOptions}
              </select>
            </div>
            <div className={styles.inlineRow}>
              <select
                className={styles.input}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                aria-label="Schedule kind"
              >
                <option value={SCHEDULE_KINDS.ONCE}>Once</option>
                <option value={SCHEDULE_KINDS.INTERVAL}>Interval</option>
                <option value={SCHEDULE_KINDS.CRON}>Cron</option>
              </select>
              {kind === SCHEDULE_KINDS.ONCE ? (
                <input
                  type="datetime-local"
                  className={styles.input}
                  value={runAt}
                  onChange={(e) => setRunAt(e.target.value)}
                  aria-label="Run at"
                />
              ) : null}
              {kind === SCHEDULE_KINDS.INTERVAL ? (
                <input
                  type="number"
                  min="1"
                  max="10080"
                  className={styles.input}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(e.target.value)}
                  aria-label="Interval minutes"
                />
              ) : null}
              {kind === SCHEDULE_KINDS.CRON ? (
                <input
                  className={styles.input}
                  value={cronExpression}
                  onChange={(e) => setCronExpression(e.target.value)}
                  placeholder="*/30 * * * *"
                  aria-label="Cron expression"
                />
              ) : null}
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={queueApi.busy || !scheduleTaskId || !scheduleSessionId}
              >
                Schedule
              </button>
            </div>
          </form>

          {queueApi.schedules.length === 0 ? (
            <p className={styles.empty}>No schedules yet.</p>
          ) : (
            queueApi.schedules.map((schedule) => (
              <article key={schedule.id} className={styles.itemCard}>
                <div className={styles.itemTop}>
                  <strong>{schedule.taskName || schedule.taskId}</strong>
                  <span className={styles.badge}>{schedule.kind}</span>
                  <span className={styles.mono}>{schedule.sessionId}</span>
                </div>
                <div className={styles.itemMeta}>
                  {schedule.kind === 'interval'
                    ? `every ${schedule.intervalMinutes} min`
                    : schedule.kind === 'cron'
                      ? schedule.cronExpression
                      : formatDate(schedule.runAt)}
                  {' • next '}
                  {formatDate(schedule.nextRunAt)}
                  {schedule.lastRunAt ? ` • last ${formatDate(schedule.lastRunAt)}` : ''}
                </div>
                <div className={styles.actions}>
                  <label className={styles.checkItem}>
                    <input
                      type="checkbox"
                      checked={schedule.enabled}
                      onChange={(e) => queueApi.setScheduleEnabled(schedule.id, e.target.checked)}
                    />
                    enabled
                  </label>
                  <button
                    type="button"
                    className={styles.dangerBtn}
                    disabled={queueApi.busy}
                    onClick={() => {
                      if (window.confirm('Delete this schedule? Queued runs are kept.')) {
                        queueApi.deleteSchedule(schedule.id);
                      }
                    }}
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
