// A stand-in for Google sign-in on this machine: tests and local runs only, never a server.
//   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node scripts/fake-google.mjs 9999
// then start the dashboard with GOOGLE_OIDC_ISSUER=http://localhost:9999. The sign-in page it shows lets you
// type any account. `answer` (or POST /answer) sets what the next sign-in returns, wrong tokens included.
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

export async function startFakeGoogle({ port = 0, clientId, clientSecret }) {
  const good = await generateKeyPair('RS256');
  const wrong = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(good.publicKey), kid: 'one', alg: 'RS256', use: 'sig' };
  const codes = new Map();
  let issuer = '';
  /** @type {{ answer: any, issuer: string, codes: Map<string, any>, close: () => void }} */
  const fake = { answer: null, issuer: '', codes, close: () => server.close() };

  async function idToken(grant) {
    const now = Math.floor(Date.now() / 1000);
    const { wrongKey, unsigned, exp, ...claims } = grant.answer;
    const body = { iss: issuer, aud: clientId, azp: clientId, nonce: grant.nonce, email_verified: true, iat: now, exp: now + 3600 + (exp ?? 0), ...claims };
    if (unsigned) return `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(body)).toString('base64url')}.`;
    return new SignJWT(body).setProtectedHeader({ alg: 'RS256', kid: 'one' }).sign(wrongKey ? wrong.privateKey : good.privateKey);
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, issuer);
    const json = (status, value) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
    let text = '';
    for await (const chunk of request) text += chunk;
    if (url.pathname === '/.well-known/openid-configuration') {
      return json(200, { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    }
    if (url.pathname === '/keys') return json(200, { keys: [jwk] });
    if (url.pathname === '/answer') { fake.answer = JSON.parse(text); return json(200, {}); }
    if (url.pathname === '/authorize') {
      const query = url.searchParams;
      const typed = query.get('email');
      const answer = fake.answer ?? (typed && { sub: `fake-${typed}`, email: typed, ...(query.get('hd') ? { hd: query.get('hd') } : {}) });
      if (!answer) {
        const hidden = [...query].map(([name, value]) => `<input type="hidden" name="${name}" value="${value.replace(/[&"<]/g, (c) => `&#${c.charCodeAt(0)};`)}">`).join('');
        response.writeHead(200, { 'Content-Type': 'text/html' });
        return response.end(`<h1>Fake Google</h1><form>${hidden}<input name="email" placeholder="email"> <input name="hd" placeholder="company domain (optional)"> <button>Continue</button></form>`);
      }
      const code = randomUUID();
      codes.set(code, { answer, nonce: query.get('nonce'), challenge: query.get('code_challenge'), redirect: query.get('redirect_uri') });
      const back = new URL(query.get('redirect_uri'));
      back.searchParams.set('code', code);
      back.searchParams.set('state', query.get('state'));
      response.writeHead(302, { Location: back.href });
      return response.end();
    }
    if (url.pathname === '/token') {
      const body = new URLSearchParams(text);
      const grant = codes.get(body.get('code'));
      codes.delete(body.get('code'));
      const verified = grant && createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url') === grant.challenge;
      if (!verified || body.get('redirect_uri') !== grant.redirect || body.get('client_id') !== clientId || body.get('client_secret') !== clientSecret) {
        return json(400, { error: 'invalid_grant' });
      }
      return json(200, { id_token: await idToken(grant), access_token: 'unused', token_type: 'Bearer' });
    }
    return json(404, {});
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  issuer = fake.issuer = `http://localhost:${server.address().port}`;
  return fake;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { issuer } = await startFakeGoogle({ port: Number(process.argv[2] ?? 9999), clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET });
  console.log(`fake Google on ${issuer}`);
}
