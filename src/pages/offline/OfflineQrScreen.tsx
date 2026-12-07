import { useEffect, useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Linking, Platform, View, useWindowDimensions } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { useSession, ensureFreshSession, currentSession } from '../../auth/session';
import { lockGeneration, unlockedAccount } from '../../auth/appLock';
import { Text } from '../../components/Text';
import { Button, Card, Field, Screen, useScreenStyles } from '../../components/screen/Screen';
import { api, message, money } from '../../services/accountApi';
import { offlineApi } from '../../services/offlineApi';
import { paise, recipientFromPayload } from '../../offline/protocol';
import * as wallet from '../../offline/store';
import { styles } from './OfflineQrScreen.styles';

const failureLabels: Record<string, string> = {
  ACTIVE_ALLOCATION_EXISTS: 'A previous allocation still holds funds. Close it or wait for its funds to be released before reserving again.',
  ALLOCATION_EXPIRED: 'The redemption deadline passed.',
  ALLOCATION_REVOKED: 'The payer revoked this allocation.',
  INSUFFICIENT_MAIN_BALANCE: 'Your main wallet does not have enough funds.',
  INSUFFICIENT_RESERVED_FUNDS: 'The allocation has insufficient funds to settle this payment.',
  FUNDING_LIMIT: 'Choose an amount within the configured offline limit.',
  OFFLINE_UNAVAILABLE: 'Offline payments are currently unavailable.',
};

function describe(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'data' in error && typeof error.data === 'string') return error.data;
  const details = message(error);
  return failureLabels[details] ?? details;
}

export default function OfflineQrScreen() {
  const session = useSession();
  if (!session) return null;
  if (Platform.OS === 'web') return <Screen title="Offline QR"><Card><Text>Open the Android or iOS wallet app to use offline QR payments.</Text></Card></Screen>;
  return <OfflineWalletScreen key={session.user.id} owner={session.user.id} />;
}

function OfflineWalletScreen({ owner }: { owner: string }) {
  const st = useScreenStyles();
  const { width } = useWindowDimensions();
  const [state, setState] = useState<wallet.OfflineWallet>();
  const [scan, setScan] = useState<'recipient' | 'payment'>();
  const [recipient, setRecipient] = useState<ReturnType<typeof recipientFromPayload>>();
  const [paymentQr, setPaymentQr] = useState('');
  const [showRecipient, setShowRecipient] = useState(false);
  const [amount, setAmount] = useState('');
  const [funding, setFunding] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [permission, request] = useCameraPermissions();
  const [issuer] = offlineApi.useLazyOfflineIssuerQuery();
  const [qr] = api.useLazyQrQuery();
  const [fund] = offlineApi.useOfflineFundMutation();
  const [revoke] = offlineApi.useOfflineRevokeMutation();
  const [sync] = offlineApi.useOfflineSyncMutation();
  const working = useRef(false);
  const scanned = useRef(false);

  useEffect(() => {
    let active = true;
    void wallet.load(owner).then(value => { if (active) setState(value); })
      .catch(error => { if (active) setError(describe(error)); });
    return () => { active = false; };
  }, [owner]);

  useEffect(() => {
    const deadline = state?.allocation?.redeemBefore;
    if (deadline === undefined || deadline * 1000 <= now) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, deadline * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [state?.allocation?.redeemBefore, now]);

  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (error) { setError(describe(error)); }
    finally { working.current = false; setBusy(false); }
  }

  async function connected(generation = lockGeneration()) {
    await ensureFreshSession();
    if (currentSession()?.user.id !== owner || unlockedAccount() !== owner || lockGeneration() !== generation) {
      throw new Error('Unlock this account again before continuing.');
    }
  }

  function scanFor(kind: 'recipient' | 'payment') {
    scanned.current = false;
    setScan(kind);
    setError('');
  }

  function acceptScan(data: string) {
    if (!scan || scanned.current || working.current) return;
    scanned.current = true;
    setScan(undefined);
    void run(async () => {
      if (scan === 'recipient') {
        const recipient = recipientFromPayload(data);
        if (recipient.user === owner) throw new Error('Scan another wallet’s recipient QR.');
        setRecipient(recipient);
      } else {
        setState(await wallet.receive(owner, data));
        setNotice('Payment saved. It stays pending until the wallet server settles it.');
      }
    });
  }

  const open = state?.allocation?.status === 'OPEN' && now < state.allocation.redeemBefore * 1000;
  const pending = state?.receipts.filter(receipt => receipt.status === 'PENDING') ?? [];
  const displayQr = (value: string) => (
    <View style={styles.qr}><QRCode value={value} size={Math.min(width - 92, 280)} quietZone={10} ecl="M" /></View>
  );

  return <Screen title="Offline QR">
    {!!error && <Text accessibilityRole="alert" style={st.error}>{error}</Text>}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {state && <>
      {!state.issuer ? <Card title="Set up offline payments">
        <Text>Connect once to save your recipient QR and verify the wallet signing key.</Text>
        <Button label={busy ? 'Preparing…' : 'Prepare online'} disabled={busy} onPress={() => void run(async () => {
          await connected();
          const [key, result] = await Promise.all([issuer().unwrap(), qr().unwrap()]);
          setState(await wallet.prepare(owner, key.publicKey, result.payload));
        })} />
      </Card> : <>
        <Card title="Offline funds">
          <Text>{money(open ? state.available / 100 : 0)} available on this device</Text>
          {open && state.allocation && <Text>Redeem before {new Date(state.allocation.redeemBefore * 1000).toLocaleString()}</Text>}
          {state.allocation?.status === 'CLOSED' && <Text>Previous allocation closed. Any unused funds were returned to your main wallet.</Text>}
          {state.allocation?.status === 'REVOKED' && <Text>Previous allocation revoked. You can reserve funds again once its balance is released.</Text>}
          {!open && <Field label="Amount to reserve (INR)"
            value={state.funding ? String(state.funding.amountPaise / 100) : funding}
            onChangeText={setFunding} keyboardType="decimal-pad" editable={!busy && !state.funding} />}
          {(!open || state.funding) && <>
            <Field label="UPI PIN" value={pin} onChangeText={setPin} secureTextEntry keyboardType="number-pad" maxLength={6} />
            <Button label={state.funding ? 'Retry reservation online' : 'Reserve funds online'}
              disabled={busy || !/^\d{6}$/.test(pin)} onPress={() => void run(async () => {
                let request: Awaited<ReturnType<typeof wallet.beginFunding>> | undefined;
                const generation = lockGeneration();
                try {
                  await connected(generation);
                  request = await wallet.beginFunding(owner, state.funding?.amountPaise ?? paise(funding));
                  setState(await wallet.load(owner));
                  await connected(generation);
                  const allocation = await fund({ ...request, upiPin: pin }).unwrap();
                  setState(await wallet.finishFunding(owner, request.requestId, allocation, request.publicKey));
                  setNotice('Offline allocation saved.');
                } catch (error) {
                  const text = describe(error);
                  if (request && (text === failureLabels.FUNDING_LIMIT
                    || text === failureLabels.INSUFFICIENT_MAIN_BALANCE
                    || text === failureLabels.ACTIVE_ALLOCATION_EXISTS)) {
                    setState(await wallet.clearFunding(owner, request.requestId));
                  }
                  throw error;
                } finally { setPin(''); }
              })} />
          </>}
        </Card>
        <Card title="Exchange payment">
          <View style={styles.choice}>
            <Button label={showRecipient ? 'Hide recipient QR' : 'Show my recipient QR'} onPress={() => setShowRecipient(!showRecipient)} />
            {showRecipient && state.recipientQr && displayQr(state.recipientQr)}
            <Button label="Scan recipient QR" disabled={busy || !open} onPress={() => scanFor('recipient')} />
            <Button label="Scan signed payment QR" disabled={busy} onPress={() => scanFor('payment')} />
          </View>
          {scan && <>
            {permission?.granted ? <CameraView facing="back" style={styles.camera}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => acceptScan(data)}
              onMountError={() => setError('The camera could not start.')} />
              : <Button label={permission?.canAskAgain === false ? 'Open camera settings' : 'Allow camera'}
                onPress={() => {
                  if (permission?.canAskAgain === false) void Linking.openSettings();
                  else void request();
                }} />}
            <Button label="Close camera" onPress={() => setScan(undefined)} />
          </>}
          {recipient && <>
            <Text>Send to {recipient.upi}. Confirm this ID with the recipient.</Text>
            <Field label="Amount (INR)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
            <Button label="Confirm and show payment QR" disabled={busy} onPress={() => void run(async () => {
              const result = await wallet.send(owner, recipient.user, paise(amount));
              setState(result.state);
              setPaymentQr(result.packet);
              setRecipient(undefined);
              setAmount('');
            })} />
          </>}
          {!!paymentQr && <>
            {displayQr(paymentQr)}
            <Button label="Hide payment QR" onPress={() => setPaymentQr('')} />
          </>}
        </Card>
        <Card title="Offline payment history">
          <Button label={busy ? 'Working…' : 'Sync pending payments online'} disabled={busy || !pending.length}
            onPress={() => void run(async () => {
              await connected();
              const results = await sync(pending.slice(0, 20).map(receipt => receipt.packet)).unwrap();
              setState(await wallet.recordStatuses(owner, results));
              setNotice(results.some(result => result.status === 'PENDING')
                ? 'Payments queued. Sync again to check the settlement result.'
                : 'Settlement results updated.');
            })} />
          {!state.receipts.length && <Text>No offline payments yet.</Text>}
          {state.receipts.slice().reverse().map(receipt => <View key={receipt.id}>
            <Text>{receipt.direction} {money(receipt.amount / 100)} · {receipt.status === 'PENDING' ? 'Pending settlement' : receipt.status === 'SETTLED' ? 'Settled' : 'Rejected'}</Text>
            {!!receipt.failureCode && <Text>{failureLabels[receipt.failureCode] ?? receipt.failureCode}</Text>}
            {open && receipt.allocation === state.allocation?.allocationId && receipt.direction === 'Sent' && receipt.status === 'PENDING' &&
              <Button label="Show saved payment QR" onPress={() => setPaymentQr(receipt.packet)} />}
          </View>)}
        </Card>
        {open && state.allocation && <Card title="Revoke this allocation">
          <Text>Revoking returns unused funds to your main wallet and rejects payments that have yet to settle.</Text>
          <Field label="UPI PIN to revoke" value={pin} onChangeText={setPin} secureTextEntry keyboardType="number-pad" maxLength={6} />
          <Button label="Revoke online" disabled={busy || !/^\d{6}$/.test(pin)} onPress={() => void run(async () => {
            try {
              await connected();
              const allocation = await revoke({ id: state.allocation!.allocationId, upiPin: pin }).unwrap();
              setState(await wallet.recordRevocation(owner, allocation));
              setPaymentQr('');
              setRecipient(undefined);
              setFunding('');
              setNotice(allocation.status === 'CLOSED'
                ? 'Offline allocation closed. You can reserve funds again.'
                : 'Offline allocation revoked. You can reserve funds again once the release completes.');
            } finally { setPin(''); }
          })} />
        </Card>}
      </>}
    </>}
  </Screen>;
}

