






import { X509Certificate, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = process.env.DUEL_TLS_DIR ? resolve(process.env.DUEL_TLS_DIR) : fileURLToPath(new URL('../.cache/tls', import.meta.url));
const CERT_FILE = join(DIR, 'localhost.crt'), KEY_FILE = join(DIR, 'localhost.key');
const DAYS = 730, RENEW_MS = 7 * 86400000;




function oidBytes(oid) {
  const n = oid.split('.').map(Number), out = [40 * n[0] + n[1]];
  for (const arc of n.slice(2)) {
    const stack = [arc & 0x7f];
    for (let v = Math.floor(arc / 128); v > 0; v = Math.floor(v / 128)) stack.unshift((v & 0x7f) | 0x80);
    out.push(...stack);
  }
  return Buffer.from(out);
}
function lengthBytes(n) {
  if (n < 0x80) return Buffer.from([n]);
  const b = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) b.unshift(v & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
}
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), lengthBytes(body.length), body]); };
const seq = (...p) => tlv(0x30, ...p);
const setOf = (...p) => tlv(0x31, ...p);
const ctx = (n, ...p) => tlv(0xa0 | n, ...p);            
const oid = (s) => tlv(0x06, oidBytes(s));
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const octets = (b) => tlv(0x04, b);
const bits = (b, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
const NULL = Buffer.from([0x05, 0x00]);
const BOOLEAN = (v) => Buffer.from([0x01, 0x01, v ? 0xff : 0x00]);
function integer(buf) {
  let i = 0;
  while (i < buf.length - 1 && buf[i] === 0) i++;
  const b = buf.subarray(i), body = b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b;
  return tlv(0x02, body);
}
function utcTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(s, 'ascii'));
}
const pem = (label, der) => `-----BEGIN ${label}-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END ${label}-----\n`;


const ALG = seq(oid('1.2.840.113549.1.1.11'), NULL);
const name = (cn) => seq(setOf(seq(oid('2.5.4.3'), utf8(cn))), setOf(seq(oid('2.5.4.10'), utf8('Duel Channel (self-signed)'))));
const extension = (id, critical, value) => seq(oid(id), ...(critical ? [BOOLEAN(true)] : []), octets(value));

function build(privateKey, publicKeyDer, { cn = 'localhost', days = DAYS } = {}) {
  const now = Date.now(), serial = randomBytes(16);
  serial[0] &= 0x7f;
  const exts = seq(
    extension('2.5.29.19', true, seq()),                                          
    extension('2.5.29.15', true, bits(Buffer.from([0xa0]), 5)),                   
    extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),                 
    
    extension('2.5.29.17', false, seq(tlv(0x82, Buffer.from(cn, 'ascii')), tlv(0x87, Buffer.from([127, 0, 0, 1])))),
  );
  const validity = seq(utcTime(new Date(now - 86400000)), utcTime(new Date(now + days * 86400000)));
  const subject = name(cn);
  const tbs = seq(ctx(0, integer(Buffer.from([2]))), integer(serial), ALG, subject, validity, subject, publicKeyDer, ctx(3, exts));
  return pem('CERTIFICATE', seq(tbs, ALG, bits(sign('sha256', tbs, privateKey))));
}


function check(cert, key) {
  const x = new X509Certificate(cert);
  if (!x.checkHost('localhost') || !x.checkIP('127.0.0.1')) throw new Error('证书没有涵盖 localhost / 127.0.0.1');
  if (new Date(x.validTo).getTime() - Date.now() < RENEW_MS) throw new Error(`证书即将过期（${x.validTo}）`);
  createSecureContext({ cert, key });
  return x;
}

function generate() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const cert = build(privateKey, publicKey);
  check(cert, privateKey);
  return { cert, key: privateKey, source: 'generated', file: CERT_FILE };
}

function cached() {
  try {
    if (!existsSync(CERT_FILE) || !existsSync(KEY_FILE)) return null;
    const cert = readFileSync(CERT_FILE, 'utf8'), key = readFileSync(KEY_FILE, 'utf8');
    check(cert, key);
    return { cert, key, source: 'cache', file: CERT_FILE };
  } catch (e) { return null; }
}


export function certificate() {
  const certPath = process.env.DUEL_TLS_CERT, keyPath = process.env.DUEL_TLS_KEY;
  if (certPath || keyPath) {
    if (!certPath || !keyPath) throw new Error('DUEL_TLS_CERT 与 DUEL_TLS_KEY 必须一起设置');
    let cert, key;
    try { cert = readFileSync(certPath, 'utf8'); } catch (e) { throw new Error(`读不到证书（DUEL_TLS_CERT=${certPath}）：${e.message}`, { cause: e }); }
    try { key = readFileSync(keyPath, 'utf8'); } catch (e) { throw new Error(`读不到私钥（DUEL_TLS_KEY=${keyPath}）：${e.message}`, { cause: e }); }
    try { createSecureContext({ cert, key }); } catch (e) { throw new Error(`证书与私钥对不上：${e.message}`, { cause: e }); }
    return { cert, key, source: 'env', file: certPath };
  }
  const found = cached();
  if (found) return found;
  const made = generate();
  try {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(CERT_FILE, made.cert);
    writeFileSync(KEY_FILE, made.key, { mode: 0o600 });
  } catch (e) {  }
  return made;
}
