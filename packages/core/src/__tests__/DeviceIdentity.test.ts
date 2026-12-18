import * as SecureStore from 'expo-secure-store';
import { loadOrCreateDeviceIdentity } from '../identity/DeviceIdentity';

describe('loadOrCreateDeviceIdentity', () => {
  it('reuses a saved DID and creates a different DID after its storage entry is erased', async () => {
    let storedIdentity: string | null = null;
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => storedIdentity);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (_key, value) => {
      storedIdentity = value;
    });

    const beforeWipe = await loadOrCreateDeviceIdentity('test.runner.identity');
    const beforeWipeReload = await loadOrCreateDeviceIdentity('test.runner.identity');
    expect(beforeWipeReload.did).toBe(beforeWipe.did);

    storedIdentity = null;
    const afterWipe = await loadOrCreateDeviceIdentity('test.runner.identity');
    expect(afterWipe.did).not.toBe(beforeWipe.did);
    expect(storedIdentity).toContain(afterWipe.did);
  });
});
