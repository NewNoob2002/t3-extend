// fork: pure Node OpenSSH Ed25519 key pair generator (zero subprocesses, works across platforms).
// oxlint-disable effecttsgo/node-builtin-import -- Uses node:crypto directly to encode OpenSSH Ed25519 keys.
import * as NodeCrypto from "node:crypto";

const KEY_TYPE = "ssh-ed25519";
const KEY_COMMENT = "t3x-remote-cursor";
const OPENSSH_AUTH_MAGIC = Buffer.from("openssh-key-v1\0", "ascii");

function sshString(data: Buffer | string): Buffer {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length, 0);
  return Buffer.concat([length, bytes]);
}

function uint32BE(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}

function wrapBase64(b64: string, width = 70): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return lines.join("\n");
}

export interface OpenSshEd25519KeyPair {
  readonly privateKeyPem: string;
  readonly publicKeyLine: string;
}

/**
 * Generates an unencrypted Ed25519 key pair in OpenSSH wire & PEM format without spawning
 * `ssh-keygen`. The private key is readable by OpenSSH (`ssh -i`) and `ssh2`.
 */
export function generateOpenSshEd25519KeyPair(): OpenSshEd25519KeyPair {
  const { privateKey } = NodeCrypto.generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  if (typeof jwk.d !== "string" || typeof jwk.x !== "string") {
    throw new Error("Unexpected Ed25519 JWK output from node:crypto.");
  }
  const seed = Buffer.from(jwk.d, "base64url");
  const pub = Buffer.from(jwk.x, "base64url");
  if (seed.length !== 32 || pub.length !== 32) {
    throw new Error("Invalid Ed25519 key byte length.");
  }

  const pubKeyBlob = Buffer.concat([sshString(KEY_TYPE), sshString(pub)]);
  const publicKeyLine = `${KEY_TYPE} ${pubKeyBlob.toString("base64")} ${KEY_COMMENT}\n`;

  const checkInt = NodeCrypto.randomBytes(4).readUInt32BE(0);
  const privPrefix = Buffer.concat([
    uint32BE(checkInt),
    uint32BE(checkInt),
    sshString(KEY_TYPE),
    sshString(pub),
    sshString(Buffer.concat([seed, pub])),
    sshString(KEY_COMMENT),
  ]);
  const padLen = (8 - (privPrefix.length % 8)) % 8;
  const padding = Buffer.alloc(padLen);
  for (let i = 0; i < padLen; i++) {
    padding[i] = i + 1;
  }
  const privSection = Buffer.concat([privPrefix, padding]);

  const outer = Buffer.concat([
    OPENSSH_AUTH_MAGIC,
    sshString("none"),
    sshString("none"),
    sshString(""),
    uint32BE(1),
    sshString(pubKeyBlob),
    sshString(privSection),
  ]);

  const privateKeyPem = [
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    wrapBase64(outer.toString("base64")),
    "-----END OPENSSH PRIVATE KEY-----",
    "",
  ].join("\n");

  return { privateKeyPem, publicKeyLine };
}
