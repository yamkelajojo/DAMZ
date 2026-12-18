/**
 * Delivery Screen — Runner
 *
 * Captures delivery proof photo, generates a location check (ZK when real
 * sensor data is available, otherwise an explicitly non-ZK coarse geohash
 * check), encrypts the bundle, uploads it, and sends the CID plus the bundle
 * key to the Customer in an authenticated HPKE envelope over the relay.
 */

import { useState } from 'react';
import { Text, View, ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Card, Button, toastSuccess, toastError } from '@damz/ui';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { getRunnerDatabase, TABLES, Order, Contact } from '@damz/db';
import { Q } from '@nozbe/watermelondb';
import {
  encodeGeohash,
  IPFSStorage,
  PhotoAttestation,
  RelayClient,
  sealHpkeAuth,
  TorManager,
  ZKProofManager,
  recipientHashFromOnionAddress,
} from '@damz/core';
import { createProofBundleId } from '@damz/types';
import { ensureRunnerTorStarted } from '../../services/tor';
import { loadRunnerIdentity } from '../../services/identity';

const RELAY_TTL_SECONDS = 7 * 24 * 60 * 60;

interface DeliveryState {
  stage: 'idle' | 'capturing' | 'proving' | 'encrypting' | 'uploading' | 'sent' | 'error';
  photoUri?: string;
  locationProof?: LocationProofSummary;
  cid?: string;
  error?: string;
}

interface LocationProofSummary {
  isValid: boolean;
  zkProof: boolean;
  coarseGeohash: boolean;
  confidenceScore?: number;
}

interface MeasuredLocation {
  latitude: number;
  longitude: number;
  altitude: number | null;
  accuracy: number | null;
  geohash: string;
}

function param(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export default function DeliveryScreen() {
  const params = useLocalSearchParams<{
    orderId?: string;
    customerDid?: string;
    deliveryGeohash?: string;
    radiusMeters?: string;
  }>();
  const orderId = param(params.orderId);
  const customerDid = param(params.customerDid);
  const deliveryGeohash = param(params.deliveryGeohash);
  const radiusMeters = Number(param(params.radiusMeters) || '100');

  const [state, setState] = useState<DeliveryState>({ stage: 'idle' });

  if (!orderId || !customerDid || !deliveryGeohash) {
    return (
      <View className="flex-1 items-center justify-center bg-bg-primary p-6">
        <Text className="text-body text-text-error text-center">
          Delivery needs an order, a customer DID and the delivery geohash.
        </Text>
      </View>
    );
  }

  const capturePhoto = async () => {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (permission.granted !== true) {
      toastError('Camera permission required');
      return;
    }

    setState((s) => ({ ...s, stage: 'capturing' }));
    try {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });
      const photoUri = result.canceled ? undefined : result.assets[0]?.uri;
      setState((s) => ({ ...s, photoUri, stage: 'idle' }));
    } catch {
      setState((s) => ({ ...s, stage: 'idle', error: 'Failed to capture photo' }));
      toastError('Failed to capture photo');
    }
  };

  const measureLocation = async (): Promise<MeasuredLocation | null> => {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.granted !== true) {
      toastError('Location permission required');
      return null;
    }

    const location = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.BestForNavigation,
    });
    return {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
      altitude: location.coords.altitude,
      accuracy: location.coords.accuracy,
      geohash: encodeGeohash(location.coords.latitude, location.coords.longitude, 12),
    };
  };

  const verifyLocation = async (location: MeasuredLocation): Promise<LocationProofSummary | null> => {
    try {
      const { readLocationProofSensorSample } = await import('../../services/location-sensors');
      const sensor = await readLocationProofSensorSample({
        altitudeM: location.altitude,
        gpsAccuracyM: location.accuracy,
      });
      const proof = await ZKProofManager.getInstance().generateLocationProof({
        coordinates: { latitude: location.latitude, longitude: location.longitude },
        deliveryGeohash,
        radiusMeters,
        sensor,
        contextHash: simpleHash(`${orderId}:${deliveryGeohash}`),
        sessionId: simpleHash(orderId),
      });
      if (!proof.isValid) throw new Error('The ZK location proof did not validate.');
      return {
        isValid: true,
        zkProof: true,
        coarseGeohash: false,
        confidenceScore: proof.confidenceScore,
      };
    } catch {
      const coarseValid = await ZKProofManager.getInstance().verifyCoarseGeohash(
        location.geohash,
        deliveryGeohash,
        radiusMeters,
      );
      if (!coarseValid) return null;
      return { isValid: true, zkProof: false, coarseGeohash: true };
    }
  };

  const generateLocationProof = async () => {
    if (!state.photoUri) {
      toastError('Please capture a photo first');
      return;
    }

    setState((s) => ({ ...s, stage: 'proving', error: undefined }));
    let location: MeasuredLocation | null;
    try {
      location = await measureLocation();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setState((s) => ({ ...s, stage: 'idle', error: `Location measurement failed: ${message}` }));
      toastError('Could not measure delivery location');
      return;
    }
    if (!location) {
      setState((s) => ({ ...s, stage: 'idle' }));
      return;
    }

    const locationProof = await verifyLocation(location);
    if (!locationProof) {
      setState((s) => ({
        ...s,
        stage: 'idle',
        error: 'Delivery location is outside the allowed radius.',
      }));
      toastError('Delivery location is outside the allowed radius');
      return;
    }

    setState((s) => ({ ...s, locationProof }));
    await submitDelivery({ photoUri: state.photoUri, locationProof, location });
  };

  const submitDelivery = async (args: {
    photoUri: string;
    locationProof: LocationProofSummary;
    location: MeasuredLocation;
  }): Promise<void> => {
    const { photoUri, locationProof, location } = args;
    setState((s) => ({ ...s, stage: 'encrypting' }));

    try {
      const certChainPEM = process.env.EXPO_PUBLIC_DAMZ_PHOTO_CERT_CHAIN?.trim() ?? '';
      if (!certChainPEM) {
        throw new Error(
          'Photo signing certificate chain is not configured (EXPO_PUBLIC_DAMZ_PHOTO_CERT_CHAIN).',
        );
      }
      await PhotoAttestation.getInstance().initialize();

      const attestation = await PhotoAttestation.getInstance().captureAndSign({
        mediaPath: photoUri,
        certChainPEM,
        capturerUuid: (await loadRunnerIdentity()).did,
        gps:
          typeof location.accuracy === 'number' && Number.isFinite(location.accuracy)
            ? {
                latitude: location.latitude,
                longitude: location.longitude,
                accuracy: location.accuracy,
              }
            : undefined,
        timestamp: Date.now(),
      });

      const bundle = {
        orderId,
        photoUri: attestation.uri,
        manifestId: attestation.manifestId,
        locationProof,
        runnerGeohash: location.geohash,
        timestamp: Date.now(),
      };
      const proofKey = crypto.getRandomValues(new Uint8Array(32));
      const packed = await IPFSStorage.encryptForUpload(
        new TextEncoder().encode(JSON.stringify(bundle)),
        proofKey,
      );

      await configureMeshkit();
      setState((s) => ({ ...s, stage: 'uploading' }));
      const cid = await IPFSStorage.getInstance().upload(packed);

      const identity = await loadRunnerIdentity();
      const db = await getRunnerDatabase();
      await db.write(async () => {
        const proofBundleCollection = db.get(TABLES.PROOF_BUNDLES);
        await proofBundleCollection.create((record: any) => {
          record._raw.id = createProofBundleId();
          record.orderId = orderId;
          record.cid = cid;
          record.capturedAt = Date.now();
          record.captureGeohash = location.geohash;
          // Not verified here: the Customer verifies the C2PA manifest and
          // device attestation. Never record `true` without that check.
          record.uploadedAt = Date.now();
        });

        const order = await db.get<Order>(TABLES.ORDERS).find(orderId);
        await order.update((row) => {
          row.proofCid = cid;
          row.proofKey = bytesToBase64(proofKey);
          row.deliveryGeohash = location.geohash;
          row.deliveredAt = Date.now();
          row.status = 'delivered';
          row.updatedAt = new Date();
        });
      });

      await notifyCustomer({
        orderId,
        customerDid,
        cid,
        proofKey,
        senderDid: identity.did,
        senderPrivateKeyMultibase: identity.privateKeyMultibase,
      });

      setState((s) => ({ ...s, cid, stage: 'sent' }));
      toastSuccess('Delivery proof sent', {
        message: 'Customer has been notified of delivery.',
      });
    } catch (error) {
      setState((s) => ({
        ...s,
        stage: 'error',
        error: `Failed to process delivery: ${error instanceof Error ? error.message : error}`,
      }));
      toastError('Failed to process delivery proof');
    }
  };

  const notifyCustomer = async (args: {
    orderId: string;
    customerDid: string;
    cid: string;
    proofKey: Uint8Array;
    senderDid: string;
    senderPrivateKeyMultibase: string;
  }): Promise<void> => {
    const { orderId: id, customerDid: recipientDid, cid, proofKey, senderDid, senderPrivateKeyMultibase } = args;
    const db = await getRunnerDatabase();
    const contact = await db
      .get<Contact>(TABLES.CONTACTS)
      .query(Q.where('did', recipientDid))
      .fetch()
      .then((rows) => rows[0]);

    if (!contact?.onionAddress) {
      throw new Error('Customer onion address is unknown; the proof key was not sent.');
    }
    const relayUrl = process.env.EXPO_PUBLIC_DAMZ_RELAY_ONION_URL?.trim();
    if (!relayUrl) {
      throw new Error('Relay URL is not configured; the proof key was not sent.');
    }

    await ensureRunnerTorStarted();
    if (!TorManager.getInstance().isTorRunning()) {
      throw new Error('Tor is not running; the proof key was not sent.');
    }

    const envelope = await sealHpkeAuth({
      plaintext: new TextEncoder().encode(
        JSON.stringify({
          type: 'delivery.proof',
          orderId: id,
          cid,
          proofKey: bytesToBase64(proofKey),
          timestamp: Date.now(),
        }),
      ),
      info: new TextEncoder().encode(`DAMZ/relay/delivery-proof/v1\0${senderDid}\0${recipientDid}`),
      aad: new TextEncoder().encode(`order=${id}`),
      senderDid,
      senderEd25519PrivateKeyMultibase: senderPrivateKeyMultibase,
      recipientDid,
    });

    const recipientHash = await recipientHashFromOnionAddress(contact.onionAddress);
    await new RelayClient(relayUrl).enqueue(recipientHash, envelope, RELAY_TTL_SECONDS);
  };

  const stageLabels: Record<DeliveryState['stage'], string> = {
    idle: 'Ready to capture delivery proof',
    capturing: 'Capturing photo...',
    proving: 'Checking delivery location...',
    encrypting: 'Encrypting delivery bundle...',
    uploading: 'Uploading to IPFS...',
    sent: 'Delivery proof sent!',
    error: 'Error',
  };

  return (
    <View className="flex-1 bg-bg-primary">
      <ScrollView className="flex-1 p-6">
        <View className="gap-4">
          <Text className="text-title text-text-primary">Delivery Proof</Text>
          <Text className="text-body text-text-secondary">Order #{orderId.slice(0, 8)}</Text>
          <Text className="text-caption text-text-secondary">{stageLabels[state.stage]}</Text>

          <Card variant="elevated" className="p-4">
            <View className="gap-3">
              <Text className="text-body text-text-primary font-medium">Delivery Photo</Text>
              <Text className="text-caption text-text-secondary">
                Take a photo of the goods at the delivery location.
              </Text>
              {state.photoUri ? (
                <Text className="text-caption text-text-secondary">Photo captured</Text>
              ) : null}
              <Button
                variant="primary"
                fullWidth
                onPress={capturePhoto}
                disabled={state.stage === 'capturing' || state.stage === 'uploading'}
              >
                {state.photoUri ? 'Retake Photo' : 'Capture Photo'}
              </Button>
            </View>
          </Card>

          <Card variant="elevated" className="p-4">
            <View className="gap-3">
              <Text className="text-body text-text-primary font-medium">Location Verification</Text>
              <Text className="text-caption text-text-secondary">
                Verifies you are within {radiusMeters} m of the delivery location. A ZK proof is
                used when sensor readings are available; otherwise a clearly-labelled non-ZK
                geohash check runs.
              </Text>
              <Button
                variant={state.locationProof ? 'secondary' : 'primary'}
                fullWidth
                onPress={generateLocationProof}
                disabled={
                  !state.photoUri ||
                  state.stage === 'proving' ||
                  state.stage === 'encrypting' ||
                  state.stage === 'uploading'
                }
              >
                {state.locationProof ? 'Proof Generated' : 'Verify Location & Submit'}
              </Button>

              {state.locationProof && (
                <View className="pt-2 gap-1">
                  <Text className="text-caption text-text-secondary">
                    ZK Proof: {state.locationProof.zkProof ? 'Valid' : 'Not used'}
                  </Text>
                  {state.locationProof.coarseGeohash && (
                    <Text className="text-caption text-text-warning">
                      Note: coarse geohash fallback used (not ZK assurance)
                    </Text>
                  )}
                  {state.locationProof.confidenceScore !== undefined && (
                    <Text className="text-caption text-text-secondary">
                      Confidence: {Math.round(state.locationProof.confidenceScore * 100)}%
                    </Text>
                  )}
                </View>
              )}
            </View>
          </Card>

          {state.stage === 'sent' && (
            <Card variant="elevated" className="p-4" style={{ borderColor: '#2D6A4F' }}>
              <View className="gap-2">
                <Text className="text-body text-text-success font-medium">
                  Delivery Proof Submitted
                </Text>
                {state.cid && (
                  <View className="gap-1">
                    <Text className="text-caption text-text-secondary">CID</Text>
                    <Text selectable className="text-body text-text-primary font-mono">
                      {state.cid}
                    </Text>
                  </View>
                )}
                <Text className="text-caption text-text-secondary">
                  Customer has been notified. Awaiting confirmation.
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

/**
 * S3 credentials are secrets: they are read from device-only secure storage.
 * In a development build an `EXPO_PUBLIC_` fallback is allowed because those
 * values are inlined into the bundle; production must provision them through
 * secure storage (or, better, upload through the pinner service instead of
 * holding S3 keys on the device at all).
 */
async function configureMeshkit(): Promise<void> {
  const read = async (name: string, fallback?: string): Promise<string | undefined> => {
    const stored = await SecureStore.getItemAsync(name, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    return stored?.trim() || fallback?.trim() || undefined;
  };

  const endpoint = await read('damz.meshkit.endpoint', process.env.EXPO_PUBLIC_DAMZ_MESHKIT_ENDPOINT);
  const accessKeyId = await read('damz.meshkit.access_key', __DEV__ ? process.env.EXPO_PUBLIC_DAMZ_MESHKIT_ACCESS_KEY : undefined);
  const secretAccessKey = await read('damz.meshkit.secret_key', __DEV__ ? process.env.EXPO_PUBLIC_DAMZ_MESHKIT_SECRET_KEY : undefined);
  const bucket = await read('damz.meshkit.bucket', process.env.EXPO_PUBLIC_DAMZ_MESHKIT_BUCKET);

  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error(
      'Proof storage is not configured. Provision damz.meshkit.endpoint/access_key/secret_key/bucket in secure storage.',
    );
  }

  IPFSStorage.getInstance().initializeMeshkit({
    accessKeyId,
    secretAccessKey,
    bucket,
    endpoint,
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const remaining = bytes.length - index;
    const first = bytes[index];
    const second = remaining > 1 ? bytes[index + 1] : 0;
    const third = remaining > 2 ? bytes[index + 2] : 0;
    encoded += alphabet[first >> 2];
    encoded += alphabet[((first & 0x03) << 4) | (second >> 4)];
    encoded += remaining > 1 ? alphabet[((second & 0x0f) << 2) | (third >> 6)] : '=';
    encoded += remaining > 2 ? alphabet[third & 0x3f] : '=';
  }
  return encoded;
}

function simpleHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}
