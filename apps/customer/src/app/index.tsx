/**
 * Customer Home Screen
 *
 * Entry point into the catalog. The other destinations do not exist yet and are
 * shown as disabled rather than as buttons that silently do nothing.
 */

import { Text, View, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Button } from '@damz/ui';

export default function HomeScreen() {
  const router = useRouter();

  return (
    <View className="flex-1 items-center justify-center bg-bg-primary p-6">
      <ScrollView className="flex-1 w-full max-w-md">
        <Card variant="elevated" className="w-full gap-4 p-8">
          <Text className="text-title text-text-primary text-center mb-2">
            DAMZ Customer
          </Text>
          <Text className="text-body text-text-secondary text-center mb-6">
            Anonymous Medicine & Herb Delivery Platform
          </Text>

          <Button variant="primary" fullWidth onPress={() => router.push('/catalog')}>
            Browse Catalog
          </Button>

          <Button variant="secondary" fullWidth className="mt-3" disabled>
            My Orders (coming soon)
          </Button>

          <Button variant="outline" fullWidth className="mt-3" disabled>
            Wallet (coming soon)
          </Button>
        </Card>
      </ScrollView>
    </View>
  );
}
