// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSshEd25519PublicKey, verifySshSignature } from "../../infra/functions/collab-relay/ssh-signature.mjs";
import { makeSshTestKey } from "./ssh-signature-test-keys.mjs";

const NAMESPACE = "app-collab";

// Made by OpenSSH 10.5 with a throwaway key whose private half was deleted at once:
//   printf 'connect|coordinator|1700000000' | ssh-keygen -Y sign -n app-collab -f k -
const OPENSSH_PUBLIC_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHErcCC+QYMWg9P2SB3x5KgsenpFujhx+x/R0ts6dnES fixture";
const OPENSSH_CONNECT_MESSAGE = "connect|coordinator|1700000000";
const OPENSSH_CONNECT_SIGNATURE =
  "U1NIU0lHAAAAAQAAADMAAAALc3NoLWVkMjU1MTkAAAAgcStwIL5BgxaD0/ZIHfHkqCx6ekW6OHH7H9HS2zp2cRIAAAAKYXBwLWNvbGxhYgAAAAAAAAAGc2hhNTEyAAAAUwAAAAtzc2gtZWQyNTUxOQAAAED+Nbr+vgS0pYJp0951v3Ylzqy6suc8afAYp7tU8o4VHqj+nK4lDI7T5IYdmACdoiFke0g1losBqc+JDA/MmTEG";
// The same key over a message with line breaks, as a send signs an armoured age body.
const OPENSSH_SEND_MESSAGE = "send|almanac|coordinator|1700000000123|1700000000|line one\nline two\n";
const OPENSSH_SEND_SIGNATURE =
  "U1NIU0lHAAAAAQAAADMAAAALc3NoLWVkMjU1MTkAAAAgcStwIL5BgxaD0/ZIHfHkqCx6ekW6OHH7H9HS2zp2cRIAAAAKYXBwLWNvbGxhYgAAAAAAAAAGc2hhNTEyAAAAUwAAAAtzc2gtZWQyNTUxOQAAAEDGq5bPkJRxLdGki8vjupp/D+i+mVbDqEIHnfwB4XQRhv4APIvFZ0fcL15GwlpCKC3PtMOSS4/2BMvMs8RYbe8C";

const openssh = {
  publicKeyLine: OPENSSH_PUBLIC_KEY,
  namespace: NAMESPACE,
  message: OPENSSH_CONNECT_MESSAGE,
  signature: OPENSSH_CONNECT_SIGNATURE,
};

describe("verifySshSignature", () => {
  it("accepts a signature that ssh-keygen -Y sign made", () => {
    assert.equal(verifySshSignature(openssh), true);
    assert.equal(verifySshSignature({ ...openssh, message: OPENSSH_SEND_MESSAGE, signature: OPENSSH_SEND_SIGNATURE }), true);
    assert.equal(verifySshSignature({ ...openssh, message: Buffer.from(OPENSSH_CONNECT_MESSAGE) }), true);
  });

  it("refuses the ssh-keygen signature for another message, another namespace or another key", () => {
    assert.equal(verifySshSignature({ ...openssh, message: "connect|coordinator|1700000001" }), false);
    assert.equal(verifySshSignature({ ...openssh, namespace: "file" }), false);
    assert.equal(verifySshSignature({ ...openssh, publicKeyLine: makeSshTestKey().publicKeyLine }), false);
    assert.equal(verifySshSignature({ ...openssh, message: OPENSSH_SEND_MESSAGE }), false);
  });

  it("accepts sha256 and sha512 signatures from the test signer", () => {
    const key = makeSshTestKey();
    for (const hash of ["sha256", "sha512"]) {
      const signature = key.signMessage("hello", NAMESPACE, hash);
      assert.equal(verifySshSignature({ publicKeyLine: key.publicKeyLine, namespace: NAMESPACE, message: "hello", signature }), true, hash);
    }
  });

  it("answers false for malformed input and never throws", () => {
    const key = makeSshTestKey();
    const good = key.signMessage("hello");
    const args = { publicKeyLine: key.publicKeyLine, namespace: NAMESPACE, message: "hello" };
    const refused = [
      { ...args, signature: "" },
      { ...args, signature: "not base64!" },
      { ...args, signature: good.slice(0, 40) },
      { ...args, signature: `${good}AAAA` },
      { ...args, signature: undefined },
      { ...args, signature: 42 },
      { ...args, message: undefined, signature: good },
      { ...args, namespace: undefined, signature: good },
      { ...args, publicKeyLine: "ssh-rsa AAAAB3NzaC1yc2E= x", signature: good },
      { ...args, publicKeyLine: undefined, signature: good },
      { ...args, signature: key.signMessage("hello", NAMESPACE, "md5") },
      { ...args, signature: key.signMessage("hello", NAMESPACE, "sha1") },
    ];
    for (const input of refused) {
      assert.doesNotThrow(() => verifySshSignature(input));
      assert.equal(verifySshSignature(input), false);
    }
    assert.equal(verifySshSignature({}), false);
    assert.equal(verifySshSignature(), false);
  });
});

describe("parseSshEd25519PublicKey", () => {
  it("reads the 32-byte key of an ssh-ed25519 line and refuses anything else", () => {
    assert.equal(parseSshEd25519PublicKey(OPENSSH_PUBLIC_KEY).length, 32);
    assert.equal(parseSshEd25519PublicKey(`  ${OPENSSH_PUBLIC_KEY}\n`).length, 32);
    assert.equal(parseSshEd25519PublicKey(OPENSSH_PUBLIC_KEY.split(" ").slice(0, 2).join(" ")).length, 32);
    for (const line of ["ssh-ed25519 AAAA", "ssh-ed25519", "ssh-rsa AAAAB3NzaC1yc2E=", "ssh-ed25519 !!!!", "", undefined, null, 7]) {
      assert.equal(parseSshEd25519PublicKey(line), null, String(line));
    }
  });
});
