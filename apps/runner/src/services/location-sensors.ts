import {
  Barometer,
  Magnetometer,
  type BarometerMeasurement,
  type MagnetometerMeasurement,
} from 'expo-sensors';
import type { LocationProofSensorSample } from '@damz/core';

const SENSOR_SAMPLE_TIMEOUT_MS = 5_000;

export interface LocationProofSensorContext {
  altitudeM: number | null;
  gpsAccuracyM: number | null;
}

type RemovableSubscription = { remove(): void };
type SensorResult<T> = { ok: true; value: T } | { ok: false; error: Error };

function isFiniteMeasurement(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readOnce<T>(
  sensorName: string,
  subscribe: (listener: (measurement: T) => void) => RemovableSubscription,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let subscription: RemovableSubscription | undefined;
    let settled = false;
    const timeout = setTimeout(() => {
      finish({
        ok: false,
        error: new Error(`${sensorName} did not provide a reading in time.`),
      });
    }, SENSOR_SAMPLE_TIMEOUT_MS);

    const finish = (result: SensorResult<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      subscription?.remove();
      if (result.ok) resolve(result.value);
      else reject(result.error);
    };

    try {
      subscription = subscribe((measurement) => finish({ ok: true, value: measurement }));
      if (settled) subscription.remove();
    } catch (error) {
      finish({
        ok: false,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  });
}

/** Read actual sensor streams once; never invent proof inputs when a sensor is absent. */
export async function readLocationProofSensorSample(
  context: LocationProofSensorContext,
): Promise<LocationProofSensorSample> {
  if (!isFiniteMeasurement(context.altitudeM) || !isFiniteMeasurement(context.gpsAccuracyM)) {
    throw new Error('Measured GPS altitude and accuracy are required for ZK proving.');
  }

  const [barometerAvailable, magnetometerAvailable] = await Promise.all([
    Barometer.isAvailableAsync(),
    Magnetometer.isAvailableAsync(),
  ]);
  if (!barometerAvailable || !magnetometerAvailable) {
    throw new Error('A barometer and magnetometer are required for ZK proving.');
  }

  const [barometer, magneticField] = await Promise.all([
    readOnce<BarometerMeasurement>('Barometer', (listener) => Barometer.addListener(listener)),
    readOnce<MagnetometerMeasurement>('Magnetometer', (listener) =>
      Magnetometer.addListener(listener),
    ),
  ]);

  if (
    !Number.isFinite(barometer.pressure) ||
    barometer.pressure <= 0 ||
    !Number.isFinite(magneticField.x) ||
    !Number.isFinite(magneticField.y) ||
    !Number.isFinite(magneticField.z)
  ) {
    throw new Error('The device sensors returned an invalid reading.');
  }

  return {
    altitudeM: context.altitudeM,
    gpsAccuracyM: context.gpsAccuracyM,
    pressurePa: barometer.pressure * 100,
    magneticFieldUt: {
      x: magneticField.x,
      y: magneticField.y,
      z: magneticField.z,
    },
  };
}
