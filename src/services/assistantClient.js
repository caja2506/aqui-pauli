import { assistantData } from './assistantData';
import { createStoreMcp } from './storeMcp';

export async function askStore(name, args) {
  const send = createStoreMcp(assistantData());
  const init = await send({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'aquipauli-admin', version: '1.0.0' } },
  });
  if (init.result?.protocolVersion !== '2025-11-25') throw new Error('No se pudo iniciar la consulta.');
  await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  const { result, error } = await send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
  if (error) throw new Error(error.message);
  if (result.isError) throw new Error(result.content[0].text);
  return result.structuredContent;
}
