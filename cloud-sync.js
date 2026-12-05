export function setupCloud(api, workspace) {
  const button = document.querySelector('#open-cloud');
  const dialog = document.querySelector('#cloud-dialog');
  const status = document.querySelector('#cloud-status');
  const warning = document.querySelector('#cloud-warning');
  const signIn = document.querySelector('#cloud-sign-in');
  const signOut = document.querySelector('#cloud-sign-out');
  const retry = document.querySelector('#cloud-retry');
  const reload = document.querySelector('#cloud-reload');
  let session;
  let account;
  let enabled = false;
  let stopWatching;

  function display(message, error = false) {
    status.textContent = message;
    workspace.status(message);
    warning.hidden = !error;
    warning.textContent = error ? message : '';
  }

  function buttons() {
    signIn.hidden = Boolean(session);
    signOut.hidden = !session;
    retry.hidden = !session?.failure || session.failure === 'taskflow/conflict';
    reload.hidden = session?.failure !== 'taskflow/conflict';
  }

  function problem(state, error) {
    if (session !== state) return;
    state.failure = error?.code || 'taskflow/read';
    const message = {
      'taskflow/conflict': 'Another device saved changes first. Download a backup of your unsynced changes, then load the cloud version.',
      'taskflow/size': 'The workspace is too large to sync. Your changes are available to download as a backup.',
      'permission-denied': 'Cloud access was denied. Check the Firestore rules for this project.',
    }[state.failure] || 'Cloud sync could not finish. Retry sync when your connection is available.';
    display(message, true);
    buttons();
    return message;
  }

  async function refresh(state, discardPending = false) {
    if (state.reading || state.writing || (state.pending && !discardPending) || !workspace.canRefresh()) return;
    state.reading = true;
    try {
      const remote = await api.read(state.uid);
      if (session !== state || state.writing || (state.pending && !discardPending) || !workspace.canRefresh()) return;
      if (remote && !workspace.valid(remote.data)) throw new Error('Invalid cloud workspace');
      state.failure = undefined;
      state.ready = true;
      if (!state.active || (remote && remote.revision !== state.revision) || discardPending) {
        state.pending = undefined;
        state.revision = remote?.revision ?? 0;
        state.active = true;
        workspace.apply(remote?.data ?? workspace.empty());
      }
      display('Signed in as ' + state.email + '. Changes sync across devices.');
      buttons();
    } catch (error) {
      problem(state, error);
    } finally {
      state.reading = false;
    }
  }

  async function flush(state) {
    if (state.writing || !state.pending || state.failure) return;
    state.writing = true;
    let saving;
    try {
      while (session === state && state.pending) {
        saving = state.pending;
        state.pending = undefined;
        display('Saving changes to your account…');
        state.revision = await api.write(state.uid, state.revision, saving);
      }
      if (session === state) display('Changes saved to your account.');
    } catch (error) {
      state.pending ??= saving;
      problem(state, error);
    } finally {
      state.writing = false;
      if (session === state && state.observed > state.revision && !state.pending && !state.failure) {
        void refresh(state);
      }
    }
  }

  function queue(data) {
    if (!session?.active) return;
    session.pending = JSON.stringify(data);
    void flush(session);
  }

  async function replace(data) {
    const state = session;
    if (!state?.active) return 'Sign in and wait for your cloud board to load.';
    if (state.writing || state.pending) return 'Finish syncing your current changes before restoring.';
    if (state.failure) return 'Resolve the sync error in Cloud account before restoring.';
    state.writing = true;
    try {
      state.revision = await api.write(state.uid, state.revision, JSON.stringify(data));
      if (session !== state) return 'The account changed during restore.';
      display('Changes saved to your account.');
      return '';
    } catch (error) {
      return problem(state, error) || 'The account changed during restore.';
    } finally {
      state.writing = false;
    }
  }

  function watch(state) {
    stopWatching?.();
    stopWatching = api.watch(state.uid, revision => {
      state.observed = Math.max(state.observed, revision);
      if (revision > state.revision && !state.failure) void refresh(state);
    }, error => problem(state, error));
  }

  function refreshIfChanged() {
    if (session && !session.failure && (!session.ready || session.observed > session.revision)) void refresh(session);
  }

  function openAccount() {
    stopWatching?.();
    stopWatching = undefined;
    session = enabled && account ?
      { uid: account.uid, email: account.email || 'Google account', revision: 0, observed: 0 } : undefined;
    if (enabled) workspace.leave();
    buttons();
    display(session ? 'Loading your cloud board…' : 'Open Cloud account to sign in with Google.');
    if (!session) return;
    watch(session);
    void refresh(session);
  }

  api.observeAccount(user => {
    account = user;
    if (enabled) openAccount();
  });

  function setEnabled(value) {
    enabled = value;
    openAccount();
  }

  button.addEventListener('click', () => dialog.showModal());
  signIn.addEventListener('click', async () => {
    try {
      await api.signIn();
    } catch (error) {
      const message = error?.code === 'auth/unauthorized-domain' ?
        'Add this site to Firebase Authentication’s authorized domains.' :
        'Google sign-in did not finish. Open Taskflow in a browser and try again.';
      display(message);
    }
  });
  signOut.addEventListener('click', async () => {
    if ((session?.pending || session?.writing) &&
        !window.confirm('Some changes are not confirmed in the cloud. Sign out anyway?')) return;
    try {
      await api.signOut();
    } catch {
      display('Could not sign out. Try again.');
    }
  });
  retry.addEventListener('click', () => {
    if (!session) return;
    session.failure = undefined;
    buttons();
    watch(session);
    if (session.pending) void flush(session);
    else void refresh(session);
  });
  reload.addEventListener('click', () => {
    if (session && window.confirm('Replace the unsynced changes in this tab with the cloud version?')) {
      void refresh(session, true);
    }
  });
  window.addEventListener('focus', () => {
    if (session && !session.failure) void refresh(session);
  });
  document.addEventListener('close', refreshIfChanged, true);
  window.addEventListener('beforeunload', event => {
    if (!session?.pending && !session?.writing) return;
    event.preventDefault();
    event.returnValue = '';
  });

  return { queue, replace, refreshIfChanged, setEnabled, hasUnsavedChanges: () => Boolean(session?.pending || session?.writing) };
}
