import type { NetworkInterfaceInfo } from 'node:os';

/**
 * Endereços deste computador na rede do Tailscale: placa com esse nome e faixa 100.64.0.0/10. As duas condições juntas
 * evitam abrir a página em outra rede (há operadoras que usam a mesma faixa).
 */
export function tailscaleAddresses(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string[] {
  return Object.entries(interfaces)
    .filter(([name]) => /tailscale/i.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && inTailscaleRange(a.address))
    .map((a) => a.address);
}

function inTailscaleRange(address: string): boolean {
  const [a, b] = address.split('.').map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}
