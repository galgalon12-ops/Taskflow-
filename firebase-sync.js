const sdkBase = 'https://www.gstatic.com/firebasejs/13.4.0/';
const maxChunks = 48;
const chunkLength = 160_000;
const maxWorkspaceBytes = 7 * 1024 * 1024;

export function splitWorkspace(workspace) {
  if (new TextEncoder().encode(workspace).length > maxWorkspaceBytes) {
    const error = new Error('Workspace exceeds the cloud sync size limit.');
    error.code = 'taskflow/size';
    throw error;
  }
  const chunks = [];
  for (let start = 0; start < workspace.length;) {
    let end = Math.min(start + chunkLength, workspace.length);
    const last = workspace.charCodeAt(end - 1);
    if (end < workspace.length && last >= 0xD800 && last <= 0xDBFF) end -= 1;
    chunks.push(workspace.slice(start, end));
    start = end;
  }
  return chunks;
}

export async function connectFirebase(config) {
  const [appSdk, authSdk, dbSdk] = await Promise.all([
    import(sdkBase + 'firebase-app.js'),
    import(sdkBase + 'firebase-auth.js'),
    import(sdkBase + 'firebase-firestore.js'),
  ]);
  const app = appSdk.initializeApp(config);
  const auth = authSdk.initializeAuth(app, {
    persistence: authSdk.browserSessionPersistence,
    popupRedirectResolver: authSdk.browserPopupRedirectResolver,
  });
  const database = dbSdk.getFirestore(app);
  return {
    ...createFirestoreWorkspace(dbSdk, database),
    observeAccount: callback => authSdk.onAuthStateChanged(auth, callback),
    signIn: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
    signOut: () => authSdk.signOut(auth),
  };
}

export function createFirestoreWorkspace(dbSdk, database) {
  const headerFor = uid => dbSdk.doc(database, 'taskflowWorkspaces', uid);
  const chunkFor = (header, index) => dbSdk.doc(header, 'chunks', String(index));

  function readHeader(snapshot) {
    if (!snapshot.exists()) return { revision: 0, count: 0 };
    const { revision, count } = snapshot.data();
    if (!Number.isSafeInteger(revision) || revision < 1 ||
        !Number.isInteger(count) || count < 1 || count > maxChunks) {
      throw new Error('Invalid cloud workspace metadata');
    }
    return { revision, count };
  }

  return {
    watch(uid, next, fail) {
      return dbSdk.onSnapshot(headerFor(uid), { includeMetadataChanges: true }, snapshot => {
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
        try {
          next(readHeader(snapshot).revision);
        } catch (error) {
          fail(error);
        }
      }, fail);
    },
    read(uid) {
      const header = headerFor(uid);
      return dbSdk.runTransaction(database, async transaction => {
        const { revision, count } = readHeader(await transaction.get(header));
        if (!revision) return null;
        const snapshots = await Promise.all(Array.from({ length: count }, (_, index) =>
          transaction.get(chunkFor(header, index))));
        const chunks = snapshots.map(snapshot => snapshot.data()?.data);
        if (chunks.some(chunk => typeof chunk !== 'string')) throw new Error('Incomplete cloud workspace');
        return { revision, data: JSON.parse(chunks.join('')) };
      });
    },
    write(uid, expected, workspace) {
      const header = headerFor(uid);
      const chunks = splitWorkspace(workspace);
      return dbSdk.runTransaction(database, async transaction => {
        const { revision, count } = readHeader(await transaction.get(header));
        if (revision !== expected) {
          const error = new Error('Workspace was edited on another device.');
          error.code = 'taskflow/conflict';
          throw error;
        }
        chunks.forEach((data, index) => transaction.set(chunkFor(header, index), { data }));
        for (let index = chunks.length; index < count; index += 1) {
          transaction.delete(chunkFor(header, index));
        }
        transaction.set(header, { revision: revision + 1, count: chunks.length });
        return revision + 1;
      });
    },
  };
}
