import { Barometer, Magnetometer } from 'expo-sensors';
import { readLocationProofSensorSample } from './location-sensors';

jest.mock('expo-sensors', () => ({
  Barometer: {
    isAvailableAsync: jest.fn(),
    addListener: jest.fn(),
  },
  Magnetometer: {
    isAvailableAsync: jest.fn(),
    addListener: jest.fn(),
  },
}));

describe('readLocationProofSensorSample', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(Barometer.isAvailableAsync).mockResolvedValue(true);
    jest.mocked(Magnetometer.isAvailableAsync).mockResolvedValue(true);
    jest.mocked(Barometer.addListener).mockImplementation((listener) => {
      listener({ pressure: 1013.25, timestamp: 1 });
      return { remove: jest.fn() };
    });
    jest.mocked(Magnetometer.addListener).mockImplementation((listener) => {
      listener({ x: 20, y: -7, z: 43, timestamp: 1 });
      return { remove: jest.fn() };
    });
  });

  it('uses sampled pressure and magnetic field with measured GPS values', async () => {
    await expect(
      readLocationProofSensorSample({ altitudeM: 125, gpsAccuracyM: 8 }),
    ).resolves.toEqual({
      altitudeM: 125,
      gpsAccuracyM: 8,
      pressurePa: 101325,
      magneticFieldUt: { x: 20, y: -7, z: 43 },
    });
  });

  it('rejects instead of fabricating data when a required sensor is unavailable', async () => {
    jest.mocked(Magnetometer.isAvailableAsync).mockResolvedValue(false);

    await expect(
      readLocationProofSensorSample({ altitudeM: 125, gpsAccuracyM: 8 }),
    ).rejects.toThrow(/barometer and magnetometer are required/);
    expect(Barometer.addListener).not.toHaveBeenCalled();
    expect(Magnetometer.addListener).not.toHaveBeenCalled();
  });

  it('rejects missing GPS measurements rather than substituting constants', async () => {
    await expect(
      readLocationProofSensorSample({ altitudeM: null, gpsAccuracyM: null }),
    ).rejects.toThrow(/Measured GPS altitude and accuracy are required/);
    expect(Barometer.isAvailableAsync).not.toHaveBeenCalled();
  });

  it('rejects invalid sensor samples', async () => {
    jest.mocked(Barometer.addListener).mockImplementation((listener) => {
      listener({ pressure: Number.NaN, timestamp: 1 });
      return { remove: jest.fn() };
    });

    await expect(
      readLocationProofSensorSample({ altitudeM: 125, gpsAccuracyM: 8 }),
    ).rejects.toThrow(/invalid reading/);
  });
});
