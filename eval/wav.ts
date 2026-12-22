// Minimal WAV I/O for the evaluation harness: reads PCM16 / float32 mono, writes float32 mono.
import { readFileSync, writeFileSync } from "node:fs";

export function readWav(path: string): { fs: number; data: Float32Array } {
  const b = readFileSync(path);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") throw new Error(`${path}: not WAV`);
  let off = 12, fmt = 0, ch = 0, fs = 0, bits = 0;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const size = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === "fmt ") {
      fmt = b.readUInt16LE(body);
      ch = b.readUInt16LE(body + 2);
      fs = b.readUInt32LE(body + 4);
      bits = b.readUInt16LE(body + 14);
    } else if (id === "data") {
      if (ch !== 1) throw new Error(`${path}: expected mono`);
      const n = size / (bits / 8);
      const data = new Float32Array(n);
      if (fmt === 3 && bits === 32) for (let i = 0; i < n; i++) data[i] = b.readFloatLE(body + 4 * i);
      else if (fmt === 1 && bits === 16) for (let i = 0; i < n; i++) data[i] = b.readInt16LE(body + 2 * i) / 32768;
      else throw new Error(`${path}: unsupported format ${fmt}/${bits}`);
      return { fs, data };
    }
    off = body + size + (size & 1);
  }
  throw new Error(`${path}: no data chunk`);
}

export function writeWav(path: string, fs: number, data: Float32Array): void {
  const b = Buffer.alloc(44 + data.length * 4);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + data.length * 4, 4);
  b.write("WAVE", 8, "ascii");
  b.write("fmt ", 12, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(3, 20); // IEEE float
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(fs, 24);
  b.writeUInt32LE(fs * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(32, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(data.length * 4, 40);
  for (let i = 0; i < data.length; i++) b.writeFloatLE(data[i], 44 + 4 * i);
  writeFileSync(path, b);
}
