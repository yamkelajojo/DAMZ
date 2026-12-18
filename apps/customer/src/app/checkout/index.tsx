/**
 * Checkout Screen — Customer
 *
 * Turns the catalog selection into an order against a Runner's signed price
 * list, requests a Monero payment from the Gateway, and records the wallet's
 * signed transaction metadata.
 */

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Card } from '@damz/ui';
import {
  getCustomerDatabase,
  TABLES,
  upsertDeviceIdentity,
  type CatalogItem,
  type ExchangeOffer,
  type Order,
  type PriceList,
  type RunnerDirectory,
  type RunnerPrice,
} from '@damz/db';
import { Q, type Database } from '@nozbe/watermelondb';
import {
  GatewayClient,
  MoneroWallet,
  recipientHashFromOnionAddress,
  type GatewayPaymentRequest,
  type GatewayPaymentStatus,
} from '@damz/core';
import { loadCustomerIdentity } from '../../services/identity';

interface OrderLine {
  itemId: string;
  displayName: string;
  quantity: number;
  unitPriceZar: string;
  lineTotalZar: string;
  lineCents: number;
}

interface RunnerChoice {
  did: string;
  onionAddress: string;
  displayName: string | null;
}

interface CheckoutState {
  stage: 'select_runner' | 'review_order' | 'payment_request' | 'payment_sent';
  runner?: RunnerChoice;
  items: OrderLine[];
  subtotalZar: string;
  deliveryFeeZar: string;
  totalZar: string;
  orderId?: string;
  payment?: GatewayPaymentRequest;
  paymentStatus?: GatewayPaymentStatus;
  txid?: string;
  error?: string;
}

const EMPTY_STATE: CheckoutState = {
  stage: 'select_runner',
  items: [],
  subtotalZar: '0.00',
  deliveryFeeZar: '0.00',
  totalZar: '0.00',
};

/** Parse a ZAR amount into integer cents; never uses floating point. */
function toCents(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) {
    throw new Error(`Invalid money value: ${value}`);
  }
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function fromCents(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

function parseQuantities(raw: string | undefined): Record<string, number> {
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('items must be a JSON object of item id to quantity');
  }
  const quantities: Record<string, number> = {};
  for (const [itemId, quantity] of Object.entries(parsed as Record<string, unknown>)) {
    if (
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 99
    ) {
      throw new Error(`invalid quantity for ${itemId}`);
    }
    quantities[itemId] = quantity;
  }
  return quantities;
}

async function currentRateXmrPerZar(database: Database): Promise<string> {
  const offers = await database
    .get<ExchangeOffer>(TABLES.EXCHANGE_OFFERS)
    .query(Q.where('direction', 'zar_to_xmr'))
    .fetch();
  const prices = offers
    .map((offer) => Number(offer.priceZarPerXmr))
    .filter((price) => Number.isFinite(price) && price > 0);
  if (prices.length === 0) {
    throw new Error('No ZAR/XMR exchange rate is available yet.');
  }
  const bestZarPerXmr = Math.max(...prices);
  return (1 / bestZarPerXmr).toFixed(18);
}

export default function CheckoutScreen() {
  const params = useLocalSearchParams<{ items?: string }>();
  const itemsParam = Array.isArray(params.items) ? params.items[0] : params.items;

  const [state, setState] = useState<CheckoutState>(EMPTY_STATE);
  const [runners, setRunners] = useState<RunnerChoice[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [catalogNames, setCatalogNames] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        setQuantities(parseQuantities(itemsParam));
      } catch (error) {
        setState((s) => ({ ...s, error: `Invalid catalog selection: ${error}` }));
      }

      try {
        const database = await getCustomerDatabase();
        const runnerRows = await database.get<RunnerDirectory>(TABLES.RUNNER_DIRECTORY).query().fetch();
        setRunners(
          runnerRows
            .filter((runner) => !runner.bannedAt)
            .map((runner) => ({
              did: runner.runnerDid,
              onionAddress: runner.onionAddress,
              displayName: runner.displayName ?? null,
            })),
        );
        const catalogRows = await database.get<CatalogItem>(TABLES.CATALOG_ITEMS).query().fetch();
        setCatalogNames(Object.fromEntries(catalogRows.map((row) => [row.id, row.displayName])));
      } catch (error) {
        setState((s) => ({ ...s, error: `Failed to load checkout data: ${error}` }));
      } finally {
        setIsLoading(false);
      }
    })();
  }, [itemsParam]);

  const selectRunner = async (runner: RunnerChoice) => {
    setIsLoading(true);
    try {
      const database = await getCustomerDatabase();
      const priceList = await database
        .get<PriceList>(TABLES.PRICE_LISTS)
        .query(Q.where('runner_did', runner.did), Q.where('is_current', true))
        .fetch()
        .then((rows) => rows[0]);
      if (!priceList) throw new Error('This runner has no published price list yet.');

      const prices = await database
        .get<RunnerPrice>(TABLES.RUNNER_PRICES)
        .query(Q.where('price_list_id', priceList.id))
        .fetch();
      const priceByItem = new Map(prices.map((price) => [price.itemId, price]));

      const entries = Object.entries(quantities);
      if (entries.length === 0) throw new Error('No items were selected.');

      const lines: OrderLine[] = entries.map(([itemId, quantity]) => {
        const price = priceByItem.get(itemId);
        if (!price || !price.available) {
          throw new Error(`Runner does not sell ${catalogNames[itemId] ?? itemId}.`);
        }
        const unitCents = toCents(price.priceZar);
        const lineCents = unitCents * quantity;
        return {
          itemId,
          displayName: catalogNames[itemId] ?? itemId,
          quantity,
          unitPriceZar: price.priceZar,
          lineTotalZar: fromCents(lineCents),
          lineCents,
        };
      });

      const subtotalCents = lines.reduce((sum, line) => sum + line.lineCents, 0);
      const deliveryCents = priceList.deliveryFeeZar ? toCents(priceList.deliveryFeeZar) : 0;

      setState((s) => ({
        ...s,
        runner,
        items: lines,
        subtotalZar: fromCents(subtotalCents),
        deliveryFeeZar: fromCents(deliveryCents),
        totalZar: fromCents(subtotalCents + deliveryCents),
        stage: 'review_order',
        error: undefined,
      }));
    } catch (error) {
      setState((s) => ({ ...s, error: `Failed to select runner: ${error}` }));
    } finally {
      setIsLoading(false);
    }
  };

  const placeOrder = async () => {
    const { runner, items, totalZar, deliveryFeeZar } = state;
    if (!runner) return;

    setIsLoading(true);
    try {
      const gatewayUrl = process.env.EXPO_PUBLIC_DAMZ_GATEWAY_ONION_URL?.trim();
      if (!gatewayUrl) {
        throw new Error('Payment gateway is not configured (EXPO_PUBLIC_DAMZ_GATEWAY_ONION_URL).');
      }

      const database = await getCustomerDatabase();
      const identity = await loadCustomerIdentity();
      await upsertDeviceIdentity(database, {
        did: identity.did,
        publicKey: identity.publicKeyMultibase,
      });

      const orderId = crypto.randomUUID();
      const rateXmrPerZar = await currentRateXmrPerZar(database);
      const payment = await new GatewayClient(gatewayUrl).requestPayment({
        orderId,
        runnerDid: runner.did,
        runnerOnionHash: await recipientHashFromOnionAddress(runner.onionAddress),
        amountZar: totalZar,
        rateXmrPerZar: rateXmrPerZar,
        expiresInSeconds: 900,
      });

      await database.write(async () => {
        await database.get<Order>(TABLES.ORDERS).create((record) => {
          record._raw.id = orderId;
          record.customerDid = identity.did;
          record.runnerDid = runner.did;
          record.status = 'pending_payment';
          record.disputeState = 'none';
          record.totalZar = totalZar;
          record.deliveryFeeZar = deliveryFeeZar;
          record.moneroSubaddress = payment.subaddress;
          record.expiresAt = payment.expiresAt * 1000;
          record.createdAt = new Date();
          record.updatedAt = new Date();
        });

        const itemCollection = database.get(TABLES.ORDER_ITEMS);
        for (const line of items) {
          await itemCollection.create((record: any) => {
            record._raw.id = crypto.randomUUID();
            record.orderId = orderId;
            record.itemId = line.itemId;
            record.displayName = line.displayName;
            record.quantity = line.quantity;
            record.unitPriceZar = line.unitPriceZar;
            record.lineTotalZar = line.lineTotalZar;
          });
        }
      });

      setState((s) => ({ ...s, orderId, payment, stage: 'payment_request', error: undefined }));
    } catch (error) {
      setState((s) => ({ ...s, error: `Failed to place order: ${error}` }));
    } finally {
      setIsLoading(false);
    }
  };

  const payWithWallet = async () => {
    if (!state.payment || !state.orderId) return;

    setIsLoading(true);
    try {
      const wallet = MoneroWallet.getInstance();
      if (!(await wallet.hasWallet())) {
        throw new Error('No wallet found. Create or restore a wallet first.');
      }

      const result = await wallet.createTransaction(
        state.payment.subaddress,
        state.payment.amountPiconero,
        1,
        0,
      );

      const database = await getCustomerDatabase();
      await database.write(async () => {
        const order = await database.get<Order>(TABLES.ORDERS).find(state.orderId!);
        await order.update((record) => {
          record.paymentTxid = result.txid;
          record.updatedAt = new Date();
        });
      });

      setState((s) => ({ ...s, txid: result.txid, stage: 'payment_sent', error: undefined }));
    } catch (error) {
      setState((s) => ({ ...s, error: `Payment failed: ${error}` }));
    } finally {
      setIsLoading(false);
    }
  };

  const checkPaymentStatus = async () => {
    if (!state.payment) return;
    try {
      const gatewayUrl = process.env.EXPO_PUBLIC_DAMZ_GATEWAY_ONION_URL?.trim();
      if (!gatewayUrl) throw new Error('Payment gateway is not configured.');
      const paymentStatus = await new GatewayClient(gatewayUrl).getPaymentStatus(
        state.payment.subaddress,
      );
      setState((s) => ({ ...s, paymentStatus }));
    } catch (error) {
      setState((s) => ({ ...s, error: `Failed to check payment: ${error}` }));
    }
  };

  const formatMoney = (amount: string) => `R${amount}`;

  if (isLoading && state.stage === 'select_runner' && runners.length === 0 && !state.error) {
    return (
      <View className="flex-1 items-center justify-center bg-bg-primary">
        <ActivityIndicator size="large" />
        <Text className="mt-4 text-body text-text-secondary">Loading runners…</Text>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-bg-primary">
      <ScrollView className="flex-1 p-6">
        {state.stage === 'select_runner' && (
          <View className="gap-4">
            <Card variant="elevated" className="p-6">
              <Text className="text-title text-text-primary mb-2">Select Runner</Text>
              <Text className="text-body text-text-secondary mb-4">
                Choose a runner to place your order with.
              </Text>

              {runners.length === 0 ? (
                <Text className="text-body text-text-secondary">
                  No approved runners are available yet.
                </Text>
              ) : (
                <View className="gap-2">
                  {runners.map((runner) => (
                    <Pressable
                      key={runner.did}
                      className="min-h-12 flex-row items-center justify-between rounded-xl border border-border p-4"
                      onPress={() => void selectRunner(runner)}
                    >
                      <View className="flex-1">
                        <Text className="text-body text-text-primary font-medium">
                          {runner.displayName ?? runner.did.slice(0, 24)}
                        </Text>
                        <Text className="text-caption text-text-secondary">
                          {runner.onionAddress.slice(0, 20)}…
                        </Text>
                      </View>
                      <Text className="text-caption text-text-brand">Select</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </Card>
          </View>
        )}

        {state.stage === 'review_order' && (
          <View className="gap-4">
            <Card variant="elevated" className="p-6">
              <Text className="text-title text-text-primary mb-2">Review Order</Text>
              <Text className="text-caption text-text-secondary">
                Runner: {state.runner?.displayName ?? state.runner?.did.slice(0, 16)}…
              </Text>

              <View className="mt-4">
                {state.items.map((item) => (
                  <View
                    key={item.itemId}
                    className="flex-row justify-between items-center py-2 border-b border-border-subtle"
                  >
                    <Text className="text-body text-text-primary">
                      {item.displayName} × {item.quantity}
                    </Text>
                    <Text className="text-body text-text-primary">
                      {formatMoney(item.lineTotalZar)}
                    </Text>
                  </View>
                ))}
                <View className="flex-row justify-between items-center pt-2 border-t border-border">
                  <Text className="text-body text-text-primary">Subtotal</Text>
                  <Text className="text-body text-text-primary">
                    {formatMoney(state.subtotalZar)}
                  </Text>
                </View>
                <View className="flex-row justify-between items-center">
                  <Text className="text-body text-text-primary">Delivery Fee</Text>
                  <Text className="text-body text-text-primary">
                    {formatMoney(state.deliveryFeeZar)}
                  </Text>
                </View>
                <View className="flex-row justify-between items-center pt-2">
                  <Text className="text-title text-text-primary">Total</Text>
                  <Text className="text-title text-text-primary">
                    {formatMoney(state.totalZar)}
                  </Text>
                </View>
              </View>
            </Card>

            <Button
              variant="primary"
              fullWidth
              onPress={placeOrder}
              loading={isLoading}
              disabled={isLoading}
            >
              Place Order & Request Payment
            </Button>
          </View>
        )}

        {state.stage === 'payment_request' && state.payment && (
          <View className="gap-4">
            <Card variant="elevated" className="p-6">
              <Text className="text-title text-text-primary mb-2">Payment Requested</Text>
              <Text className="text-body text-text-secondary">
                Order #{state.orderId?.slice(0, 8)}
              </Text>
              <Text className="text-body text-text-secondary">
                Total: {formatMoney(state.totalZar)}
              </Text>
              <View className="gap-2 mt-4">
                <Text className="text-caption text-text-secondary">Subaddress</Text>
                <Text selectable className="text-body text-text-primary font-mono">
                  {state.payment.subaddress}
                </Text>
                <Text className="text-caption text-text-secondary">Amount</Text>
                <Text className="text-body text-text-primary">
                  {state.payment.amountXmr} XMR
                </Text>
              </View>
            </Card>

            <Button
              variant="primary"
              fullWidth
              onPress={payWithWallet}
              loading={isLoading}
              disabled={isLoading}
            >
              Sign XMR Payment
            </Button>
          </View>
        )}

        {state.stage === 'payment_sent' && (
          <View className="gap-4">
            <Card variant="elevated" className="p-6">
              <Text className="text-title text-text-primary mb-2">Transaction Signed</Text>
              {state.txid && (
                <Text selectable className="text-caption text-text-primary font-mono">
                  {state.txid}
                </Text>
              )}
              <Text className="text-caption text-text-secondary mt-2">
                This build has no transaction broadcast step, so the payment is not yet
                on the network. The Gateway will report it as pending until it is
                broadcast and confirmed.
              </Text>
            </Card>

            <Button variant="secondary" fullWidth onPress={checkPaymentStatus}>
              Check Payment Status
            </Button>

            {state.paymentStatus && (
              <Card variant="outlined" className="p-4">
                <Text className="text-body text-text-primary">
                  Status: {state.paymentStatus.status} ·{' '}
                  {state.paymentStatus.confirmations} confirmations
                </Text>
                <Text className="text-caption text-text-secondary">
                  Received: {state.paymentStatus.amountReceivedPiconero} piconero
                </Text>
              </Card>
            )}
          </View>
        )}

        {state.error && (
          <Card variant="outlined" className="p-4 mb-4" style={{ borderColor: '#B42318' }}>
            <Text className="text-body text-text-error">{state.error}</Text>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}
