/**
 * GatewayClient — customer-facing client for the DAMZ Monero gateway.
 *
 * The gateway is a Tor-hidden Rust service (`services/gateway`) that turns an
 * order total into a payable Monero subaddress and reports its status. This
 * client only speaks HTTP over Tor; it never handles wallet keys.
 */

import { isOnionUrl, TorManager } from '../tor/TorManager';

const DEFAULT_TIMEOUT_MS = 20_000;

export interface GatewayPaymentRequest {
  subaddress: string;
  amountXmr: string;
  amountPiconero: string;
  expiresAt: number;
  paymentId: string;
}

export interface GatewayPaymentStatus {
  status: 'pending' | 'confirmed' | 'expired';
  amountReceivedPiconero: string;
  confirmations: number;
  txid: string | null;
}

export interface RequestPaymentInput {
  orderId: string;
  runnerDid: string;
  runnerOnionHash: string;
  amountZar: string;
  rateXmrPerZar: string;
  expiresInSeconds?: number;
}

interface GatewayTransport {
  httpPost(
    url: string,
    body: string,
    headers?: string,
    timeoutMs?: number,
  ): Promise<{ statusCode: number; body: string }>;
  httpGet(
    url: string,
    headers?: string,
    timeoutMs?: number,
  ): Promise<{ statusCode: number; body: string }>;
}

export class GatewayClient {
  private readonly baseUrl: string;

  constructor(
    gatewayUrl: string,
    private readonly transport: GatewayTransport = TorManager.getInstance(),
  ) {
    const parsed = new URL(gatewayUrl);
    if (!['http:', 'https:'].includes(parsed.protocol) || !isOnionUrl(gatewayUrl)) {
      throw new Error('GatewayClient requires an HTTP(S) onion-service URL.');
    }
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      !['', '/'].includes(parsed.pathname)
    ) {
      throw new Error('GatewayClient URL must contain only the onion-service origin.');
    }
    this.baseUrl = parsed.origin;
  }

  async requestPayment(input: RequestPaymentInput): Promise<GatewayPaymentRequest> {
    const response = await this.transport.httpPost(
      `${this.baseUrl}/receive`,
      JSON.stringify({
        order_id: input.orderId,
        runner_did: input.runnerDid,
        runner_onion_hash: input.runnerOnionHash,
        amount_zar: input.amountZar,
        rate_xmr_per_zar: input.rateXmrPerZar,
        expires_in_seconds: input.expiresInSeconds,
      }),
      JSON.stringify({ 'Content-Type': 'application/json' }),
      DEFAULT_TIMEOUT_MS,
    );
    if (response.statusCode !== 200) {
      throw new Error(`Gateway payment request failed with HTTP ${response.statusCode}.`);
    }

    const parsed = parseJson(response.body, 'Gateway payment request');
    const payment = parsed as Partial<{
      subaddress: string;
      amount_xmr: string;
      amount_piconero: string;
      expires_at: number;
      payment_id: string;
    }>;
    if (
      typeof payment.subaddress !== 'string' ||
      !/^8[0-9A-Za-z]{94}$/.test(payment.subaddress) ||
      typeof payment.amount_xmr !== 'string' ||
      typeof payment.amount_piconero !== 'string' ||
      !/^\d+$/.test(payment.amount_piconero) ||
      typeof payment.expires_at !== 'number' ||
      !Number.isSafeInteger(payment.expires_at) ||
      payment.expires_at <= 0 ||
      typeof payment.payment_id !== 'string' ||
      payment.payment_id.length === 0
    ) {
      throw new Error('Gateway returned an invalid payment request.');
    }

    return {
      subaddress: payment.subaddress,
      amountXmr: payment.amount_xmr,
      amountPiconero: payment.amount_piconero,
      expiresAt: payment.expires_at,
      paymentId: payment.payment_id,
    };
  }

  async getPaymentStatus(subaddress: string): Promise<GatewayPaymentStatus> {
    if (!/^8[0-9A-Za-z]{94}$/.test(subaddress)) {
      throw new Error('Gateway subaddress is malformed.');
    }
    const response = await this.transport.httpGet(
      `${this.baseUrl}/receive/${subaddress}`,
      undefined,
      DEFAULT_TIMEOUT_MS,
    );
    if (response.statusCode !== 200) {
      throw new Error(`Gateway status request failed with HTTP ${response.statusCode}.`);
    }

    const parsed = parseJson(response.body, 'Gateway payment status') as Partial<{
      status: string;
      amount_received_piconero: string;
      confirmations: number;
      txid: string | null;
    }>;
    const status = parsed.status;
    if (
      (status !== 'pending' && status !== 'confirmed' && status !== 'expired') ||
      typeof parsed.amount_received_piconero !== 'string' ||
      !/^\d+$/.test(parsed.amount_received_piconero) ||
      typeof parsed.confirmations !== 'number' ||
      !Number.isSafeInteger(parsed.confirmations) ||
      (parsed.txid !== null && typeof parsed.txid !== 'string')
    ) {
      throw new Error('Gateway returned an invalid payment status.');
    }

    return {
      status,
      amountReceivedPiconero: parsed.amount_received_piconero,
      confirmations: parsed.confirmations,
      txid: parsed.txid,
    };
  }
}

function parseJson(body: string, label: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${label} is not valid JSON.`);
  }
}
