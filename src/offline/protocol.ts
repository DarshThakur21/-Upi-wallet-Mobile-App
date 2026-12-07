import { ed25519 } from '@noble/curves/ed25519.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type Allocation = {
  allocationId: string;
  fundedPaise: number;
  redeemBefore: number;
  certificate: string;
  status: 'OPEN' | 'REVOKED' | 'CLOSED';
};

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

export function fromHex(value: string, size: number) {
  if (value.length !== size * 2 || !/^[0-9a-f]+$/.test(value)) throw new Error('Invalid signing key or signature.');
  return Uint8Array.from(value.match(/../g)!, pair => parseInt(pair, 16));
}

function ascii(body: string) {
  if (!/^[\x20-\x7e]+$/.test(body)) throw new Error('Invalid offline payment encoding.');
  return Uint8Array.from(body, char => char.charCodeAt(0));
}

export function sign(body: string, key: Uint8Array) {
  return toHex(ed25519.sign(ascii(body), key));
}

function verifies(body: string, signature: string, key: string) {
  return ed25519.verify(fromHex(signature, 64), ascii(body), fromHex(key, 32), { zip215: false });
}

export function paise(input: string) {
  if (!/^(0|[1-9]\d{0,6})(\.\d{1,2})?$/.test(input)) throw new Error('Enter an INR amount with up to two decimal places.');
  const [rupees, fraction = ''] = input.split('.');
  const value = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
  if (value <= 0) throw new Error('Enter an amount greater than zero.');
  return value;
}

function positiveInteger(value: string) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0 || String(number) !== value) throw new Error('Invalid payment amount or date.');
  return number;
}

export function recipientFromPayload(payload: string) {
  if (payload.length > 1024 || !payload.startsWith('upi://pay?')) throw new Error('Scan a wallet recipient QR.');
  const params = new URLSearchParams(payload.slice('upi://pay?'.length));
  const user = params.get('uid') ?? '';
  const upi = params.get('pa') ?? '';
  if (!uuidPattern.test(user) || !/^[a-z0-9._-]+@wallet$/i.test(upi)
    || params.getAll('uid').length !== 1 || params.getAll('pa').length !== 1) {
    throw new Error('Ask the recipient to refresh their QR while connected.');
  }
  return { user, upi };
}

export function readCertificate(certificate: string, issuer: string) {
  const fields = certificate.split('.');
  const [tag, allocation, payer, key, funded, issued, expires, signature] = fields;
  if (fields.length !== 8 || tag !== 'UWSC1' || !uuidPattern.test(allocation) || !uuidPattern.test(payer)
    || !/^[0-9a-f]{64}$/.test(key) || !verifies(fields.slice(0, 7).join('.'), signature, issuer)) {
    throw new Error('The offline allocation certificate could not be verified.');
  }
  const issuedAt = positiveInteger(issued);
  const redeemBefore = positiveInteger(expires);
  if (redeemBefore <= issuedAt) throw new Error('Invalid offline allocation deadline.');
  return { allocation, payer, key, funded: positiveInteger(funded), issuedAt, redeemBefore };
}

export function verifyPayment(packet: string, issuer: string, payee: string, now: number) {
  if (packet.length > 1200) throw new Error('Payment QR is too large.');
  const fields = packet.split('|');
  const [tag, id, allocation, payer, recipient, value, counter, issued, signature, certificate] = fields;
  if (fields.length !== 10 || tag !== 'UWSP1' || ![id, allocation, payer, recipient].every(id => uuidPattern.test(id))
    || payer === recipient) throw new Error('Scan an offline payment QR.');
  if (recipient !== payee) throw new Error('This payment names a different recipient.');
  const cert = readCertificate(certificate, issuer);
  const amount = positiveInteger(value);
  const sequence = positiveInteger(counter);
  const issuedAt = positiveInteger(issued);
  if (cert.allocation !== allocation || cert.payer !== payer || amount > cert.funded
    || issuedAt < cert.issuedAt - 300 || issuedAt > now + 300 || issuedAt >= cert.redeemBefore
    || now >= cert.redeemBefore || !verifies(fields.slice(0, 8).join('|'), signature, cert.key)) {
    throw new Error('The payment signature, funding limit, or deadline could not be verified.');
  }
  return { id, allocation, amount, sequence, payer, payee, redeemBefore: cert.redeemBefore };
}

