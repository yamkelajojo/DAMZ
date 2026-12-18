/**
 * Catalog Screen — Customer
 *
 * Displays the 8 catalog items available for ordering. Items are seeded from
 * the database on first launch. The chosen quantities are passed to checkout.
 */

import { useEffect, useMemo, useState } from 'react';
import { FlatList, Text, View, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { Card } from '@damz/ui';
import { getCustomerDatabase, initializeDatabase, TABLES } from '@damz/db';
import type { CatalogItem } from '@damz/types';

const FALLBACK_ITEMS: CatalogItem[] = [
  { id: 'cabbage', display_name: 'Cabbage', sort_order: 1 },
  { id: 'spinach', display_name: 'Spinach', sort_order: 2 },
  { id: 'cinnamon', display_name: 'Cinnamon', sort_order: 3 },
  { id: 'cauliflower', display_name: 'Cauliflower', sort_order: 4 },
  { id: 'rock_salt', display_name: 'Rock Salt', sort_order: 5 },
  { id: 'flour', display_name: 'Flour', sort_order: 6 },
  { id: 'bicarbonate_of_soda', display_name: 'Bicarbonate of Soda', sort_order: 7 },
  { id: 'grape_soda', display_name: 'Grape Soda (Small Bottle)', sort_order: 8 },
];

export default function CatalogScreen() {
  const router = useRouter();
  const [items, setItems] = useState<CatalogItem[]>(FALLBACK_ITEMS);
  const [selectedItems, setSelectedItems] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadCatalog() {
      try {
        await initializeDatabase('customer');
        const db = await getCustomerDatabase();
        const records = await db.get(TABLES.CATALOG_ITEMS).query().fetch();
        if (records.length > 0) {
          setItems(
            records
              .map((record: any) => ({
                id: record.id,
                display_name: record.displayName,
                sort_order: record.sortOrder,
              }))
              .sort((a: CatalogItem, b: CatalogItem) => a.sort_order - b.sort_order),
          );
        }
      } catch (loadError) {
        setError(`Failed to load catalog: ${loadError}`);
      }
    }
    void loadCatalog();
  }, []);

  const changeQuantity = (itemId: string, delta: 1 | -1) => {
    setSelectedItems((prev) => {
      const next = { ...prev };
      const quantity = (next[itemId] ?? 0) + delta;
      if (quantity <= 0) {
        delete next[itemId];
      } else {
        next[itemId] = quantity;
      }
      return next;
    });
  };

  const selectedCount = useMemo(
    () => Object.values(selectedItems).reduce((sum, quantity) => sum + quantity, 0),
    [selectedItems],
  );

  const continueToCheckout = () => {
    if (selectedCount === 0) return;
    router.push({
      pathname: '/checkout',
      params: { items: JSON.stringify(selectedItems) },
    });
  };

  return (
    <View className="flex-1 bg-bg-primary">
      <View className="gap-4 p-6">
        <Text className="text-title text-text-primary">Catalog</Text>
        <Text className="text-body text-text-secondary">
          Select items to order. Prices are set by the runner.
        </Text>

        {error && <Text className="text-body text-text-error">{error}</Text>}

        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const quantity = selectedItems[item.id] ?? 0;
            return (
              <Card
                variant="elevated"
                className="flex-row items-center justify-between p-4 mb-2"
              >
                <View className="flex-1">
                  <Text className="text-body text-text-primary font-medium">
                    {item.display_name}
                  </Text>
                  <Text className="text-caption text-text-secondary">
                    Item #{item.sort_order} · {item.id.replace(/_/g, ' ')}
                  </Text>
                </View>
                <View className="flex-row items-center gap-2">
                  <Pressable
                    accessibilityLabel={`Decrease ${item.display_name}`}
                    accessibilityRole="button"
                    disabled={quantity === 0}
                    onPress={() => changeQuantity(item.id, -1)}
                    className="min-h-10 min-w-10 justify-center rounded-md bg-surface-primary px-2"
                  >
                    <Text className="text-body text-text-primary text-center">−</Text>
                  </Pressable>
                  <Text className="text-body text-text-primary font-medium w-8 text-center">
                    {quantity}
                  </Text>
                  <Pressable
                    accessibilityLabel={`Increase ${item.display_name}`}
                    accessibilityRole="button"
                    onPress={() => changeQuantity(item.id, 1)}
                    className="min-h-10 min-w-10 justify-center rounded-md bg-surface-primary px-2"
                  >
                    <Text className="text-body text-text-primary text-center">+</Text>
                  </Pressable>
                </View>
              </Card>
            );
          }}
        />

        {selectedCount > 0 && (
          <View className="mt-4">
            <Card variant="elevated" className="p-4">
              <View className="flex-row justify-between items-center mb-2">
                <Text className="text-body text-text-primary">
                  {selectedCount} item{selectedCount !== 1 ? 's' : ''} selected
                </Text>
                <Text className="text-body text-text-primary font-medium">
                  Runner sets price
                </Text>
              </View>
              <Text className="text-caption text-text-secondary">
                Continue to choose a runner. The signed price list is applied at
                checkout.
              </Text>
            </Card>
          </View>
        )}
      </View>

      {selectedCount > 0 && (
        <View
          className="absolute bottom-0 left-0 right-0 p-6 bg-bg-primary border-t border-border"
          style={{ shadowColor: '#020101', shadowOpacity: 0.1, shadowOffset: { width: 0, height: -2 }, elevation: 4 }}
        >
          <Pressable
            accessibilityRole="button"
            className="min-h-12 flex-row items-center justify-center rounded-xl bg-action-primary"
            onPress={continueToCheckout}
          >
            <Text className="text-action-primary-fg font-medium">
              Continue to Checkout ({selectedCount})
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
