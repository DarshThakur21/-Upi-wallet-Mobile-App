import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { openDatabaseAsync } from './database';
import { ed25519 } from '@noble/curves/ed25519.js';
import { fromHex, readCertificate, recipientFromPayload, sign, toHex, verifyPayment, type Allocation } from './protocol';

export type Receipt = {
  id: string;
  allocation: string;
  sequence: number;
  amount: number;
  packet: string;
  direction: 'Sent' | 'Received';
  status: 'PENDING' | 'SETTLED' | 'REJECTED';
  failureCode?: string;
};

export type Submission = {
  voucherId: string;
  status: Receipt['status'];
  failureCode?: string;
};

type Funding = { requestId: string; amountPaise: number };
export type OfflineWallet = {
  issuer?: string;
  recipientQr?: string;
  allocation?: Allocation;
  available: number;
  sequence: number;
  funding?: Funding;
  receipts: Receipt[];
};

type Row = { revision: number; state: string };
const empty: OfflineWallet = { available: 0, sequence: 0, receipts: [] };
let database: ReturnType<typeof openDatabaseAsync> | undefined;
function open() {
  database ??= openDatabaseAsync('offline-wallet.db').then(async db => {
    await db.execAsync('CREATE TABLE IF NOT EXISTS offline_wallet (owner TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL)');
    return db;
  }).catch(error => {
    database = undefined;
    throw error;
  });
  return database;
}

async function row(owner: string) {
  const db = await open();
  return db.getFirstAsync<Row>('SELECT revision, state FROM offline_wallet WHERE owner = ?', owner);
}

export async function load(owner: string): Promise<OfflineWallet> {
  const result = await row(owner);
  return result ? JSON.parse(result.state) as OfflineWallet : empty;
}

async function update(owner: string, change: (state: OfflineWallet) => OfflineWallet) {
  const db = await open();
  const current = await row(owner);
  const next = change(current ? JSON.parse(current.state) as OfflineWallet : empty);
  const body = JSON.stringify(next);
  const result = current
    ? await db.runAsync('UPDATE offline_wallet SET state = ?, revision = revision + 1 WHERE owner = ? AND revision = ?', body, owner, current.revision)
    : await db.runAsync('INSERT INTO offline_wallet (owner, revision, state) VALUES (?, 0, ?) ON CONFLICT DO NOTHING', owner, body);
  if (result.changes !== 1) throw new Error('Wallet changed. Refresh and try again.');
  return next;
}

const keyCreation = new Map<string, Promise<Uint8Array>>();

async function deviceKey(owner: string, create: boolean) {
  const pending = keyCreation.get(owner);
  if (pending) return pending;
  const task = loadKey(owner, create);
  keyCreation.set(owner, task);
  try {
    return await task;
  } finally {
    keyCreation.delete(owner);
  }
}

async function loadKey(owner: string, create: boolean) {
  const keyName = 'offline.ed25519.' + owner;
  const existing = await SecureStore.getItemAsync(keyName);
  if (existing) return fromHex(existing, 32);
  if (!create) throw new Error('Offline signing key is unavailable on this device.');
  const seed = await Crypto.getRandomBytesAsync(32);
  await SecureStore.setItemAsync(keyName, toHex(seed), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return seed;
}

export function prepare(owner: string, issuer: string, qr: string) {
  fromHex(issuer, 32);
  if (recipientFromPayload(qr).user !== owner) throw new Error('The recipient QR belongs to another account.');
  const configuredIssuer = process.env.EXPO_PUBLIC_OFFLINE_ISSUER_KEY;
  if (configuredIssuer && configuredIssuer !== issuer) throw new Error('Unexpected offline issuer key.');
  return update(owner, state => {
    if (state.issuer && state.issuer !== issuer) throw new Error('The offline issuer key changed.');
    return { ...state, issuer, recipientQr: qr };
  });
}

export async function beginFunding(owner: string, amountPaise: number) {
  const state = await update(owner, current => {
    if (!current.issuer) throw new Error('Prepare offline payments while connected first.');
    return {
      ...current,
      funding: current.funding ?? { requestId: Crypto.randomUUID(), amountPaise },
    };
  });
  const request = state.funding!;
  // Reading and creating the key occurs after the durable request ID and while
  // the screen serializes actions. Never send the seed to the backend.
  const secret = await deviceKey(owner, true);
  const publicKey = toHex(ed25519.getPublicKey(secret));
  return { ...request, publicKey, proof: sign(['UWSF1', owner, request.requestId, request.amountPaise, publicKey].join('|'), secret) };
}

export function finishFunding(owner: string, requestId: string, allocation: Allocation, key: string) {
  return update(owner, state => {
    if (state.funding?.requestId !== requestId || !state.issuer) throw new Error('Offline funding request changed.');
    const cert = readCertificate(allocation.certificate, state.issuer);
    if (cert.payer !== owner || cert.key !== key || cert.allocation !== allocation.allocationId
      || cert.funded !== allocation.fundedPaise || cert.redeemBefore !== allocation.redeemBefore
      || cert.funded !== state.funding.amountPaise) throw new Error('The funding response did not match the request.');
    if (state.allocation?.allocationId === allocation.allocationId) return { ...state, allocation, funding: undefined };
    return { ...state, allocation, available: allocation.status === 'OPEN' ? cert.funded : 0, sequence: 0, funding: undefined };
  });
}

export function clearFunding(owner: string, requestId: string) {
  return update(owner, state => state.funding?.requestId === requestId ? { ...state, funding: undefined } : state);
}

export async function send(owner: string, payee: string, amount: number) {
  const secret = await deviceKey(owner, false);
  let packet = '';
  const state = await update(owner, current => {
    const allocation = current.allocation;
    const now = Math.floor(Date.now() / 1000);
    if (!allocation || allocation.status !== 'OPEN' || !current.issuer || now >= allocation.redeemBefore) {
      throw new Error('Reserve funds online before sending offline.');
    }
    if (payee === owner) throw new Error('Choose a different recipient.');
    if (amount > current.available) throw new Error('Insufficient offline funds.');
    if (current.receipts.length >= 1000) throw new Error('This device has reached its offline history limit.');
    const id = Crypto.randomUUID();
    const sequence = current.sequence + 1;
    const body = ['UWSP1', id, allocation.allocationId, owner, payee, amount, sequence, now].join('|');
    packet = [body, sign(body, secret), allocation.certificate].join('|');
    verifyPayment(packet, current.issuer, payee, now);
    const receipt: Receipt = { id, allocation: allocation.allocationId, sequence, amount, packet, status: 'PENDING', direction: 'Sent' };
    return { ...current, available: current.available - amount, sequence, receipts: [...current.receipts, receipt] };
  });
  return { state, packet };
}

export function receive(owner: string, packet: string) {
  return update(owner, state => {
    if (!state.issuer) throw new Error('Prepare offline payments while connected first.');
    const prior = state.receipts.find(r => r.packet === packet);
    if (prior) return state;
    const payment = verifyPayment(packet, state.issuer, owner, Math.floor(Date.now() / 1000));
    if (state.receipts.some(r => r.id === payment.id || (r.allocation === payment.allocation && r.sequence === payment.sequence))) {
      throw new Error('A conflicting payment is already saved.');
    }
    if (state.receipts.length >= 1000) throw new Error('This device has reached its offline history limit.');
    const receipt: Receipt = { ...payment, packet, status: 'PENDING', direction: 'Received' };
    return { ...state, receipts: [...state.receipts, receipt] };
  });
}

export function recordStatuses(owner: string, statuses: Submission[]) {
  return update(owner, state => ({
    ...state,
    receipts: state.receipts.map(receipt => {
      const result = statuses.find(status => status.voucherId === receipt.id);
      return result && receipt.status === 'PENDING'
        ? { ...receipt, status: result.status, failureCode: result.failureCode }
        : receipt;
    }),
  }));
}

export function recordRevocation(owner: string, allocation: Allocation) {
  return update(owner, state => state.allocation?.allocationId === allocation.allocationId
    ? { ...state, allocation, available: 0 }
    : state);
}

