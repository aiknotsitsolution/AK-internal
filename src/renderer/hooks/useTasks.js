import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';

function errorMessage(err) {
  const raw = String((err && err.message) || err || 'Unknown error');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
}

/**
 * Task definitions, validation and run history. Execution is not part of the
 * Task Manager (Automation Engine is CF-09).
 */
export function useTasks() {
  const [tasks, setTasks] = useState([]);
  const [search, setSearch] = useState('');
  const [runs, setRuns] = useState([]);
  const [runsTaskId, setRunsTaskId] = useState(null);
  const [activeRuns, setActiveRuns] = useState([]);
  const previousActiveCount = useRef(0);
  const [validation, setValidation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const list = await api.listTasks({ search });
      setTasks(Array.isArray(list) ? list : []);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [search]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    let unsubscribe = () => {};
    try {
      unsubscribe = api.onTasksChanged(() => {
        refresh();
      });
    } catch {
      // Bridge unavailable in a plain browser preview.
    }
    return () => unsubscribe();
  }, [refresh]);

  useEffect(() => {
    let unsubscribe = () => {};
    try {
      unsubscribe = api.onTaskRunsChanged((list) => {
        setActiveRuns(Array.isArray(list) ? list : []);
      });
    } catch {
      // Bridge unavailable.
    }
    api
      .listActiveTaskRuns()
      .then((list) => setActiveRuns(Array.isArray(list) ? list : []))
      .catch(() => {});
    return () => unsubscribe();
  }, []);

  // When an active run finishes, refresh the history of the shown task.
  useEffect(() => {
    if (activeRuns.length < previousActiveCount.current && runsTaskId) {
      api
        .listTaskRuns({ taskId: runsTaskId, limit: 50 })
        .then((list) => setRuns(Array.isArray(list) ? list : []))
        .catch(() => {});
    }
    previousActiveCount.current = activeRuns.length;
  }, [activeRuns, runsTaskId]);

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
    tasks,
    search,
    setSearch,
    runs,
    runsTaskId,
    activeRuns,
    validation,
    busy,
    error,
    notice,
    clearError: () => setError(null),
    clearNotice: () => setNotice(null),
    clearValidation: () => setValidation(null),
    refresh,
    getTask: (taskId) => api.getTask(taskId),
    createTask: (payload) => run(() => api.createTask(payload), 'Task created.'),
    updateTask: (taskId, payload) => run(() => api.updateTask(taskId, payload), 'Task updated.'),
    deleteTask: (taskId) =>
      run(() => api.deleteTask(taskId), 'Task deleted. Run history is preserved.'),
    duplicateTask: (taskId) => run(() => api.duplicateTask(taskId), 'Task duplicated.'),
    validateTask: async (taskId) => {
      setValidation(null);
      try {
        const result = await api.validateTask(taskId);
        setValidation(result);
        return result;
      } catch (err) {
        setError(errorMessage(err));
        return null;
      }
    },
    loadRuns: async (taskId) => {
      setRunsTaskId(taskId);
      try {
        setRuns(await api.listTaskRuns({ taskId, limit: 50 }));
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    runTask: async (taskId, sessionId) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const result = await api.runTask(taskId, { sessionId });
        setNotice(`Run started on session ${sessionId}.`);
        return { ok: true, result };
      } catch (err) {
        const msg = errorMessage(err);
        setError(msg);
        return { ok: false, error: msg };
      } finally {
        setBusy(false);
      }
    },
    cancelRun: async (runId) => {
      try {
        await api.cancelTaskRun(runId);
        setNotice(`Cancellation requested for ${runId}.`);
      } catch (err) {
        setError(errorMessage(err));
      }
    },
  };
}
