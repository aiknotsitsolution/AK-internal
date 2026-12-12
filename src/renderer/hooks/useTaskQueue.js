import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Persistent queue and schedule state with pause/resume/cancel actions.
 * Polls because queue changes have no dedicated push channel.
 */
export function useTaskQueue({ pollMs = 4000 } = {}) {
  const [queue, setQueue] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const state = await api.getTaskQueueState();
      setQueue(Array.isArray(state?.queue) ? state.queue : []);
      setSchedules(Array.isArray(state?.schedules) ? state.schedules : []);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [refresh, pollMs]);

  const run = useCallback(
    async (action, message) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await action();
        if (message) setNotice(message);
        await refresh();
        return { ok: true, result };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(false);
      }
    },
    [refresh]
  );

  return {
    queue,
    schedules,
    busy,
    error,
    notice,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
    refresh,
    enqueueTask: (payload) => run(() => api.enqueueTask(payload), 'Task added to the queue.'),
    cancelItem: (queueId) => run(() => api.cancelTaskQueueItem(queueId), 'Queue item cancelled.'),
    pauseItem: (queueId) => run(() => api.pauseTaskQueueItem(queueId), 'Queue item paused.'),
    resumeItem: (queueId) => run(() => api.resumeTaskQueueItem(queueId), 'Queue item resumed.'),
    createSchedule: (payload) =>
      run(() => api.createTaskSchedule(payload), 'Schedule created.'),
    setScheduleEnabled: (scheduleId, enabled) =>
      run(
        () => api.setTaskScheduleEnabled(scheduleId, enabled),
        enabled ? 'Schedule enabled.' : 'Schedule disabled.'
      ),
    deleteSchedule: (scheduleId) =>
      run(() => api.deleteTaskSchedule(scheduleId), 'Schedule deleted.'),
  };
}
