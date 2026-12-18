import { claimRunner, type RunnerRegistryDeps } from './runner-registry';

const identity = {
  did: 'did:key:zTestRunnerDid',
  publicKeyMultibase: 'zTestPublic',
  privateKeyMultibase: 'zTestPrivate',
};

function deps(overrides: Partial<RunnerRegistryDeps> = {}): RunnerRegistryDeps {
  return {
    adminBaseUrl: 'http://admin.test:3002',
    identity,
    onionAddress: 'j54h7mony6vssij7yrwnea63lnhy3ibfsgcliu2dbnhv4jyufunpsxqd.onion',
    now: () => 1_700_000_000,
    nonce: () => '0123456789abcdef',
    sign: async () => Uint8Array.from([1, 2, 3]),
    transport: {
      httpPost: async () => ({
        statusCode: 200,
        body: JSON.stringify({ status: 'claimed', runner_did: identity.did }),
      }),
    },
    ...overrides,
  };
}

describe('claimRunner', () => {
  it('signs the claim body and posts it to the admin registry', async () => {
    const sign = jest.fn(async () => Uint8Array.from([1, 2, 3]));
    let calls = 0;
    let sentUrl = '';
    let sentBody = '';
    let sentHeaders = '';
    const httpPost = async (url: string, body: string, headers?: string) => {
      calls += 1;
      sentUrl = url;
      sentBody = body;
      sentHeaders = headers ?? '';
      return {
        statusCode: 200,
        body: JSON.stringify({ status: 'claimed', runner_did: identity.did }),
      };
    };
    const displayName =
      process.env.EXPO_PUBLIC_DAMZ_RUNNER_DISPLAY_NAME?.trim() ?? 'DAMZ Runner';
    const body = JSON.stringify({
      runner_did: identity.did,
      display_name: displayName,
      onion_address: 'j54h7mony6vssij7yrwnea63lnhy3ibfsgcliu2dbnhv4jyufunpsxqd.onion',
    });
    const nonce = '0123456789abcdef';
    const expectedPayload = new Uint8Array(8 + nonce.length + body.length);
    new DataView(expectedPayload.buffer).setBigInt64(0, BigInt(1_700_000_000), true);
    expectedPayload.set(new TextEncoder().encode(nonce), 8);
    expectedPayload.set(new TextEncoder().encode(body), 8 + nonce.length);

    const result = await claimRunner(deps({ sign, transport: { httpPost } }));

    expect(result).toEqual({
      status: 'claimed',
      runnerDid: identity.did,
      onionAddress: 'j54h7mony6vssij7yrwnea63lnhy3ibfsgcliu2dbnhv4jyufunpsxqd.onion',
    });
    expect(sign).toHaveBeenCalledWith(
      identity.did,
      identity.privateKeyMultibase,
      expectedPayload,
    );
    expect(calls).toBe(1);
    expect(sentUrl).toBe('http://admin.test:3002/runners/claim');
    expect(sentBody).toBe(body);
    const headers = JSON.parse(sentHeaders) as Record<string, string>;
    expect(headers['X-DAMZ-DID']).toBe(identity.did);
    expect(headers['X-DAMZ-Signature']).toBe('AQID');
    expect(headers['X-DAMZ-Timestamp']).toBe('1700000000');
    expect(headers['X-DAMZ-Nonce']).toBe(nonce);
  });

  it('returns already-claimed when the registry entry was already approved', async () => {
    const result = await claimRunner(
      deps({
        transport: {
          httpPost: async () => ({
            statusCode: 200,
            body: JSON.stringify({ status: 'already-claimed', runner_did: identity.did }),
          }),
        },
      }),
    );

    expect(result.status).toBe('already-claimed');
  });

  it('rejects unknown claim statuses', async () => {
    await expect(
      claimRunner(
        deps({
          transport: {
            httpPost: async () => ({
              statusCode: 200,
              body: JSON.stringify({ status: 'pending' }),
            }),
          },
        }),
      ),
    ).rejects.toThrow('unknown status');
  });
});
