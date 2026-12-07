import { createPrivateKey, createPublicKey, sign as javaCompatibleSign, verify } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fromHex, paise, recipientFromPayload, sign, verifyPayment } from '../src/offline/protocol.ts';

const issuerSeed = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
const deviceSeed = '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb';
const privateKey = seed => createPrivateKey({
  key: Buffer.from('302e020100300506032b657004220420' + seed, 'hex'), type: 'pkcs8', format: 'der',
});
const rawKey = seed => createPublicKey(privateKey(seed)).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
const allocation = '11111111-1111-1111-1111-111111111111';
const payer = '22222222-2222-2222-2222-222222222222';
const payee = '33333333-3333-3333-3333-333333333333';
const id = '44444444-4444-4444-4444-444444444444';

test('native codec accepts server Ed25519 certificate and signs bytes verified by a standard Ed25519 verifier', () => {
  const cert = ['UWSC1', allocation, payer, rawKey(deviceSeed), 30000, 1700000000, 1700003600].join('.');
  const certificate = cert + '.' + javaCompatibleSign(null, Buffer.from(cert, 'ascii'), privateKey(issuerSeed)).toString('hex');
  const body = ['UWSP1', id, allocation, payer, payee, 10005, 1, 1700000050].join('|');
  const signature = sign(body, fromHex(deviceSeed, 32));
  assert.ok(verify(null, Buffer.from(body, 'ascii'), createPublicKey(privateKey(deviceSeed)), Buffer.from(signature, 'hex')));
  const packet = [body, signature, certificate].join('|');
  assert.equal(verifyPayment(packet, rawKey(issuerSeed), payee, 1700000050).amount, 10005);
  assert.throws(() => verifyPayment(packet.replace('|10005|', '|10006|'), rawKey(issuerSeed), payee, 1700000050));
  assert.throws(() => verifyPayment(packet, rawKey(deviceSeed), payee, 1700000050));
  assert.throws(() => verifyPayment(packet, rawKey(issuerSeed), payer, 1700000050), /different recipient/);
  assert.throws(() => verifyPayment(packet, rawKey(issuerSeed), payee, 1700003600), /deadline/);
});

test('scanned recipient QR requires a unique stable user ID and amount conversion is exact', () => {
  const code = 'upi://pay?pa=bob%40wallet&pn=Bob&cu=INR';
  assert.deepEqual(recipientFromPayload(code + '&uid=' + payee), { user: payee, upi: 'bob@wallet' });
  assert.throws(() => recipientFromPayload(code));
  assert.throws(() => recipientFromPayload(code + '&uid=' + payee + '&uid=' + payer));
  assert.equal(paise('100.05'), 10005);
  assert.throws(() => paise('1.001'));
});
