const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
function load(file, mocks, isDev = false) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', '__DEV__', code)(name => mocks[name] ?? require(name), module, module.exports, isDev);
  return module.exports;
}
test('cold start is locked; successful unlock is bound to an account', () => {
  const lock = load('auth/appLock.ts', { react: {} });
  assert.equal(lock.unlockedAccount(), null);
  assert.equal(lock.unlockApp('alice', lock.lockGeneration()), true);
  assert.equal(lock.unlockedAccount(), 'alice');
  lock.lockApp();
  assert.equal(lock.unlockedAccount(), null);
});
test('backgrounding or sign-out invalidates an in-flight unlock', () => {
  const lock = load('auth/appLock.ts', { react: {} });
  const attempt = lock.lockGeneration();
  lock.lockApp();
  assert.equal(lock.unlockApp('alice', attempt), false);
  assert.equal(lock.unlockedAccount(), null);
});
test('development follows the current Expo LAN host and honors an explicit gateway', () => {
  const oldUrl = process.env.EXPO_PUBLIC_API_URL;
  const gatewayFor = (hostUri, isDev = true) => load('auth/session.ts', {
    'expo-constants': { __esModule: true, default: { expoConfig: { hostUri } } },
    'react-native': { Platform: { OS: 'android' } },
    react: {},
    './appLock': {},
    '../storage/deviceStorage': {},
  }, isDev).gateway;

  try {
    delete process.env.EXPO_PUBLIC_API_URL;
    assert.equal(gatewayFor('10.174.56.252:8081'), 'http://10.174.56.252:8080');
    assert.equal(gatewayFor('192.168.1.10:8082'), 'http://192.168.1.10:8080');
    assert.equal(gatewayFor('localhost:8081'), 'http://localhost:8080');
    assert.equal(gatewayFor('[fd00::1]:8081'), 'http://[fd00::1]:8080');
    assert.equal(gatewayFor('test.exp.direct:80'), undefined);
    assert.equal(gatewayFor('192.168.1.10:8081', false), undefined);

    process.env.EXPO_PUBLIC_API_URL = '';
    assert.equal(gatewayFor('192.168.1.10:8081'), 'http://192.168.1.10:8080');
    process.env.EXPO_PUBLIC_API_URL = 'https://wallet.test/';
    assert.equal(gatewayFor('192.168.1.10:8081'), 'https://wallet.test');
    assert.equal(gatewayFor(undefined, false), 'https://wallet.test');
  } finally {
    if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = oldUrl;
  }
});
test('saved session restores locked without another account login; sign-out clears it', async () => {
  const lock = load('auth/appLock.ts', { react: {} });
  const oldFetch = global.fetch;
  const oldUrl = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://wallet.test';
  const response = { user: { id: 'alice', username: 'alice' }, accessToken: 'access', refreshToken: 'refresh', expiresIn: 3600 };
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify(response), { status: 200 });
  };
  const values = new Map();
  const storage = { getItemAsync: async k => values.get(k) ?? null, setItemAsync: async (k,v) => { values.set(k,v); }, deleteItemAsync: async k => { values.delete(k); } };
  const mocks = {
    'expo-constants': {},
    'react-native': {},
    react: {},
    './appLock': lock,
    '../storage/deviceStorage': { sessionStorage: storage },
  };
  const session = load('auth/session.ts', mocks);
  try {
    await session.authenticate('login', { identifier: 'alice', password: 'test' });
    assert.equal(lock.unlockedAccount(), 'alice');
    await session.ensureFreshSession();
    await session.ensureFreshSession();
    assert.equal(requests.length, 1, 'Fresh access must not make a refresh request on each PIN attempt');
    // Simulate reaching the refresh margin, then concurrent unlock checks.
    session.currentSession().expiresAt = Date.now() + 10_000;
    await Promise.all([session.ensureFreshSession(), session.ensureFreshSession()]);
    assert.equal(requests.length, 2, 'Near-expiry access must refresh once, even with concurrent checks');
    lock.lockApp();
    const reopened = load('auth/session.ts', mocks);
    await reopened.refresh(null);
    assert.equal(reopened.currentSession().user.id, 'alice');
    assert.equal(requests[1].url, 'https://wallet.test/auth/refresh');
    assert.deepEqual(requests[1].body, { refreshToken: 'refresh' });
    assert.equal(lock.unlockedAccount(), null);
    await reopened.signOut();
    assert.equal(lock.unlockedAccount(), null);
    assert.equal(reopened.currentSession(), null);
    assert.equal(values.size, 0);
  } finally {
    global.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = oldUrl;
  }
});

test('PIN unlock checks token freshness, verifies once, and ignores failed or stale verification', async () => {
  const lock = load('auth/appLock.ts', { react: {} });
  let session = { user: { id: 'alice' }, accessToken: 'old' };
  const events = [];
  let verified = true;
  let fail = false;
  let relock = false;
  let changeAccount = false;
  const { unlockWithPin } = load('auth/unlockWithPin.ts', {
    './appLock': lock,
    './session': {
      currentSession: () => session,
      ensureFreshSession: async () => { events.push('freshness'); session = { ...session, accessToken: 'renewed' }; },
    },
    '../services/accountApi': { api: { endpoints: { verifyPin: { initiate: pin => ({ pin }) } } } },
    '../store/wallet': { store: { dispatch: request => {
      events.push(request.pin);
      assert.equal(session.accessToken, 'renewed');
      return {
        unwrap: async () => {
          if (fail) throw new Error('Incorrect UPI PIN');
          if (relock) lock.lockApp();
          if (changeAccount) session = { ...session, user: { id: 'bob' } };
          return { verified };
        },
        reset: () => events.push('reset'),
      };
    } } },
  });
  await assert.rejects(unlockWithPin('123'), /six-digit/);
  assert.equal(events.length, 0);
  fail = true;
  await assert.rejects(unlockWithPin('123456'), /Incorrect/);
  assert.deepEqual(events, ['freshness', '123456', 'reset']);
  assert.equal(lock.unlockedAccount(), null);
  fail = false;
  verified = false;
  await assert.rejects(unlockWithPin('123456'), /Could not verify/);
  assert.equal(lock.unlockedAccount(), null);
  verified = true;
  relock = true;
  await assert.rejects(unlockWithPin('123456'), /locked during/);
  assert.equal(lock.unlockedAccount(), null);
  relock = false;
  changeAccount = true;
  await assert.rejects(unlockWithPin('123456'), /locked during/);
  assert.equal(lock.unlockedAccount(), null);
  changeAccount = false;
  session = { ...session, user: { id: 'alice' } };
  await unlockWithPin('123456');
  assert.equal(lock.unlockedAccount(), 'alice');
});
