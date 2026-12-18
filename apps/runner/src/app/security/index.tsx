import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Card, Button } from '@damz/ui';
import { checkForWipeCommand, type WipeCheckState } from '../../services/wipe';
import { loadRunnerIdentity } from '../../services/identity';

/**
 * Shows the state of the managed app-data wipe client. A real command is
 * executed automatically: it is only honoured after the Admin signature has
 * been verified against the pinned Admin DID.
 */
export default function SecurityScreen() {
  const [state, setState] = useState<WipeCheckState | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [runnerDid, setRunnerDid] = useState<string | null>(null);

  useEffect(() => {
    void loadRunnerIdentity()
      .then((identity) => setRunnerDid(identity.did))
      .catch(() => setRunnerDid(null));
  }, []);

  const check = async () => {
    setIsChecking(true);
    try {
      setState(await checkForWipeCommand());
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <View className="flex-1 bg-bg-primary">
      <ScrollView className="flex-1 p-6">
        <View className="gap-4">
          <Text className="text-title text-text-primary">Security</Text>
          <Text className="text-body text-text-secondary">
            Checks the Admin service for a signed app-data wipe command. Only a command
            signed by the pinned Admin DID and bound to this installation is executed.
          </Text>

          <Card variant="elevated" className="p-4 gap-3">
            <Text className="text-body text-text-primary font-medium">This installation</Text>
            <Text selectable className="text-caption text-text-secondary font-mono">
              {runnerDid ?? 'loading…'}
            </Text>
          </Card>

          <Card variant="elevated" className="p-4 gap-3">
            <Text className="text-body text-text-primary font-medium">Managed wipe</Text>
            <Button variant="secondary" fullWidth onPress={check} loading={isChecking} disabled={isChecking}>
              Check for wipe command
            </Button>

            {state && (
              <View className="gap-1">
                <Text className="text-caption text-text-secondary">Result: {state.result}</Text>
                {state.command && (
                  <Text className="text-caption text-text-secondary">
                    Command {state.command.id.slice(0, 8)} · {state.command.reasonCode} · expires{' '}
                    {new Date(state.command.expiresAt * 1000).toLocaleString()}
                  </Text>
                )}
                {state.error && <Text className="text-caption text-text-error">{state.error}</Text>}
              </View>
            )}
          </Card>

          <Text className="text-caption text-text-tertiary">
            Best effort: an offline or force-stopped device may never receive a command, and a
            completion receipt is the app report, not proof of physical erasure.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
