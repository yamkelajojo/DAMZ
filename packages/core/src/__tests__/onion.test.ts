import { normalizeOnionHost, recipientHashFromOnionAddress } from '../tor/onion';

describe('recipientHashFromOnionAddress', () => {
  it('hashes the 32-byte Tor public key, not the textual host', async () => {
    // 56 base32 characters decode to 35 bytes; the final byte is the version.
    // 'a' is zero, and the last character 'd' (index 3) makes byte 34 == 3.
    const host = `${'a'.repeat(55)}d.onion`;
    // SHA-256 of 32 zero bytes.
    await expect(recipientHashFromOnionAddress(host)).resolves.toBe(
      '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
    );
  });

  it('accepts native Tor host:port and URL forms', async () => {
    const host = `${'a'.repeat(55)}d`;
    const expected = '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925';
    await expect(recipientHashFromOnionAddress(`${host}.onion:9050`)).resolves.toBe(expected);
    await expect(recipientHashFromOnionAddress(`http://${host}.onion/`)).resolves.toBe(expected);
    expect(normalizeOnionHost(`${host}.onion:9050`)).toBe(host);
  });

  it('rejects non-v3 hosts and invalid base32', async () => {
    await expect(recipientHashFromOnionAddress('abc.onion')).rejects.toThrow(
      /invalid v3 onion address/,
    );
    await expect(
      recipientHashFromOnionAddress(`${'a'.repeat(55)}a.onion`),
    ).rejects.toThrow(/invalid v3 onion address/);
    await expect(
      recipientHashFromOnionAddress(`${'a'.repeat(55)}1.onion`),
    ).rejects.toThrow(/invalid onion hostname/);
  });
});
