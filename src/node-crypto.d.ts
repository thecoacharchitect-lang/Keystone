// The two node:crypto functions the formula engine uses (available on Workers with nodejs_compat).
declare module "node:crypto" {
  interface Hash {
    update(data: string): Hash;
    digest(encoding: "hex" | "base64"): string;
  }
  export function createHash(algorithm: string): Hash;
  export function createHmac(algorithm: string, key: string): Hash;
}
