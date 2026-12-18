/**
 * Orders Screen — Runner
 *
 * Lists orders awaiting payment/acceptance. Payment confirmation itself is
 * handled by the encrypted inbox service started by the home screen; this
 * screen deliberately does not open a second relay poller.
 */

import { useCallback, useEffect, useState } from 'react';
import { FlatList, Text, View, ActivityIndicator } from 'react-native';
import { Card, Button, ToastContainer, toastSuccess } from '@damz/ui';
import { getRunnerDatabase, TABLES, Order, OrderItem as OrderItemModel } from '@damz/db';
import { Q } from '@nozbe/watermelondb';

interface OrderSummary {
  id: string;
  customerDid: string;
  totalZar: string;
  status: string;
  createdAt: number;
  items?: {
    displayName: string;
    quantity: number;
    lineTotalZar: string;
  }[];
}

export default function OrdersScreen() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadOrders = useCallback(async () => {
    try {
      const db = await getRunnerDatabase();
      const records = await db
        .get<Order>(TABLES.ORDERS)
        .query(Q.where('status', 'pending_payment'), Q.sortBy('created_at', Q.desc))
        .fetch();

      const ordersWithItems = await Promise.all(
        records.map(async (record) => {
          const items = await db
            .get<OrderItemModel>(TABLES.ORDER_ITEMS)
            .query(Q.where('order_id', record.id))
            .fetch();

          return {
            id: record.id,
            customerDid: record.customerDid,
            // `total_zar` already includes the delivery fee: the Customer
            // freezes the full total at placement. Adding the fee again here
            // displayed a different amount than the Customer paid.
            totalZar: record.totalZar,
            status: record.status,
            createdAt: record.createdAt.getTime(),
            items: items.map((item) => ({
              displayName: item.displayName,
              quantity: item.quantity,
              lineTotalZar: item.lineTotalZar,
            })),
          };
        })
      );

      setOrders(ordersWithItems);
    } catch (error) {
      console.error('Failed to load orders:', error);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state updates happen after the awaits inside loadOrders.
    void (async () => {
      await loadOrders();
    })();
  }, [loadOrders]);

  const acceptOrder = async (orderId: string) => {
    try {
      const db = await getRunnerDatabase();
      await db.write(async () => {
        const order = await db.get<Order>(TABLES.ORDERS).find(orderId);
        await order.update((row) => {
          row.status = 'accepted';
          row.updatedAt = new Date();
        });
      });

      setOrders((prev) => prev.filter((order) => order.id !== orderId));
      toastSuccess('Order accepted', {
        message: `Order ${orderId.slice(0, 8)} accepted. Proceed to delivery.`,
      });
    } catch (error) {
      console.error('Failed to accept order:', error);
    }
  };

  const formatMoney = (amount: string) => `R${amount}`;

  const renderItem = ({ item }: { item: OrderSummary }) => (
    <Card variant="elevated" className="p-4 mb-2">
      <View className="gap-2">
        <View className="flex-row justify-between items-start">
          <View className="flex-1">
            <Text className="text-body text-text-primary font-medium">
              Order #{item.id.slice(0, 8)}
            </Text>
            <Text className="text-caption text-text-secondary">
              Customer: {item.customerDid.slice(0, 12) || 'unknown'}…
            </Text>
          </View>
          <Text className="text-body text-text-primary font-medium">
            {formatMoney(item.totalZar)}
          </Text>
        </View>

        <View className="mt-2">
          {item.items?.map((orderItem, idx) => (
            <View key={idx} className="flex-row justify-between items-center py-1">
              <Text className="text-caption text-text-secondary">
                {orderItem.displayName} × {orderItem.quantity}
              </Text>
              <Text className="text-caption text-text-secondary">
                {formatMoney(orderItem.lineTotalZar)}
              </Text>
            </View>
          ))}
        </View>

        <View className="flex-row justify-between items-center pt-2 border-t border-border-subtle">
          <Text className="text-caption text-text-secondary">
            Placed {new Date(item.createdAt).toLocaleTimeString()}
          </Text>
          <Button variant="primary" size="sm" onPress={() => void acceptOrder(item.id)}>
            Accept
          </Button>
        </View>
      </View>
    </Card>
  );

  return (
    <View className="flex-1 bg-bg-primary">
      <ToastContainer />
      <View className="p-6">
        <Text className="text-title text-text-primary mb-2">Orders</Text>
        <Text className="text-body text-text-secondary mb-4">
          Pending orders awaiting payment and acceptance.
        </Text>

        {isLoading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator size="large" />
          </View>
        ) : orders.length === 0 ? (
          <Card variant="default" className="p-8">
            <Text className="text-body text-text-secondary text-center">No pending orders.</Text>
            <Text className="text-caption text-text-tertiary text-center mt-2">
              Orders will appear here when customers place orders against your
              price list.
            </Text>
          </Card>
        ) : (
          <FlatList
            data={orders}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            refreshing={isRefreshing}
            onRefresh={() => {
              setIsRefreshing(true);
              void loadOrders();
            }}
          />
        )}
      </View>
    </View>
  );
}
