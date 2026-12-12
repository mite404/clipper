// Types for the `virtual:xeet` module that vite.config.ts builds from the installed @xeet/core.
declare module 'virtual:xeet' {
  export function init(): Promise<void>;
  export function bind(wasm: unknown): import('@xeet/core').Xeet;
  export function register_font(file: string, bytes: Uint8Array): void;
  export function missing_packs(request: string): string;
  export function sha256Hex(bytes: Uint8Array): Promise<string>;
  export function createFontPacks(options: {
    manifest: unknown;
    read: (name: string) => Promise<Uint8Array>;
    hash: (bytes: Uint8Array) => Promise<string>;
    register: (file: string, bytes: Uint8Array) => void;
    missingPacks: (request: string) => string;
  }): { ensure(request: unknown): Promise<string[]>; load(name: string): Promise<void> };
  export const manifestUrl: string;
  export const packUrls: Record<string, string>;
}
