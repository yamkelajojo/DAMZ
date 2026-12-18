/**
 * Converter Home Screen
 *
 * Entry point into the ZAR ↔ XMR conversion screen.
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
            DAMZ Converter
          </Text>
          <Text className="text-body text-text-secondary text-center mb-6">
            ZAR ↔ XMR P2P Exchange
          </Text>

          <Button variant="primary" fullWidth onPress={() => router.push('/convert')}>
            Convert ZAR ↔ XMR
          </Button>

          <Button variant="outline" fullWidth className="mt-3" disabled>
            Exchange Rates (coming soon)
          </Button>
        </Card>
      </ScrollView>
    </View>
  );
}
