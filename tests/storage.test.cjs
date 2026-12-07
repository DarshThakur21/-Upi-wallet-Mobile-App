const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/storage/deviceStorage.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function load(platform, native) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => {
    if (name === 'react-native') return { Platform: { OS: platform } };
    if (name === 'expo-secure-store') return native();
    throw new Error('Unexpected module ' + name);
  }, module, module.exports);
  return module.exports;
}
function memory() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
test('web session restore, login persistence, payment retry IDs and logout never load SecureStore', async () => {
  const previous = global.window;
  global.window = { sessionStorage: memory(), localStorage: memory() };
  try {
    const storage = load('web', () => { throw new Error('Native module loaded on web'); });
    assert.equal(await storage.sessionStorage.getItemAsync('refresh'), null);
    await storage.sessionStorage.setItemAsync('refresh', 'token');
    global.window.sessionStorage = memory(); // Closing a browser tab clears its session storage.
    const reloaded = load('web', () => { throw new Error('Native module loaded on web'); });
    assert.equal(await reloaded.sessionStorage.getItemAsync('refresh'), 'token');
    assert.equal(global.window.localStorage.getItem('refresh'), 'token');
    await storage.deviceStorage.setItemAsync('payment.retry', 'same-key');
    assert.equal(await reloaded.deviceStorage.getItemAsync('payment.retry'), 'same-key');
    await storage.sessionStorage.deleteItemAsync('refresh');
    assert.equal(await reloaded.sessionStorage.getItemAsync('refresh'), null);
  } finally { if (previous === undefined) delete global.window; else global.window = previous; }
});
test('existing tab-scoped login migrates and logout removes both copies', async () => {
  const previous = global.window;
  global.window = { sessionStorage: memory(), localStorage: memory() };
  try {
    global.window.sessionStorage.setItem('refresh', 'legacy-token');
    const { sessionStorage: storage } = load('web', () => { throw new Error('Native module loaded on web'); });
    assert.equal(await storage.getItemAsync('refresh'), 'legacy-token');
    assert.equal(global.window.localStorage.getItem('refresh'), 'legacy-token');
    assert.equal(global.window.sessionStorage.getItem('refresh'), null);
    global.window.sessionStorage.setItem('refresh', 'stale-token');
    await storage.deleteItemAsync('refresh');
    assert.equal(await storage.getItemAsync('refresh'), null);
  } finally { if (previous === undefined) delete global.window; else global.window = previous; }
});
test('native storage preserves secure read/write/delete', async () => {
  const values = memory();
  const native = { isAvailableAsync: async () => true, getItemAsync: async k => values.getItem(k), setItemAsync: async (k, v) => { values.setItem(k, v); }, deleteItemAsync: async k => { values.removeItem(k); } };
  const { sessionStorage: storage } = load('android', () => native);
  await storage.setItemAsync('refresh', 'secret');
  assert.equal(await storage.getItemAsync('refresh'), 'secret');
  await storage.deleteItemAsync('refresh');
  assert.equal(await storage.getItemAsync('refresh'), null);
});
test('missing native module fails explicitly without insecure fallback', async () => {
  const { sessionStorage: storage } = load('ios', () => ({ isAvailableAsync: async () => false }));
  await assert.rejects(storage.getItemAsync('refresh'), /rebuild and reinstall/);
  await assert.rejects(storage.setItemAsync('refresh', 'secret'), /rebuild and reinstall/);
});
