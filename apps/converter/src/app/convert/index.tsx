/**
 * Converter Screen — ZAR ↔ XMR
 *
 * Supports ZAR→XMR (customer buying XMR) and XMR→ZAR (runner cashing out).
 * Uses P2P exchange rates from XmrBazaar and Haveno.
 */

import { useState, useEffect } from 'react';
import { Text, View, Pressable, ScrollView } from 'react-native';
import { Card, Button, Input, toastSuccess, toastError } from '@damz/ui';
import { getCustomerDatabase, TABLES } from '@damz/db';

type Direction = 'zar_to_xmr' | 'xmr_to_zar';

interface ExchangeOffer {
  source: 'xmrbazaar' | 'haveno';
  direction: Direction;
  priceZarPerXmr: string;
  minAmount: string;
  maxAmount: string;
  paymentMethod: string;
  traderRating: number;
}

interface ConverterState {
  direction: Direction;
  inputAmount: string;
  exchangeRate: string;
  offers: ExchangeOffer[];
  selectedOffer: ExchangeOffer | null;
  isLoading: boolean;
  stage: 'idle' | 'quote' | 'executing' | 'completed' | 'error';
  error?: string;
  swapId?: string;
}

const DEFAULT_OFFERS: ExchangeOffer[] = [
  {
    source: 'xmrbazaar',
    direction: 'zar_to_xmr',
    priceZarPerXmr: '1250.00',
    minAmount: '500.00',
    maxAmount: '50000.00',
    paymentMethod: 'Bank Transfer / Instant EFT',
    traderRating: 4.8,
  },
  {
    source: 'haveno',
    direction: 'zar_to_xmr',
    priceZarPerXmr: '1275.00',
    minAmount: '1000.00',
    maxAmount: '100000.00',
    paymentMethod: 'Haveno DEX (2-of-3 multisig)',
    traderRating: 4.5,
  },
  {
    source: 'xmrbazaar',
    direction: 'xmr_to_zar',
    priceZarPerXmr: '1225.00',
    minAmount: '0.01',
    maxAmount: '10.00',
    paymentMethod: 'Bank Transfer / Instant EFT',
    traderRating: 4.8,
  },
  {
    source: 'haveno',
    direction: 'xmr_to_zar',
    priceZarPerXmr: '1200.00',
    minAmount: '0.005',
    maxAmount: '20.00',
    paymentMethod: 'Haveno DEX (2-of-3 multisig)',
    traderRating: 4.5,
  },
];

/** XMR/ZAR quote for an offer, or null when the input is not a valid amount. */
function quoteOutput(
  direction: Direction,
  inputAmount: string,
  offer: ExchangeOffer | null
): number | null {
  if (!offer) return null;
  const input = Number(inputAmount);
  const rate = Number(offer.priceZarPerXmr);
  if (!Number.isFinite(input) || input <= 0 || !Number.isFinite(rate) || rate <= 0) return null;
  return direction === 'zar_to_xmr' ? input / rate : input * rate;
}

export default function ConvertScreen() {
  const [state, setState] = useState<ConverterState>({
    direction: 'zar_to_xmr',
    inputAmount: '',
    exchangeRate: '',
    offers: [],
    selectedOffer: null,
    isLoading: true,
    stage: 'idle',
  });

  useEffect(() => {
    loadOffers();
  }, []);

  const loadOffers = async () => {
    try {
      const db = await getCustomerDatabase();
      const offersCol = db.get(TABLES.EXCHANGE_OFFERS);
      const records = await offersCol.query().fetch();

      if (records.length > 0) {
        setState((s) => ({
          ...s,
          offers: records.map((r: any) => ({
            source: r.source,
            direction: r.direction,
            priceZarPerXmr: r.priceZarPerXmr,
            minAmount: r.minAmount,
            maxAmount: r.maxAmount,
            paymentMethod: r.paymentMethod || '',
            traderRating: r.traderRating || 0,
          })),
          isLoading: false,
        }));
      } else {
        // Seed with default offers
        setState((s) => ({
          ...s,
          offers: DEFAULT_OFFERS,
          isLoading: false,
        }));
      }
    } catch {
      setState((s) => ({ ...s, offers: DEFAULT_OFFERS, isLoading: false }));
    }
  };

  const toggleDirection = () => {
    setState((s) => ({
      ...s,
      direction: s.direction === 'zar_to_xmr' ? 'xmr_to_zar' : 'zar_to_xmr',
      inputAmount: '',
      selectedOffer: null,
      stage: 'idle',
    }));
  };

  const selectOffer = (offer: ExchangeOffer) => {
    setState((s) => ({ ...s, selectedOffer: offer }));
  };

  // Derived during render: the previous version stored the quote in state and
  // recomputed it from stale state right after setState, so the displayed
  // output lagged one edit behind and was empty on offer selection.
  const outputAmount = quoteOutput(state.direction, state.inputAmount, state.selectedOffer);

  const executeSwap = async () => {
    if (!state.selectedOffer || !state.inputAmount) {
      toastError('Please enter an amount and select an offer');
      return;
    }
    if (outputAmount === null) {
      toastError('Enter a valid amount');
      return;
    }

    const input = Number(state.inputAmount);
    const minimum = Number(state.selectedOffer.minAmount);
    const maximum = Number(state.selectedOffer.maxAmount);
    if (input < minimum || input > maximum) {
      toastError(`Amount must be between ${state.selectedOffer.minAmount} and ${state.selectedOffer.maxAmount}`);
      return;
    }

    setState((s) => ({ ...s, stage: 'executing' }));

    try {
      const swapId = crypto.randomUUID();

      const db = await getCustomerDatabase();
      const swapCol = db.get(TABLES.SWAPS);

      await db.write(async () => {
        await swapCol.create((record: any) => {
          record._raw.id = swapId;
          record.persona = 'customer';
          record.direction = state.direction;
          record.status = 'pending';
          // Amounts are stored in their own integer units, in the field that
          // matches the currency: ZAR in cents, XMR in piconero.
          if (state.direction === 'zar_to_xmr') {
            record.zarAmountCents = Math.round(input * 100);
            record.xmrAmountPico = Math.round(outputAmount * 1e12);
          } else {
            record.xmrAmountPico = Math.round(input * 1e12);
            record.zarAmountCents = Math.round(outputAmount * 100);
          }
          record.createdAt = Date.now();
          record.expiresAt = Date.now() + 3600000; // 1 hour
        });
      });

      setState((s) => ({
        ...s,
        swapId,
        stage: 'completed',
      }));

      toastSuccess('Swap created', {
        message: `${state.direction === 'zar_to_xmr' ? 'ZAR→XMR' : 'XMR→ZAR'} swap initiated`,
      });
    } catch (error) {
      setState((s) => ({
        ...s,
        stage: 'error',
        error: `Swap failed: ${error}`,
      }));
      toastError('Swap failed');
    }
  };

  const availableOffers = state.offers.filter(
    (o) => o.direction === state.direction
  );


  return (
    <View className="flex-1 bg-bg-primary">
      <ScrollView className="flex-1 p-6">
        <View className="gap-4">
          <View className="gap-2">
            <Text className="text-title text-text-primary">Converter</Text>
            <Text className="text-body text-text-secondary">
              ZAR ↔ XMR P2P exchange
            </Text>
          </View>

          {/* Direction Toggle */}
          <Card variant="outlined" className="p-4">
            <View className="flex-row items-center justify-between gap-4">
              <View className="flex-1">
                <Text className="text-caption text-text-secondary">From</Text>
                <Pressable
                  onPress={toggleDirection}
                  className="flex-row items-center gap-2"
                >
                  <Text className="text-body text-text-primary font-medium">
                    {state.direction === 'zar_to_xmr' ? 'ZAR' : 'XMR'}
                  </Text>
                  <Text className="text-caption text-text-brand">▼</Text>
                </Pressable>
              </View>
              <View className="w-10 h-1 bg-border" />
              <View className="flex-1">
                <Text className="text-caption text-text-secondary">To</Text>
                <Pressable
                  onPress={toggleDirection}
                  className="flex-row items-center gap-2"
                >
                  <Text className="text-body text-text-primary font-medium">
                    {state.direction === 'zar_to_xmr' ? 'XMR' : 'ZAR'}
                  </Text>
                  <Text className="text-caption text-text-brand">▼</Text>
                </Pressable>
              </View>
            </View>
          </Card>

          {/* Input */}
          <Card variant="elevated" className="p-4">
            <View className="gap-3">
              <Input
                label={
                  state.direction === 'zar_to_xmr' ? 'ZAR Amount' : 'XMR Amount'
                }
                value={state.inputAmount}
                onChangeText={(text) => {
                  setState((s) => ({ ...s, inputAmount: text }));
                }}
                keyboardType="numeric"
              />

              {state.selectedOffer && (
                <View className="gap-1">
                  <Text className="text-caption text-text-secondary">
                    Rate: 1 XMR = R{state.selectedOffer.priceZarPerXmr}
                  </Text>
                  <Text className="text-caption text-text-secondary">
                    Source: {state.selectedOffer.source} ({state.selectedOffer.paymentMethod})
                  </Text>
                  <Text className="text-caption text-text-secondary">
                    Trader rating: {state.selectedOffer.traderRating}/5
                  </Text>
                </View>
              )}

              <View className="gap-1">
                <Text className="text-caption text-text-secondary">
                  You receive
                </Text>
                <Text className="text-title text-text-primary font-mono">
                  {outputAmount === null ? '—' : outputAmount.toFixed(state.direction === 'zar_to_xmr' ? 8 : 2)}
                  {state.direction === 'zar_to_xmr' ? ' XMR' : ' ZAR'}
                </Text>
              </View>
            </View>
          </Card>

          {/* Exchange Offers */}
          <Card variant="elevated" className="p-4">
            <View className="gap-2">
              <Text className="text-body text-text-primary font-medium mb-2">
                Available Offers
              </Text>
              {availableOffers.map((offer) => (
                <Pressable
                  key={`${offer.source}-${offer.direction}`}
                  onPress={() => selectOffer(offer)}
                  className={`min-h-12 flex-row items-center justify-between rounded-xl border p-3 ${
                    state.selectedOffer?.source === offer.source &&
                    state.selectedOffer?.direction === offer.direction
                      ? 'bg-surface-primary border-brand'
                      : 'border-border'
                  }`}
                >
                  <View>
                    <Text className="text-body text-text-primary font-medium">
                      {offer.source}
                    </Text>
                    <Text className="text-caption text-text-secondary">
                      {offer.paymentMethod}
                    </Text>
                  </View>
                  <View>
                    <Text className="text-body text-text-primary font-medium">
                      R{offer.priceZarPerXmr}/XMR
                    </Text>
                    <Text className="text-caption text-text-secondary">
                      {offer.traderRating}/5 ★
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </Card>

          {/* Action */}
          {state.selectedOffer && state.inputAmount && parseFloat(state.inputAmount) > 0 ? (
            <Button
              variant="primary"
              fullWidth
              onPress={executeSwap}
              loading={state.stage === 'executing'}
              disabled={state.stage === 'executing'}
            >
              {state.stage === 'completed' ? 'Swap Completed' : 'Execute Swap'}
            </Button>
          ) : (
            <Button
              variant="primary"
              fullWidth
              disabled
            >
              Enter amount and select offer
            </Button>
          )}

          {state.stage === 'completed' && (
            <Card variant="elevated" className="p-4 mt-4" style={{ borderColor: '#2D6A4F' }}>
              <View className="gap-2">
                <Text className="text-body text-text-success font-medium">
                  Swap Created
                </Text>
                {state.swapId && (
                  <View className="gap-1">
                    <Text className="text-caption text-text-secondary">Swap ID</Text>
                    <Text className="text-body text-text-primary font-mono selectable">
                      {state.swapId.slice(0, 8)}…
                    </Text>
                  </View>
                )}
                <Text className="text-caption text-text-secondary">
                  Funds will be available once the counterparty confirms.
                </Text>
              </View>
            </Card>
          )}

          {state.error && (
            <Card variant="outlined" className="p-4 mb-4" style={{ borderColor: '#B42318' }}>
              <Text className="text-body text-text-error">{state.error}</Text>
            </Card>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
