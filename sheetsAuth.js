function pemToArrayBuffer(rawPem) {
  const pem = rawPem
    .replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const base64 = pem.split('\n')
    .filter(line => {
      const trimmed = line.trim();
      return trimmed.length > 0 && /^[A-Za-z0-9+/=]+$/.test(trimmed);
    })
    .join('');
  if (!base64) throw new Error('PEM parsing failed');

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function b64url(obj) {
  const json = typeof obj === 'string' ? obj : JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  bytes.forEach(byte => bin += String.fromCharCode(byte));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getAccessToken(env, requestContext = null) {
  if (requestContext?.accessTokenPromise) return requestContext.accessTokenPromise;
  const promise = requestAccessToken(env);
  if (requestContext) {
    requestContext.accessTokenPromise = promise.catch(error => {
      requestContext.accessTokenPromise = null;
      throw error;
    });
    return requestContext.accessTokenPromise;
  }
  return promise;
}

async function requestAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url({ alg: 'RS256', typ: 'JWT' });
  const payload = b64url({
    iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now
  });

  const signingInput = `${header}.${payload}`;
  const keyBuffer = pemToArrayBuffer(env.GOOGLE_PRIVATE_KEY);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput)
  );
  let sigBin = '';
  new Uint8Array(sigBuffer).forEach(byte => sigBin += String.fromCharCode(byte));
  const sig = btoa(sigBin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${signingInput}.${sig}`
  });
  const data = await res.json();
  if (!data.access_token) throw new Error('OAuth failed: ' + JSON.stringify(data));
  return data.access_token;
}
