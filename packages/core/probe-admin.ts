import { ackWipeCommand, fetchPendingWipeCommand, verifyWipeCommand } from './src/wipe/WipeCommand';

const did = 'did:key:z6MkgAnvkP45uNxwCKeNdt6wrYkEjpYX4f7Nrd8MQqFL8Fbn';
const priv = (await Bun.file('target/dev/admin-test.key').text()).trim();

const transport = {
  httpGet: async (url: string, headers?: string) => {
    const response = await fetch(url, { headers: headers ? JSON.parse(headers) : undefined });
    const body = await response.text();
    console.log('GET', url, response.status, body.slice(0, 400));
    return { statusCode: response.status, body };
  },
  httpPost: async (url: string, body: string, headers?: string) => {
    const response = await fetch(url, {
      method: 'POST',
      body,
      headers: headers ? JSON.parse(headers) : undefined,
    });
    return { statusCode: response.status, body: await response.text() };
  },
};

const options = {
  adminBaseUrl: 'http://127.0.0.1:3002',
  did,
  didPrivateKeyMultibase: priv,
  appRole: 'customer' as const,
  transport,
};

const command = await fetchPendingWipeCommand(options);
console.log('fetched:', command ? `${command.id} ${command.reasonCode} ${command.status ?? ''}` : 'none');
if (command) {
  console.log('admin signature valid:', await verifyWipeCommand(command, did));
  await ackWipeCommand(options, command, 'accepted');
  await ackWipeCommand(options, command, 'completed');
  console.log('acknowledged accepted + completed');
}
