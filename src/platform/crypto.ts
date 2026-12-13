/** AES-GCM for connection credentials and secrets. The key is the CONNECTIONS_KEY Worker secret (base64, 32 bytes). */
const keys = new Map<string, Promise<CryptoKey>>();

function key(b64: string): Promise<CryptoKey> {
  if (!b64) throw new Error("CONNECTIONS_KEY is not set");
  let k = keys.get(b64);
  if (!k) {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    if (raw.length !== 32) throw new Error("CONNECTIONS_KEY must be 32 bytes (base64)");
    k = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    keys.set(b64, k);
  }
  return k;
}

const toB64 = (u: Uint8Array) => {
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};

export async function encrypt(keyB64: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(keyB64), new TextEncoder().encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return toB64(out);
}

export async function decrypt(keyB64: string, sealed: string): Promise<string> {
  const all = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.subarray(0, 12) }, await key(keyB64), all.subarray(12));
  return new TextDecoder().decode(pt);
}
