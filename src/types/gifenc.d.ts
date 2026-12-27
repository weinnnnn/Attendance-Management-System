/** Minimal typings for gifenc (ships without its own .d.ts). */
declare module 'gifenc' {
  export interface GifEncoderInstance {
    writeFrame(index: Uint8Array, width: number, height: number, opts?: { palette?: number[][]; delay?: number; transparent?: boolean; repeat?: number }): void
    finish(): void
    bytes(): Uint8Array
    reset(): void
  }
  export function GIFEncoder(opts?: { auto?: boolean; initialCapacity?: number }): GifEncoderInstance
  export function quantize(data: Uint8ClampedArray | Uint8Array, maxColors: number, opts?: { format?: string; oneBitAlpha?: boolean; clearAlpha?: boolean }): number[][]
  export function applyPalette(data: Uint8ClampedArray | Uint8Array, palette: number[][], format?: string): Uint8Array
}
