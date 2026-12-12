import { useMemo, useState } from 'react';
import { useAccounts } from '../hooks/useAccounts.js';
import { useSessions } from '../hooks/useSessions.js';
import styles from './AccountsPage.module.css';

const EMPTY_FORM = Object.freeze({
  name: '',
  username: '',
  email: '',
  group: '',
  notes: '',
  status: 'active',
});

export default function AccountsPage() {
  const accountsApi = useAccounts();
  const { sessions } = useSessions();

  const [formMode, setFormMode] = useState('create');
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [createPassword, setCreatePassword] = useState('');
  const [credentialTargetId, setCredentialTargetId] = useState(null);
  const [credentialDraft, setCredentialDraft] = useState('');
  const [linkChoice, setLinkChoice] = useState({});
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const linkedByAccount = useMemo(() => {
    const map = new Map();
    for (const session of sessions) {
      if (!session.accountId) continue;
      if (!map.has(session.accountId)) map.set(session.accountId, []);
      map.get(session.accountId).push(session);
    }
    return map;
  }, [sessions]);

  const linkableSessions = sessions.filter((session) => !session.accountId);

  function updateField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function resetForm() {
    setFormMode('create');
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
    setCreatePassword('');
  }

  function startEdit(account) {
    setFormMode('edit');
    setEditingId(account.id);
    setConfirmDeleteId(null);
    setForm({
      name: account.name,
      username: account.username,
      email: account.email,
      group: account.group,
      notes: account.notes,
      status: account.status,
    });
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (accountsApi.busy || !form.name.trim()) return;
    const result = await accountsApi.createAccount({
      ...form,
      password: createPassword || undefined,
    });
    setCreatePassword('');
    if (result.ok) resetForm();
  }

  async function handleUpdate(e) {
    e.preventDefault();
    if (accountsApi.busy || !editingId || !form.name.trim()) return;
    const result = await accountsApi.updateAccount(editingId, form);
    if (result.ok) resetForm();
  }

  async function handleSaveCredential(accountId) {
    if (!credentialDraft) return;
    const result = await accountsApi.setCredential(accountId, credentialDraft);
    setCredentialDraft('');
    if (result.ok) setCredentialTargetId(null);
  }

  const formTitle =
    formMode === 'edit'
      ? `Edit account${accountsApi.accounts.find((a) => a.id === editingId) ? `: ${accountsApi.accounts.find((a) => a.id === editingId).name}` : ''}`
      : 'New account';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>Accounts</h2>
          <p className={styles.subtitle}>
            Account records, groups and optional OS-encrypted credentials. Credential values are
            never shown or exported.
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={accountsApi.busy}
            onClick={accountsApi.exportAccounts}
          >
            Export metadata
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={accountsApi.busy}
            onClick={accountsApi.importAccounts}
          >
            Import metadata
          </button>
          <button
            type="button"
            className={styles.secondaryBtn}
            disabled={accountsApi.busy}
            onClick={accountsApi.refresh}
          >
            Refresh
          </button>
        </div>
      </header>

      {accountsApi.error ? (
        <div className={styles.errorBanner} role="alert">
          <span>{accountsApi.error}</span>
          <button type="button" className={styles.dismissBtn} onClick={accountsApi.clearError}>
            Dismiss
          </button>
        </div>
      ) : null}

      {accountsApi.notice ? (
        <div className={styles.successBanner} role="status">
          <span>{accountsApi.notice}</span>
          <button type="button" className={styles.dismissBtn} onClick={accountsApi.clearNotice}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className={styles.filters}>
        <input
          type="search"
          className={styles.searchInput}
          placeholder="Search name, username, email or group"
          value={accountsApi.search}
          onChange={(e) => accountsApi.setSearch(e.target.value)}
          aria-label="Search accounts"
        />
        <select
          className={styles.select}
          value={accountsApi.groupFilter}
          onChange={(e) => accountsApi.setGroupFilter(e.target.value)}
          aria-label="Filter by group"
        >
          <option value="">All groups</option>
          {accountsApi.groups.map((group) => (
            <option key={group} value={group}>
              {group}
            </option>
          ))}
        </select>
        {accountsApi.search || accountsApi.groupFilter ? (
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => {
              accountsApi.setSearch('');
              accountsApi.setGroupFilter('');
            }}
          >
            Clear filters
          </button>
        ) : null}
      </div>

      <div className={styles.layout}>
        <section className={styles.listSection}>
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionTitle}>Account records ({accountsApi.accounts.length})</h3>
          </div>

          {accountsApi.loading ? (
            <p className={styles.emptyState}>Loading accounts...</p>
          ) : accountsApi.accounts.length === 0 ? (
            <p className={styles.emptyState}>
              No accounts match. Create one on the right, or import a metadata file.
            </p>
          ) : (
            accountsApi.accounts.map((account) => {
              const linked = linkedByAccount.get(account.id) || [];
              return (
                <article key={account.id} className={styles.accountCard}>
                  <div className={styles.accountTop}>
                    <div className={styles.accountHeading}>
                      <h4 className={styles.accountName}>{account.name}</h4>
                      <span className={styles.groupBadge}>{account.group || 'Ungrouped'}</span>
                      {account.status === 'disabled' ? (
                        <span className={styles.disabledBadge}>Disabled</span>
                      ) : null}
                    </div>
                    <span
                      className={account.hasCredential ? styles.vaultOn : styles.vaultOff}
                      title={
                        account.hasCredential
                          ? 'A credential is stored in the OS-encrypted vault'
                          : 'No credential stored'
                      }
                    >
                      {account.hasCredential ? 'Vault: stored' : 'No credential'}
                    </span>
                  </div>

                  <dl className={styles.accountMeta}>
                    <div>
                      <dt>Username</dt>
                      <dd>{account.username || '-'}</dd>
                    </div>
                    <div>
                      <dt>Email</dt>
                      <dd>{account.email || '-'}</dd>
                    </div>
                    <div>
                      <dt>Linked</dt>
                      <dd>{linked.length > 0 ? linked.map((s) => s.name).join(', ') : 'No sessions'}</dd>
                    </div>
                  </dl>

                  {account.notes ? <p className={styles.accountNotes}>{account.notes}</p> : null}

                  <div className={styles.inlineRow}>
                    <select
                      className={styles.select}
                      value={linkChoice[account.id] || ''}
                      onChange={(e) =>
                        setLinkChoice((prev) => ({ ...prev, [account.id]: e.target.value }))
                      }
                      aria-label={`Link a session to ${account.name}`}
                    >
                      <option value="">Link a session…</option>
                      {linkableSessions.map((session) => (
                        <option key={session.id} value={session.id}>
                          {session.name} ({session.status})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={!linkChoice[account.id] || accountsApi.busy}
                      onClick={() => {
                        accountsApi.linkSession(account.id, linkChoice[account.id]);
                        setLinkChoice((prev) => ({ ...prev, [account.id]: '' }));
                      }}
                    >
                      Link
                    </button>
                    {linked.map((session) => (
                      <button
                        key={session.id}
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={accountsApi.busy}
                        onClick={() => accountsApi.unlinkSession(session.id)}
                      >
                        Unlink {session.name}
                      </button>
                    ))}
                  </div>

                  <div className={styles.accountActions}>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => startEdit(account)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => {
                        setCredentialTargetId(account.id);
                        setCredentialDraft('');
                      }}
                    >
                      {account.hasCredential ? 'Replace password…' : 'Set password…'}
                    </button>
                    {account.hasCredential ? (
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        disabled={accountsApi.busy}
                        onClick={() => accountsApi.clearCredential(account.id)}
                      >
                        Clear password
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={styles.dangerBtn}
                      onClick={() => setConfirmDeleteId(account.id)}
                    >
                      Delete
                    </button>
                  </div>

                  {credentialTargetId === account.id ? (
                    <div className={styles.credentialRow}>
                      <input
                        type="password"
                        className={styles.input}
                        placeholder="Password (stored in the OS vault)"
                        value={credentialDraft}
                        autoComplete="new-password"
                        onChange={(e) => setCredentialDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={accountsApi.busy || !credentialDraft}
                        onClick={() => handleSaveCredential(account.id)}
                      >
                        Save to vault
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => setCredentialTargetId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : null}

                  {confirmDeleteId === account.id ? (
                    <div className={styles.confirmBar}>
                      <span>
                        Delete &ldquo;{account.name}&rdquo;? Its vault credential is removed and{' '}
                        {linked.length} linked session(s) are unlinked. This cannot be undone.
                      </span>
                      <div className={styles.confirmActions}>
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={styles.dangerBtn}
                          disabled={accountsApi.busy}
                          onClick={() => {
                            accountsApi.deleteAccount(account.id);
                            setConfirmDeleteId(null);
                          }}
                        >
                          Delete account
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </section>

        <aside className={styles.formSection}>
          <h3 className={styles.sectionTitle}>{formTitle}</h3>
          <form className={styles.form} onSubmit={formMode === 'edit' ? handleUpdate : handleCreate}>
            <label className={styles.field}>
              <span>Name *</span>
              <input
                className={styles.input}
                value={form.name}
                maxLength={60}
                onChange={(e) => updateField('name', e.target.value)}
                required
              />
            </label>
            <label className={styles.field}>
              <span>Username</span>
              <input
                className={styles.input}
                value={form.username}
                maxLength={120}
                onChange={(e) => updateField('username', e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Email</span>
              <input
                className={styles.input}
                type="email"
                value={form.email}
                maxLength={160}
                onChange={(e) => updateField('email', e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Group</span>
              <input
                className={styles.input}
                value={form.group}
                maxLength={40}
                onChange={(e) => updateField('group', e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Notes</span>
              <textarea
                className={styles.textarea}
                value={form.notes}
                maxLength={500}
                rows={3}
                onChange={(e) => updateField('notes', e.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>Status</span>
              <select
                className={styles.select}
                value={form.status}
                onChange={(e) => updateField('status', e.target.value)}
              >
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
            </label>

            {formMode === 'create' ? (
              <label className={styles.field}>
                <span>Password (optional, stored in the OS vault)</span>
                <input
                  className={styles.input}
                  type="password"
                  value={createPassword}
                  autoComplete="new-password"
                  onChange={(e) => setCreatePassword(e.target.value)}
                />
              </label>
            ) : null}

            <div className={styles.formActions}>
              <button type="submit" className={styles.primaryBtn} disabled={accountsApi.busy}>
                {formMode === 'edit' ? 'Save changes' : 'Create account'}
              </button>
              {formMode === 'edit' ? (
                <button type="button" className={styles.secondaryBtn} onClick={resetForm}>
                  Cancel
                </button>
              ) : null}
            </div>
          </form>

          <p className={styles.vaultNote}>
            The vault uses Electron safeStorage (DPAPI on Windows). Values are write-only from
            this screen: they are stored, never displayed. Metadata export never includes them.
          </p>
        </aside>
      </div>
    </div>
  );
}
