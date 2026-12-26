import net from 'node:net';
import { AppError } from '../../core/errors.js';

// Everything that the IANA registries for special purposes do not give to the public internet.
const blocked = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24],
  ['192.52.193.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, bits, 'ipv4');
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
// Inside 2000::/3: protocol assignments with Teredo, documentation, 6to4 (contains IPv4 addresses).
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20]]) blocked.addSubnet(address, bits, 'ipv6');

/** True only for addresses of the public internet. Mapped and translated IPv6 forms are refused. */
export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) return !address.includes('%') && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  return false;
}

const NETWORKS = ['linkedin.com', 'lnkd.in', 'instagram.com', 'facebook.com', 'fb.com', 'fb.me', 'meta.com', 'threads.net', 'threads.com', 'x.com', 'twitter.com', 't.co', 'tiktok.com', 'youtube.com', 'youtu.be', 'xing.com', 'pinterest.com', 'snapchat.com', 'reddit.com', 'whatsapp.com', 'telegram.org', 't.me', 'bsky.app'];
/** The name of a network whose pages are never read, or null. */
export function refusedNetwork(host) {
  const name = String(host).toLowerCase().replace(/\.$/, '');
  return NETWORKS.find((n) => name === n || name.endsWith(`.${n}`)) ?? null;
}

export class Refused extends AppError {
  constructor(message) {
    super(400, 'refused', message);
  }
}

/** Checks everything about an address that can be known without asking the name service. */
export function checkUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Refused('This is not a web address.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Refused('Only http and https addresses are read.');
  if (url.username || url.password) throw new Refused('Addresses with a user name are not read.');
  if (url.port) throw new Refused('Only the usual ports 80 and 443 are used.');
  const host = url.hostname.replace(/\.$/, '');
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) throw new Refused('A name is needed, not a number address.');
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa|onion)$/.test(host)) throw new Refused('This name belongs to an internal network.');
  const network = refusedNetwork(host);
  if (network) throw new Refused(`${network} forbids automatic reading in its terms, so Clientloom never reads it. Use the website of the company.`);
  return url;
}
