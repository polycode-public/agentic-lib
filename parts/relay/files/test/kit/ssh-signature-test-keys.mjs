// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// Ed25519 key pairs and SSHSIG signatures in the format of `ssh-keygen -Y sign`, so a test signs as
// any party without the ssh-keygen binary.

import { createHash, generateKeyPairSync, sign } from "node:crypto";

function sshString(value) {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length, 0);
  return Buffer.concat([length, body]);
}

/**
 * A new key pair: its OpenSSH public key line, and a signer that answers the base64 body of the
 * armoured SSHSIG, as `ssh-keygen -Y sign -n <namespace>` writes it.
 *
 * @param {string} [comment]
 */
export function makeSshTestKey(comment = "test") {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const rawKey = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const keyBlob = Buffer.concat([sshString("ssh-ed25519"), sshString(rawKey)]);
  const publicKeyLine = `ssh-ed25519 ${keyBlob.toString("base64")} ${comment}`;
  const magic = Buffer.from("SSHSIG");
  const signMessage = (message, namespace = "app-collab", hash = "sha512") => {
    const digest = createHash(hash).update(message).digest();
    const signedData = Buffer.concat([magic, sshString(namespace), sshString(""), sshString(hash), sshString(digest)]);
    const rawSignature = sign(null, signedData, privateKey);
    const version = Buffer.alloc(4);
    version.writeUInt32BE(1, 0);
    return Buffer.concat([
      magic,
      version,
      sshString(keyBlob),
      sshString(namespace),
      sshString(""),
      sshString(hash),
      sshString(Buffer.concat([sshString("ssh-ed25519"), sshString(rawSignature)])),
    ]).toString("base64");
  };
  return { publicKeyLine, signMessage };
}
