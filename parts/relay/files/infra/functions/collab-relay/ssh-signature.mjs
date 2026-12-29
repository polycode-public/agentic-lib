// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Checks an SSHSIG signature, the format of `ssh-keygen -Y sign` (PROTOCOL.sshsig in the OpenSSH
// source), made by an ssh-ed25519 key, with node:crypto only. The signature is the base64 body of
// the armoured file: no BEGIN and END lines and no line breaks.

import { createHash, createPublicKey, verify } from "node:crypto";

const MAGIC = Buffer.from("SSHSIG");
const ED25519 = "ssh-ed25519";
const ED25519_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const ALLOWED_HASHES = new Set(["sha256", "sha512"]);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function sshReader(buffer) {
  let offset = 0;
  const bytes = (length) => {
    if (offset + length > buffer.length) throw new Error("the buffer ends early");
    const slice = buffer.subarray(offset, offset + length);
    offset += length;
    return slice;
  };
  const uint32 = () => bytes(4).readUInt32BE(0);
  return { bytes, uint32, string: () => bytes(uint32()), atEnd: () => offset === buffer.length };
}

function sshString(value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length, 0);
  return Buffer.concat([length, body]);
}

function ed25519KeyOfBlob(blob) {
  const reader = sshReader(blob);
  if (reader.string().toString() !== ED25519) throw new Error("the key is not ssh-ed25519");
  const key = reader.string();
  if (key.length !== ED25519_KEY_BYTES || !reader.atEnd()) throw new Error("the ssh-ed25519 key blob is malformed");
  return key;
}

/**
 * The raw 32-byte key of an OpenSSH public key line (`ssh-ed25519 <base64> [comment]`), or null for
 * any other input.
 *
 * @param {unknown} line
 * @returns {Buffer|null}
 */
export function parseSshEd25519PublicKey(line) {
  if (typeof line !== "string") return null;
  const [type, base64] = line.trim().split(/\s+/);
  if (type !== ED25519 || !base64 || !BASE64.test(base64)) return null;
  try {
    return ed25519KeyOfBlob(Buffer.from(base64, "base64"));
  } catch {
    return null;
  }
}

/**
 * True only when `signature` is a valid SSHSIG over `message`, in `namespace`, by the private half
 * of `publicKeyLine`. Any malformed input answers false; the function never throws.
 *
 * @param {object} args
 * @param {string} args.publicKeyLine the signer's OpenSSH public key line
 * @param {string} args.namespace the value given to `ssh-keygen -Y sign -n`
 * @param {string|Buffer} args.message the exact bytes that were signed
 * @param {string} args.signature the base64 body of the armoured SSHSIG
 * @returns {boolean}
 */
export function verifySshSignature({ publicKeyLine, namespace, message, signature } = {}) {
  const expectedKey = parseSshEd25519PublicKey(publicKeyLine);
  if (!expectedKey || typeof namespace !== "string" || typeof signature !== "string" || !BASE64.test(signature)) return false;
  if (typeof message !== "string" && !Buffer.isBuffer(message)) return false;
  try {
    const reader = sshReader(Buffer.from(signature, "base64"));
    if (!reader.bytes(MAGIC.length).equals(MAGIC) || reader.uint32() !== 1) return false;
    const signerKey = ed25519KeyOfBlob(reader.string());
    const signedNamespace = reader.string().toString();
    const reserved = reader.string();
    const hashAlgorithm = reader.string().toString();
    const signatureBlob = sshReader(reader.string());
    if (!reader.atEnd()) return false;
    if (!signerKey.equals(expectedKey) || signedNamespace !== namespace || !ALLOWED_HASHES.has(hashAlgorithm)) return false;
    if (signatureBlob.string().toString() !== ED25519) return false;
    const rawSignature = signatureBlob.string();
    if (rawSignature.length !== ED25519_SIGNATURE_BYTES || !signatureBlob.atEnd()) return false;
    const digest = createHash(hashAlgorithm).update(message).digest();
    const signedData = Buffer.concat([MAGIC, sshString(namespace), sshString(reserved), sshString(hashAlgorithm), sshString(digest)]);
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: expectedKey.toString("base64url") }, format: "jwk" });
    return verify(null, signedData, key, rawSignature);
  } catch {
    return false;
  }
}
