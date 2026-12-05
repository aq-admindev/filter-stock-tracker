
const QR_ECL = Object.freeze({
  M: { index: 0, formatBits: 0 },
  L: { index: 1, formatBits: 1 }
});

// [ecl.index][version], index 0 unused.
const QR_ECC_CODEWORDS_PER_BLOCK = Object.freeze([
  [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
]);

const QR_NUM_ERROR_CORRECTION_BLOCKS = Object.freeze([
  [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25]
]);

/** JSON with 2-space indent and no space after ":" — easy to read in a phone scanner. */
function formatQrJson_(value, depth) {
  const level = depth || 0;
  const pad = function (n) { return new Array(n + 1).join("  "); };
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return "[\n" + value.map(function (item) {
      return pad(level + 1) + formatQrJson_(item, level + 1);
    }).join(",\n") + "\n" + pad(level) + "]";
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (!keys.length) return "{}";
    return "{\n" + keys.map(function (key) {
      return pad(level + 1) + JSON.stringify(key) + ":" + formatQrJson_(value[key], level + 1);
    }).join(",\n") + "\n" + pad(level) + "}";
  }
  return JSON.stringify(value);
}

/** Returns a square array of rows; true = dark module. */
function buildQrMatrix_(text) {
  const bytes = qrUtf8Bytes_(text);
  let chosen = null;
  [QR_ECL.M, QR_ECL.L].some(function (ecl) {
    for (let version = 1; version <= 40; version++) {
      const countBits = version <= 9 ? 8 : 16;
      const capacityBits = qrNumDataCodewords_(version, ecl) * 8;
      if (4 + countBits + bytes.length * 8 <= capacityBits) {
        chosen = { version: version, ecl: ecl, countBits: countBits, capacityBits: capacityBits };
        return true;
      }
    }
    return false;
  });
  if (!chosen) throw new Error("QR payload too large (" + bytes.length + " bytes).");

  const bits = [];
  const appendBits = function (value, length) {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  appendBits(0x4, 4);
  appendBits(bytes.length, chosen.countBits);
  bytes.forEach(function (b) { appendBits(b, 8); });
  appendBits(0, Math.min(4, chosen.capacityBits - bits.length));
  appendBits(0, (8 - bits.length % 8) % 8);
  for (let pad = 0xEC; bits.length < chosen.capacityBits; pad ^= 0xEC ^ 0x11) appendBits(pad, 8);

  const dataCodewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j++) value = (value << 1) | bits[i + j];
    dataCodewords.push(value);
  }

  const qr = qrNewGrid_(chosen.version, chosen.ecl);
  qrDrawFunctionPatterns_(qr);
  qrDrawCodewords_(qr, qrAddEccAndInterleave_(dataCodewords, chosen.version, chosen.ecl));

  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    qrApplyMask_(qr, mask);
    qrDrawFormatBits_(qr, mask);
    const penalty = qrPenaltyScore_(qr);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
    qrApplyMask_(qr, mask);
  }
  qrApplyMask_(qr, bestMask);
  qrDrawFormatBits_(qr, bestMask);
  return qr.modules;
}

function qrUtf8Bytes_(text) {
  const bytes = [];
  for (const character of String(text)) {
    const code = character.codePointAt(0);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xC0 | (code >> 6), 0x80 | (code & 0x3F));
    } else if (code < 0x10000) {
      bytes.push(0xE0 | (code >> 12), 0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    } else {
      bytes.push(0xF0 | (code >> 18), 0x80 | ((code >> 12) & 0x3F),
        0x80 | ((code >> 6) & 0x3F), 0x80 | (code & 0x3F));
    }
  }
  return bytes;
}

function qrNumRawDataModules_(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function qrNumDataCodewords_(version, ecl) {
  return Math.floor(qrNumRawDataModules_(version) / 8)
    - QR_ECC_CODEWORDS_PER_BLOCK[ecl.index][version] * QR_NUM_ERROR_CORRECTION_BLOCKS[ecl.index][version];
}

function qrNewGrid_(version, ecl) {
  const size = version * 4 + 17;
  const modules = [];
  const isFunction = [];
  for (let y = 0; y < size; y++) {
    modules.push(new Array(size).fill(false));
    isFunction.push(new Array(size).fill(false));
  }
  return { version: version, ecl: ecl, size: size, modules: modules, isFunction: isFunction };
}

function qrSetFunction_(qr, x, y, dark) {
  qr.modules[y][x] = dark;
  qr.isFunction[y][x] = true;
}

function qrDrawFunctionPatterns_(qr) {
  const size = qr.size;
  for (let i = 0; i < size; i++) {
    qrSetFunction_(qr, 6, i, i % 2 === 0);
    qrSetFunction_(qr, i, 6, i % 2 === 0);
  }
  [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (center) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const x = center[0] + dx;
        const y = center[1] + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) qrSetFunction_(qr, x, y, dist !== 2 && dist !== 4);
      }
    }
  });
  const positions = qrAlignmentPositions_(qr.version, size);
  const numAlign = positions.length;
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          qrSetFunction_(qr, positions[i] + dx, positions[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  qrDrawFormatBits_(qr, 0);
  qrDrawVersion_(qr);
}

function qrAlignmentPositions_(version, size) {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + numAlign * 3 + 5) / (numAlign * 4 - 4)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

function qrDrawFormatBits_(qr, mask) {
  const data = (qr.ecl.formatBits << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = function (i) { return ((bits >>> i) & 1) !== 0; };
  const size = qr.size;

  for (let i = 0; i <= 5; i++) qrSetFunction_(qr, 8, i, bit(i));
  qrSetFunction_(qr, 8, 7, bit(6));
  qrSetFunction_(qr, 8, 8, bit(7));
  qrSetFunction_(qr, 7, 8, bit(8));
  for (let i = 9; i < 15; i++) qrSetFunction_(qr, 14 - i, 8, bit(i));

  for (let i = 0; i < 8; i++) qrSetFunction_(qr, size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) qrSetFunction_(qr, 8, size - 15 + i, bit(i));
  qrSetFunction_(qr, 8, size - 8, true);
}

function qrDrawVersion_(qr) {
  if (qr.version < 7) return;
  let rem = qr.version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
  const bits = (qr.version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = qr.size - 11 + i % 3;
    const b = Math.floor(i / 3);
    qrSetFunction_(qr, a, b, dark);
    qrSetFunction_(qr, b, a, dark);
  }
}

function qrAddEccAndInterleave_(data, version, ecl) {
  const numBlocks = QR_NUM_ERROR_CORRECTION_BLOCKS[ecl.index][version];
  const blockEccLen = QR_ECC_CODEWORDS_PER_BLOCK[ecl.index][version];
  const rawCodewords = Math.floor(qrNumRawDataModules_(version) / 8);
  const numShortBlocks = numBlocks - rawCodewords % numBlocks;
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const divisor = qrReedSolomonDivisor_(blockEccLen);

  const blocks = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const block = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
    k += block.length;
    const ecc = qrReedSolomonRemainder_(block, divisor);
    if (i < numShortBlocks) block.push(0);
    blocks.push(block.concat(ecc));
  }

  const result = [];
  for (let i = 0; i < blocks[0].length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) result.push(blocks[j][i]);
    }
  }
  return result;
}

function qrReedSolomonDivisor_(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = qrGfMultiply_(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = qrGfMultiply_(root, 0x02);
  }
  return result;
}

function qrReedSolomonRemainder_(data, divisor) {
  const result = divisor.map(function () { return 0; });
  data.forEach(function (b) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach(function (coef, i) { result[i] ^= qrGfMultiply_(coef, factor); });
  });
  return result;
}

function qrGfMultiply_(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11D);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function qrDrawCodewords_(qr, data) {
  const size = qr.size;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!qr.isFunction[y][x] && i < data.length * 8) {
          qr.modules[y][x] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
}

function qrApplyMask_(qr, mask) {
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.isFunction[y][x]) continue;
      let invert;
      switch (mask) {
        case 0: invert = (x + y) % 2 === 0; break;
        case 1: invert = y % 2 === 0; break;
        case 2: invert = x % 3 === 0; break;
        case 3: invert = (x + y) % 3 === 0; break;
        case 4: invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
        case 5: invert = x * y % 2 + x * y % 3 === 0; break;
        case 6: invert = (x * y % 2 + x * y % 3) % 2 === 0; break;
        default: invert = ((x + y) % 2 + x * y % 3) % 2 === 0; break;
      }
      if (invert) qr.modules[y][x] = !qr.modules[y][x];
    }
  }
}

function qrPenaltyScore_(qr) {
  const size = qr.size;
  const m = qr.modules;
  const get = function (x, y, transposed) { return transposed ? m[x][y] : m[y][x]; };
  const finderA = [true, false, true, true, true, false, true, false, false, false, false];
  const finderB = [false, false, false, false, true, false, true, true, true, false, true];
  let penalty = 0;

  [false, true].forEach(function (transposed) {
    for (let y = 0; y < size; y++) {
      let runColor = get(0, y, transposed);
      let runLength = 1;
      for (let x = 1; x < size; x++) {
        const color = get(x, y, transposed);
        if (color === runColor) {
          runLength++;
          if (runLength === 5) penalty += 3;
          else if (runLength > 5) penalty++;
        } else {
          runColor = color;
          runLength = 1;
        }
      }
      for (let x = 0; x + 11 <= size; x++) {
        [finderA, finderB].forEach(function (pattern) {
          for (let k = 0; k < 11; k++) {
            if (get(x + k, y, transposed) !== pattern[k]) return;
          }
          penalty += 40;
        });
      }
    }
  });

  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const color = m[y][x];
      if (color === m[y][x + 1] && color === m[y + 1][x] && color === m[y + 1][x + 1]) penalty += 3;
    }
  }

  let dark = 0;
  m.forEach(function (row) { row.forEach(function (cell) { if (cell) dark++; }); });
  const total = size * size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
  penalty += Math.max(0, k) * 10;
  return penalty;
}

/** PNG bytes (0..255) of the QR for `text`: 1-bit grayscale, 4-module quiet zone. */
function buildQrPngBytes_(text, scale) {
  const modules = buildQrMatrix_(text);
  const pixelScale = scale || 4;
  const border = 4;
  const width = (modules.length + border * 2) * pixelScale;
  const rowBytes = Math.ceil(width / 8);

  const raw = [];
  for (let py = 0; py < width; py++) {
    raw.push(0);
    const my = Math.floor(py / pixelScale) - border;
    for (let byteIndex = 0; byteIndex < rowBytes; byteIndex++) {
      let value = 0;
      for (let bit = 0; bit < 8; bit++) {
        const px = byteIndex * 8 + bit;
        const mx = Math.floor(px / pixelScale) - border;
        const dark = px < width && my >= 0 && my < modules.length && mx >= 0 && mx < modules.length
          && modules[my][mx];
        value = (value << 1) | (dark ? 0 : 1);
      }
      raw.push(value);
    }
  }

  const zlib = [0x78, 0x01];
  let offset = 0;
  let last = false;
  while (!last) {
    const chunk = raw.slice(offset, offset + 65535);
    last = offset + 65535 >= raw.length;
    zlib.push(last ? 1 : 0, chunk.length & 0xFF, chunk.length >>> 8,
      ~chunk.length & 0xFF, (~chunk.length >>> 8) & 0xFF);
    for (let i = 0; i < chunk.length; i++) zlib.push(chunk[i]);
    offset += 65535;
  }
  let a = 1;
  let b = 0;
  raw.forEach(function (value) {
    a = (a + value) % 65521;
    b = (b + a) % 65521;
  });
  qrPushUint32_(zlib, ((b << 16) | a) >>> 0);

  const png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  const ihdr = [];
  qrPushUint32_(ihdr, width);
  qrPushUint32_(ihdr, width);
  ihdr.push(1, 0, 0, 0, 0);
  qrPushPngChunk_(png, "IHDR", ihdr);
  qrPushPngChunk_(png, "IDAT", zlib);
  qrPushPngChunk_(png, "IEND", []);
  return png;
}

/** { blob, width } — PNG Blob of the QR for `text`, ready for Sheet.insertImage. */
function buildQrPng_(text, scale) {
  const bytes = buildQrPngBytes_(text, scale);
  const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
  const signed = bytes.map(function (value) { return value > 127 ? value - 256 : value; });
  return { blob: Utilities.newBlob(signed, "image/png", "qr.png"), width: width };
}

function qrPushUint32_(target, value) {
  target.push((value >>> 24) & 0xFF, (value >>> 16) & 0xFF, (value >>> 8) & 0xFF, value & 0xFF);
}

function qrPushPngChunk_(target, type, data) {
  const typed = [];
  for (let i = 0; i < 4; i++) typed.push(type.charCodeAt(i));
  const body = typed.concat(data);
  qrPushUint32_(target, data.length);
  for (let i = 0; i < body.length; i++) target.push(body[i]);
  qrPushUint32_(target, qrCrc32_(body));
}

function qrCrc32_(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
