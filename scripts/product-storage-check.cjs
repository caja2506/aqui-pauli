'use strict';

// Only the Firebase default bucket of the existing project. No IAM, billing,
// database, public access policy or security rules changes.
const requireFromFunctions = require('node:module').createRequire(require.resolve('../functions/package.json'));
const { initializeApp, cert } = requireFromFunctions('firebase-admin/app');
const { getStorage, getDownloadURL } = requireFromFunctions('firebase-admin/storage');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const project = 'aqui-pauli';
const expected = project + '.firebasestorage.app';
const endpoint = 'https://firebasestorage.googleapis.com/v1alpha/projects/' + project + '/defaultBucket';
let phase = 'credentials';
const permitted = value => /^[a-zA-Z0-9_-]{1,48}$/.test(String(value)) ? String(value) : 'unknown';

async function check() {
  const account = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  if (account.project_id !== project || account.type !== 'service_account') throw Error();
  const credential = cert(account);
  const app = initializeApp({ projectId: project, credential, storageBucket: expected });
  const headers = { Authorization: 'Bearer ' + (await credential.getAccessToken()).access_token, 'Content-Type': 'application/json' };
  async function api(url, data) {
    const res = await fetch(url, { headers, method: data ? 'POST' : 'GET',
      body: data && JSON.stringify(data), signal: AbortSignal.timeout(30000) });
    const result = await res.json();
    const reason = result.error?.details?.find(d => d.reason)?.reason;
    if (!res.ok) console.log('Storage check', phase, res.status, permitted(result.error?.status), permitted(reason));
    return { status: res.status, reason, result };
  }

  phase = 'default-bucket';
  let info = await api(endpoint);
  if (info.status === 403 && info.reason === 'SERVICE_DISABLED') {
    phase = 'enable-firebase-storage';
    const operation = await api('https://serviceusage.googleapis.com/v1/projects/1030890568878' +
      '/services/firebasestorage.googleapis.com:enable', {});
    if (operation.status !== 200) throw Error();
    for (let i = 0; i < 10 && info.reason === 'SERVICE_DISABLED'; i++) {
      await delay(6000);
      info = await api(endpoint);
    }
  }
  if (info.status === 404 && info.result.error?.status === 'NOT_FOUND') {
    phase = 'create-default-bucket';
    info = await api(endpoint, { location: 'US-CENTRAL1' });
    if (info.status === 409) info = await api(endpoint);
  }
  // A deployment identity can have Storage access without having the separate
  // Firebase permission to manage the default bucket. Never create on 403.
  if (info.status === 403 && info.reason === 'IAM_PERMISSION_DENIED') {
    phase = 'existing-bucket-metadata';
    const gcs = await api('https://storage.googleapis.com/storage/v1/b/' + expected +
      '?fields=name,location,storageClass,projectNumber');
    if (gcs.status !== 200) {
      phase = 'linked-storage-rules';
      const rules = await api('https://firebaserules.googleapis.com/v1/projects/' + project +
        '/releases/firebase.storage/' + expected);
      console.log('Storage check bucket rules status', rules.status);
      phase = 'existing-bucket-metadata';
      throw Error();
    }
    if (String(gcs.result.projectNumber) !== '1030890568878' || gcs.result.storageClass !== 'STANDARD') throw Error();
    info = { status: 200, result: { location: gcs.result.location, bucket: gcs.result } };
  }
  if (![200, 201].includes(info.status)) throw Error();
  const region = info.result.location?.toUpperCase();
  console.log('Storage check default bucket location', permitted(region));
  if (!['US-CENTRAL1', 'US-EAST1', 'US-WEST1'].includes(region)
      || info.result.bucket?.name?.split('/').at(-1) !== expected) throw Error();
  phase = 'temporary-upload';
  const file = getStorage(app).bucket().file('product-images/_check/' + randomUUID() + '.jpg');
  const bytes = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCKAC4f/9k=', 'base64');
  await file.save(bytes, { resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
    metadata: { contentType: 'image/jpeg', cacheControl: 'no-store', metadata: { firebaseStorageDownloadTokens: randomUUID() } } });
  try {
    phase = 'temporary-image-download';
    const res = await fetch(await getDownloadURL(file), { signal: AbortSignal.timeout(15000) });
    if (!res.ok || !bytes.equals(Buffer.from(await res.arrayBuffer()))) throw Error();
    console.log('Storage check JPEG round trip OK');
  } finally {
    const previous = phase;
    phase = 'temporary-image-cleanup';
    await file.delete({ ifGenerationMatch: file.metadata.generation });
    phase = previous;
    console.log('Storage check temporary object removed');
  }
}
check().catch(err => {
  console.error('::error::Storage check failed at ' + phase + ' (' + permitted(err.code) + ')');
  process.exitCode = 1;
});
