import { createPublicKey, publicEncrypt, constants, type KeyObject } from 'crypto';

/**
 * PLAN.md "TransactPay integration" — confirmed against TransactPay's real
 * published docs (transactpay.readme.io, pasted into chat 2026-11-29):
 * Introduction, Virtual Account Generation, Authentication, Webhooks, and
 * Payouts. Every write endpoint (virtual-account/generate,
 * payout/name-enquiry, payout/initiate) requires its JSON body RSA-
 * encrypted (PKCS#1 v1.5) under the merchant's own "Encryption Key" before
 * sending — confirmed by the Authentication page's "three types of API
 * keys" table (Secret / Public / Encryption) and every write endpoint's
 * own "Payloads must be encrypted using RSA (PKCS#1 v1.5)" callout.
 *
 * The decoding below (base64 -> "<keysize>!<xml>" -> <RSAKeyValue>
 * <Modulus>/<Exponent>) is NOT itself spelled out in prose anywhere in
 * what was pasted — it's reverse-engineered from the sample encryption
 * code embedded in the Virtual Account Generation page's own OpenAPI
 * definition (that page's JS/Python/Java samples all parse a `publicXml`
 * string exactly this way: base64-decode, split on '!', treat the rest as
 * an XML document, read <Modulus>/<Exponent> as base64 — .NET's RSA XML
 * key-serialization format). TransactPay's dashboard (Settings -> API
 * Keys & Webhooks -> Encryption Key) is presumed to hand out a key in
 * this exact shape, matching their own samples' hardcoded example key —
 * CONFIRM THIS DECODES CLEANLY FOR YOUR OWN ACCOUNT'S REAL key in sandbox
 * before relying on this with real money. If TransactPay's dashboard
 * instead hands out a plain PEM public key, this whole parsing step is
 * unnecessary and createPublicKey(keyBlob) alone would do.
 */
export function transactPayEncrypt(payload: unknown, encryptionKeyBlob: string): { data: string } {
  const publicKey = parseTransactPayPublicKey(encryptionKeyBlob);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');

  // RSA PKCS#1 v1.5 can only encrypt up to (key size in bytes - 11) at
  // once — TransactPay's docs show no chunking/hybrid-encryption scheme
  // for a payload that doesn't fit, so this fails loudly rather than
  // silently truncating or corrupting the request. Every Enough call site
  // sends a small, fixed-shape object (a single Alias, or one
  // payoutDetails entry), so this should never actually trip in practice.
  const maxPlaintextBytes = publicKey.modulusByteLength - 11;
  if (plaintext.length > maxPlaintextBytes) {
    throw new Error(
      `TransactPay payload too large to RSA-encrypt in one block (${plaintext.length} bytes > ${maxPlaintextBytes}-byte limit for this key) — TransactPay's docs show no chunking scheme for this; confirm with them before sending payloads this size.`,
    );
  }

  const encrypted = publicEncrypt({ key: publicKey.keyObject, padding: constants.RSA_PKCS1_PADDING }, plaintext);
  return { data: encrypted.toString('base64') };
}

interface ParsedPublicKey {
  keyObject: KeyObject;
  modulusByteLength: number;
}

function parseTransactPayPublicKey(encryptionKeyBlob: string): ParsedPublicKey {
  const decoded = Buffer.from(encryptionKeyBlob, 'base64').toString('utf8');

  // "4096!<xml>" — the number before '!' is the key size in bits, per
  // every sample in TransactPay's own docs; not otherwise used below
  // since the Modulus's own byte length is the authoritative figure for
  // the PKCS#1 padding budget.
  const bangIndex = decoded.indexOf('!');
  if (bangIndex === -1) {
    throw new Error('TRANSACTPAY_ENCRYPTION_KEY did not decode to the expected "<size>!<xml>" shape — see transactpay-rsa.util.ts.');
  }
  const xml = decoded.slice(bangIndex + 1);

  const modulusMatch = xml.match(/<Modulus>([^<]+)<\/Modulus>/);
  const exponentMatch = xml.match(/<Exponent>([^<]+)<\/Exponent>/);
  if (!modulusMatch || !exponentMatch) {
    throw new Error('Could not find <Modulus>/<Exponent> in the decoded TRANSACTPAY_ENCRYPTION_KEY — see transactpay-rsa.util.ts.');
  }

  const modulusBuf = Buffer.from(modulusMatch[1], 'base64');
  const exponentBuf = Buffer.from(exponentMatch[1], 'base64');

  const keyObject = createPublicKey({
    key: { kty: 'RSA', n: toBase64Url(modulusBuf), e: toBase64Url(exponentBuf) },
    format: 'jwk',
  });

  return { keyObject, modulusByteLength: modulusBuf.length };
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
