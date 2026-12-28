'use strict';

// No service account key or product data. The identity of this workflow can
// only request a round trip of the built-in test image, not a product upload.
const endpoint = 'https://us-central1-aqui-pauli.cloudfunctions.net/uploadProductPhoto';
const { setTimeout: delay } = require('node:timers/promises');
async function check() {
  const tokenUrl = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  tokenUrl.searchParams.set('audience', endpoint + '/storage-check');
  const response = await fetch(tokenUrl, {
    headers: { Authorization: 'Bearer ' + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error();
  const { value } = await response.json();
  if (!value) throw Error();
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { storageCheck: value } }), signal: AbortSignal.timeout(55000),
    });
    if ((res.status === 404 || res.status === 503) && attempt < 2) {
      await delay(9000);
      continue;
    }
    const safe = x => /^[A-Za-z0-9_-]{1,42}$/.test(x || '') ? x : 'unknown';
    console.log('Storage check HTTP', res.status);
    const data = await res.json();
    if (!res.ok || !data.result?.verified) {
      console.log('Storage check stage', safe(data.error?.details?.phase), safe(data.error?.details?.code));
      throw Error();
    }
    console.log('Storage check location', safe(data.result.region), safe(data.result.storageClass));
    console.log('Storage check JPEG upload, download and cleanup OK');
    return;
  }
}
check().catch(() => {
  console.error('::error::Could not verify the application image upload');
  process.exitCode = 1;
});
