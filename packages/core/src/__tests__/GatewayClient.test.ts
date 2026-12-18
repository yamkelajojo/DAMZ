import { GatewayClient } from '../payments/GatewayClient';

const SUBADDRESS = `8${'A'.repeat(94)}`;
const GATEWAY_URL = `http://${'a'.repeat(56)}.onion`;

function transport() {
  return {
    httpPost: jest.fn(),
    httpGet: jest.fn(),
  };
}

describe('GatewayClient', () => {
  it('rejects clearnet or malformed origins', () => {
    expect(() => new GatewayClient('http://relay.example.com')).toThrow(/onion-service URL/);
    expect(() => new GatewayClient(`${GATEWAY_URL}/path`)).toThrow(/origin/);
    expect(() => new GatewayClient(GATEWAY_URL.replace('http://', 'http://user:pass@'))).toThrow(/origin/);
  });

  it('requests a payment and validates the response', async () => {
    const fake = transport();
    fake.httpPost.mockResolvedValue({
      statusCode: 200,
      body: JSON.stringify({
        subaddress: SUBADDRESS,
        amount_xmr: '0.018517500000',
        amount_piconero: '18517500000',
        expires_at: 1_800_000_900,
        payment_id: 'payment-1',
      }),
    });

    const client = new GatewayClient(GATEWAY_URL, fake as never);
    await expect(
      client.requestPayment({
        orderId: '123e4567-e89b-42d3-a456-426614174001',
        runnerDid: 'did:key:z6Mkrunner',
        runnerOnionHash: 'a'.repeat(64),
        amountZar: '150.00',
        rateXmrPerZar: '0.00012345',
      }),
    ).resolves.toEqual({
      subaddress: SUBADDRESS,
      amountXmr: '0.018517500000',
      amountPiconero: '18517500000',
      expiresAt: 1_800_000_900,
      paymentId: 'payment-1',
    });

    const [url, body] = fake.httpPost.mock.calls[0];
    expect(url).toBe(`${GATEWAY_URL}/receive`);
    expect(JSON.parse(body)).toMatchObject({
      order_id: '123e4567-e89b-42d3-a456-426614174001',
      amount_zar: '150.00',
      rate_xmr_per_zar: '0.00012345',
    });
  });

  it('refuses an invalid payment request response', async () => {
    const fake = transport();
    fake.httpPost.mockResolvedValue({
      statusCode: 200,
      body: JSON.stringify({ subaddress: 'not-a-subaddress' }),
    });

    const client = new GatewayClient(GATEWAY_URL, fake as never);
    await expect(
      client.requestPayment({
        orderId: '123e4567-e89b-42d3-a456-426614174001',
        runnerDid: 'did:key:z6Mkrunner',
        runnerOnionHash: 'a'.repeat(64),
        amountZar: '150.00',
        rateXmrPerZar: '0.00012345',
      }),
    ).rejects.toThrow(/invalid payment request/);
  });

  it('reports a failed status request instead of inventing a status', async () => {
    const fake = transport();
    fake.httpGet.mockResolvedValue({ statusCode: 404, body: '{}' });

    const client = new GatewayClient(GATEWAY_URL, fake as never);
    await expect(client.getPaymentStatus(SUBADDRESS)).rejects.toThrow(/HTTP 404/);
  });
});
