import zlib from "node:zlib";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(zlib.crc32(body) >>> 0);
  return Buffer.concat([head, body, tail]);
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * Draw a red ring around (x, y) on a base64 PNG so the model can see where it clicked.
 * Handles 8-bit non-interlaced RGB/RGBA; returns undefined for anything else.
 */
export function markPoint(base64: string, x: number, y: number): string | undefined {
  try {
    const png = Buffer.from(base64, "base64");
    if (!png.subarray(0, 8).equals(SIGNATURE)) return undefined;
    let offset = 8, width = 0, height = 0, bpp = 0;
    let header: Buffer | undefined;
    const idat: Buffer[] = [];
    while (offset + 12 <= png.length) {
      const length = png.readUInt32BE(offset);
      const type = png.toString("ascii", offset + 4, offset + 8);
      const data = png.subarray(offset + 8, offset + 8 + length);
      if (type === "IHDR") {
        header = data;
        width = data.readUInt32BE(0);
        height = data.readUInt32BE(4);
        bpp = data[9] === 6 ? 4 : data[9] === 2 ? 3 : 0;
        if (data[8] !== 8 || data[12] !== 0 || !bpp) return undefined;
      } else if (type === "IDAT") idat.push(data);
      offset += 12 + length;
    }
    if (!header || width * height > 20_000_000) return undefined;
    const stride = width * bpp;
    const raw = zlib.inflateSync(Buffer.concat(idat));
    if (raw.length < (stride + 1) * height) return undefined;
    const out = Buffer.alloc((stride + 1) * height); // every row is written with filter 0
    for (let row = 0; row < height; row++) {
      const filter = raw[row * (stride + 1)];
      const src = row * (stride + 1) + 1;
      const dst = src;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? out[dst + i - bpp] : 0;
        const b = row > 0 ? out[dst + i - stride - 1] : 0;
        const c = row > 0 && i >= bpp ? out[dst + i - stride - 1 - bpp] : 0;
        const predicted = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : 0;
        out[dst + i] = (raw[src + i] + predicted) & 0xff;
      }
    }
    // The ring is hollow so the clicked control stays visible.
    for (let dy = -16; dy <= 16; dy++) {
      for (let dx = -16; dx <= 16; dx++) {
        const distance = Math.hypot(dx, dy);
        const px = Math.round(x) + dx, py = Math.round(y) + dy;
        if (distance < 12 || distance > 16 || px < 0 || py < 0 || px >= width || py >= height) continue;
        const at = py * (stride + 1) + 1 + px * bpp;
        out[at] = 255; out[at + 1] = 0; out[at + 2] = 0;
        if (bpp === 4) out[at + 3] = 255;
      }
    }
    return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(out)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
  } catch {
    return undefined;
  }
}
