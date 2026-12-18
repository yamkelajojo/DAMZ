import { DIDManager } from '../did/DIDManager';
import {
  ackWipeCommand,
  fetchPendingWipeCommand,
  parseWipeCommand,
  verifyWipeCommand,
  wipeCommandSignaturePayload,
  type WipeCommand,
} from '../wipe/WipeCommand';

const COMMAND: WipeCommand = {
  id: 'wipe-1',
  targetDid: 'did:key:z6Mktarget',
  targetApp: 'runner',
  scope: 'app_data',
  reasonCode: 'device_lost',
  nonce: 'nonce-1',
  issuedAt: 1_800_000_000,
  expiresAt: 1_800_086_400,
  commandSignature: '',
};

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

describe('wipe commands', () => {
  it('builds the exact NUL-separated payload the Admin CLI signs', () => {
    expect(new TextDecoder().decode(wipeCommandSignaturePayload(COMMAND))).toBe(
      [
        'DAMZ/wipe-command/v1',
        'wipe-1',
        'did:key:z6Mktarget',
        'runner',
        'app_data',
        'device_lost',
        'nonce-1',
        '1800000000',
        '1800086400',
      ].join('\u0000'),
    );
  });

  it('parses the Admin API row shape and rejects malformed commands', () => {
    expect(
      parseWipeCommand({
        id: 'wipe-1',
        target_did: 'did:key:z6Mktarget',
        target_app: 'runner',
        scope: 'app_data',
        reason_code: 'device_lost',
        nonce: 'nonce-1',
        issued_at: 10,
        expires_at: 20,
        command_signature: 'c2ln',
      }),
    ).toEqual({ ...COMMAND, issuedAt: 10, expiresAt: 20, commandSignature: 'c2ln' });

    expect(() => parseWipeCommand({ id: 'x' })).toThrow(/malformed/);
    expect(() =>
      parseWipeCommand({
        id: 'wipe-1',
        target_did: 'did:key:z6Mktarget',
        target_app: 'runner',
        scope: 'everything',
        reason_code: 'device_lost',
        nonce: 'n',
        issued_at: 10,
        expires_at: 20,
        command_signature: 'c2ln',
      }),
    ).toThrow(/malformed/);
  });

  it('verifies the Admin signature and rejects tampering', async () => {
    const admin = await DIDManager.getInstance().generateDID();
    const signature = await DIDManager.getInstance().sign(
      admin.did,
      admin.privateKeyMultibase,
      wipeCommandSignaturePayload(COMMAND),
    );
    const signed: WipeCommand = { ...COMMAND, commandSignature: bytesToBase64(signature) };

    await expect(verifyWipeCommand(signed, admin.did)).resolves.toBe(true);
    await expect(
      verifyWipeCommand({ ...signed, targetApp: 'customer' }, admin.did),
    ).resolves.toBe(false);
    const other = await DIDManager.getInstance().generateDID();
    await expect(verifyWipeCommand(signed, other.did)).resolves.toBe(false);
  });

  it('signs fetch and acknowledgement requests over role and body', async () => {
    const identity = await DIDManager.getInstance().generateDID();
    const requests: { url: string; headers: Record<string, string>; body: string }[] = [];
    const transport = {
      httpGet: jest.fn(async (url: string, headers?: string) => {
        requests.push({ url, headers: JSON.parse(headers ?? '{}'), body: '' });
        return { statusCode: 200, body: JSON.stringify({ data: null, cursor: null, has_more: false }) };
      }),
      httpPost: jest.fn(async (url: string, body: string, headers?: string) => {
        requests.push({ url, headers: JSON.parse(headers ?? '{}'), body });
        return { statusCode: 200, body: '{}' };
      }),
    };
    const options = {
      adminBaseUrl: 'http://10.0.2.2:3002',
      did: identity.did,
      didPrivateKeyMultibase: identity.privateKeyMultibase,
      appRole: 'runner' as const,
      transport,
    };

    await expect(fetchPendingWipeCommand(options)).resolves.toBeNull();
    await ackWipeCommand(options, COMMAND, 'accepted');

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe('http://10.0.2.2:3002/sync/wipe');
    expect(requests[1].url).toBe('http://10.0.2.2:3002/sync/wipe/wipe-1/ack');
    expect(requests[1].body).toBe(JSON.stringify({ status: 'accepted', nonce: 'nonce-1' }));

    for (const request of requests) {
      expect(request.headers['X-DAMZ-DID']).toBe(identity.did);
      expect(request.headers['X-DAMZ-App']).toBe('runner');
      const timestamp = Number(request.headers['X-DAMZ-Timestamp']);
      const nonce = request.headers['X-DAMZ-Nonce'];
      const payload = new Uint8Array([
        ...new Uint8Array(new BigInt64Array([BigInt(timestamp)]).buffer),
        ...new TextEncoder().encode(nonce),
        ...new TextEncoder().encode('runner'),
        ...new TextEncoder().encode(request.body),
      ]);
      await expect(
        DIDManager.getInstance().verify(
          identity.did,
          base64ToBytes(request.headers['X-DAMZ-Signature']),
          payload,
        ),
      ).resolves.toBe(true);
    }
  });
});
