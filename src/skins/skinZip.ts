/**
 * Minimal pure-TypeScript ZIP + PKWARE ZipCrypto + deflate-raw reader
 * specifically for Sofeh Music Studio / ORG `.Skinz` and `.zip` archives.
 */

const SOFEH_SKINZ_KEYS = ["z@9#0$s?*k", "n~J=m-4@7M"];

// Precomputed standard CRC-32 table (IEEE 802.3 polynomial 0xEDB88320)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Update(crc: number, byte: number): number {
  return (CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
}

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function imul32(a: number, b: number): number {
  return Math.imul(a, b) >>> 0;
}

function decryptZipCrypto(
  encrypted: Uint8Array,
  password: string,
  checkByte1: number,
  checkByte2: number,
): Uint8Array | null {
  if (encrypted.length < 12) return null;

  let k0 = 0x12345678;
  let k1 = 0x23456789;
  let k2 = 0x34567890;

  const updateKeys = (byte: number) => {
    k0 = crc32Update(k0, byte);
    k1 = (imul32((k1 + (k0 & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    k2 = crc32Update(k2, (k1 >>> 24) & 0xff);
  };

  const decryptByte = (): number => {
    const temp = (k2 | 2) & 0xffff;
    return ((temp * (temp ^ 1)) >>> 8) & 0xff;
  };

  for (let i = 0; i < password.length; i++) {
    updateKeys(password.charCodeAt(i) & 0xff);
  }

  let lastHeaderByte = 0;
  for (let i = 0; i < 12; i++) {
    const c = encrypted[i] ^ decryptByte();
    updateKeys(c);
    lastHeaderByte = c;
  }

  if (lastHeaderByte !== checkByte1 && lastHeaderByte !== checkByte2) {
    return null;
  }

  const out = new Uint8Array(encrypted.length - 12);
  for (let i = 12; i < encrypted.length; i++) {
    const c = encrypted[i] ^ decryptByte();
    updateKeys(c);
    out[i - 12] = c;
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream não suportado neste ambiente.");
  }
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(data as BufferSource).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await writePromise;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function guessMimeType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".skin") || lower.endsWith(".part") || lower.endsWith(".txt")) {
    return "text/plain";
  }
  return "application/octet-stream";
}

function findEocdOffset(bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Extracts all files from a `.Skinz` or `.zip` archive into a flat filename -> Blob map.
 * Automatically handles Sofeh ZipCrypto encryption and nested `.Skinz` inside `.zip`.
 */
export async function extractSkinArchive(buffer: ArrayBuffer): Promise<Record<string, Blob>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    throw new Error("Arquivo ZIP/.Skinz inválido (cabeçalho EOCD não encontrado).");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder("utf-8");

  const files: Record<string, Blob> = {};
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error("Entrada corrompida no diretório central do ZIP/.Skinz.");
    }
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const modTime = view.getUint16(pos + 12, true);
    const crc32 = view.getUint32(pos + 16, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const rawName = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith("/")) continue;

    // Locate local file data
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Cabeçalho local inválido para ${rawName}.`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compSize);

    const isEncrypted = (flags & 0x01) !== 0;
    let payload: Uint8Array | null = null;

    if (!isEncrypted) {
      payload = method === 0 ? rawSlice : method === 8 ? await inflateRaw(rawSlice) : null;
    } else {
      const checkByte1 = (crc32 >>> 24) & 0xff;
      const checkByte2 = (modTime >>> 8) & 0xff;
      for (const pwd of SOFEH_SKINZ_KEYS) {
        const decrypted = decryptZipCrypto(rawSlice, pwd, checkByte1, checkByte2);
        if (!decrypted) continue;
        try {
          const candidate =
            method === 0 ? decrypted : method === 8 ? await inflateRaw(decrypted) : null;
          if (candidate && computeCrc32(candidate) === crc32) {
            payload = candidate;
            break;
          }
        } catch {
          // Try next password
        }
      }
      if (!payload) {
        throw new Error(`Não foi possível descriptografar "${rawName}" no arquivo .Skinz.`);
      }
    }

    if (!payload) {
      throw new Error(`Método de compressão ZIP não suportado (${method}) em ${rawName}.`);
    }

    // Keep basename so skins nested inside a subfolder (e.g. "skin 10/CASIO.Skin") work seamlessly
    const baseName = rawName.split(/[\\/]/).pop() || rawName;
    if (!baseName || baseName.startsWith(".") || baseName.endsWith("~")) continue;

    const copy = new Uint8Array(payload.byteLength);
    copy.set(payload);
    files[baseName] = new Blob([copy], { type: guessMimeType(baseName) });
  }

  // Handle a `.zip` wrapper that contains a single `.Skinz` archive (like YAMAHA PSR SX900.zip)
  const fileNames = Object.keys(files);
  if (fileNames.length === 1 && fileNames[0].toLowerCase().endsWith(".skinz")) {
    const innerBuffer = await files[fileNames[0]].arrayBuffer();
    return extractSkinArchive(innerBuffer);
  }

  return files;
}
