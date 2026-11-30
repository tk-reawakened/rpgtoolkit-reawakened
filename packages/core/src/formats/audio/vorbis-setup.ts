// Streaming reader for the Vorbis setup packet. It walks Ogg lacing in place,
// retaining only the selected mode flags rather than copying the packet.
class OggPacketBytes {
  private page: number;
  private segment: number;
  private segmentOffset = 0;
  private segmentCount = 0;
  private segmentStart = 0;
  private pageEnd = 0;
  private readCount = 0;
  private readonly bytes: Uint8Array;
  private readonly serial: number;
  private readonly length: number;

  constructor(bytes: Uint8Array, page: number, segment: number, serial: number, length: number) {
    this.bytes = bytes;
    this.page = page;
    this.segment = segment;
    this.serial = serial;
    this.length = length;
    this.enterPage(page, segment);
  }

  private enterPage(page: number, segment: number): boolean {
    if (page + 27 > this.bytes.length || this.bytes[page] !== 0x4f || this.bytes[page + 1] !== 0x67 || this.bytes[page + 2] !== 0x67 || this.bytes[page + 3] !== 0x53) return false;
    if (page !== this.page && (((this.bytes[page + 5] ?? 0) & 1) === 0 || (this.bytes[page + 5] ?? 0) & 4)) return false;
    const count = this.bytes[page + 26] ?? 0;
    const table = page + 27;
    const data = table + count;
    if (data > this.bytes.length || segment > count) return false;
    let before = 0;
    let payload = 0;
    for (let i = 0; i < count; i += 1) {
      const lace = this.bytes[table + i] ?? 0;
      payload += lace;
      if (i < segment) before += lace;
    }
    if (data + payload > this.bytes.length) return false;
    const pageSerial = ((this.bytes[page + 14] ?? 0) | ((this.bytes[page + 15] ?? 0) << 8) | ((this.bytes[page + 16] ?? 0) << 16) | ((this.bytes[page + 17] ?? 0) << 24)) >>> 0;
    if (pageSerial !== this.serial) return false;
    this.page = page;
    this.segment = segment;
    this.segmentCount = count;
    this.segmentStart = data + before;
    this.pageEnd = data + payload;
    return true;
  }

  readByte(): number | null {
    if (this.readCount >= this.length) return null;
    while (true) {
      if (this.segment >= this.segmentCount) {
        if (!this.enterPage(this.pageEnd, 0)) return null;
      }
      const table = this.page + 27;
      const lace = this.bytes[table + this.segment] ?? 0;
      if (this.segmentOffset < lace) {
        const value = this.bytes[this.segmentStart + this.segmentOffset] ?? 0;
        this.segmentOffset += 1;
        this.readCount += 1;
        return value;
      }
      if (lace < 255) return null;
      this.segmentStart += lace;
      this.segment += 1;
      this.segmentOffset = 0;
    }
  }

  skipBytes(count: number): boolean {
    if (count < 0 || this.readCount + count > this.length) return false;
    while (count > 0) {
      if (this.segment >= this.segmentCount && !this.enterPage(this.pageEnd, 0)) return false;
      const lace = this.bytes[this.page + 27 + this.segment] ?? 0;
      const available = lace - this.segmentOffset;
      if (available === 0) {
        if (lace < 255) return false;
        this.segmentStart += lace;
        this.segment += 1;
        this.segmentOffset = 0;
        continue;
      }
      const step = Math.min(count, available);
      this.segmentOffset += step;
      this.readCount += step;
      count -= step;
    }
    return true;
  }
}

class VorbisBits {
  private currentByte = 0;
  private bitOffset = 0;
  private consumed = 0;
  private readonly totalBits: number;
  private readonly source: OggPacketBytes;

  constructor(source: OggPacketBytes, length: number) {
    this.source = source;
    this.totalBits = length * 8;
  }

  get remaining(): number { return this.totalBits - this.consumed; }

  read(width: number): number | null {
    if (!Number.isInteger(width) || width < 0 || width > 32 || width > this.remaining) return null;
    let value = 0;
    for (let i = 0; i < width; i += 1) {
      if (this.bitOffset === 0) {
        const next = this.source.readByte();
        if (next === null) return null;
        this.currentByte = next;
      }
      if (((this.currentByte >> this.bitOffset) & 1) !== 0) value |= 1 << i;
      this.bitOffset = (this.bitOffset + 1) & 7;
      this.consumed += 1;
    }
    return value >>> 0;
  }

  skip(width: number): boolean {
    if (!Number.isSafeInteger(width) || width < 0 || width > this.remaining) return false;
    if (this.bitOffset !== 0) {
      const step = Math.min(width, 8 - this.bitOffset);
      if (this.read(step) === null) return false;
      width -= step;
    }
    const wholeBytes = Math.floor(width / 8);
    if (wholeBytes > 0 && !this.source.skipBytes(wholeBytes)) return false;
    this.consumed += wholeBytes * 8;
    width -= wholeBytes * 8;
    if (width > 0 && this.read(width) === null) return false;
    return true;
  }
}

function ilog(value: number): number {
  let bits = 0;
  while (value > 0) { bits += 1; value >>>= 1; }
  return bits;
}

function powerAtMost(base: number, exponent: number, limit: number): boolean {
  const ceiling = BigInt(limit);
  let result = 1n;
  let factor = BigInt(base);
  let remaining = exponent;
  while (remaining > 0) {
    if ((remaining & 1) !== 0) {
      result *= factor;
      if (result > ceiling) return false;
    }
    remaining = Math.floor(remaining / 2);
    if (remaining > 0) {
      factor *= factor;
      if (factor > ceiling) factor = ceiling + 1n;
    }
  }
  return result <= ceiling;
}

function integerRoot(value: number, exponent: number): number {
  if (exponent === 1 || value < 2) return value;
  let low = 1;
  let high = value;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (powerAtMost(middle, exponent, value)) low = middle + 1;
    else high = middle - 1;
  }
  return high;
}

/** Validates the Vorbis I setup graph and returns its mode block-size flags. */
export function readVorbisModes(
  bytes: Uint8Array,
  pageOffset: number,
  segmentIndex: number,
  serial: number,
  packetLength: number,
  channels: number,
): boolean[] | null {
  const bits = new VorbisBits(new OggPacketBytes(bytes, pageOffset, segmentIndex, serial, packetLength), packetLength);
  if (packetLength < 8 || !bits.skip(7 * 8)) return null;
  const read = (width: number): number | null => bits.read(width);
  const skip = (width: number): boolean => bits.skip(width);
  const codebookCountField = read(8);
  if (codebookCountField === null) return null;
  const codebookCount = codebookCountField + 1;
  const lookupTypes = new Uint8Array(256);
  const codebookDimensions = new Uint16Array(256);
  const codebookEntries = new Uint32Array(256);
  const codewordCounts = new Uint32Array(32);

  for (let book = 0; book < codebookCount; book += 1) {
    if (read(24) !== 0x564342) return null;
    const dimensions = read(16);
    const entries = read(24);
    const ordered = read(1);
    if (dimensions === null || dimensions === 0 || entries === null || entries === 0 || ordered === null) return null;
    codebookDimensions[book] = dimensions;
    codebookEntries[book] = entries;
    codewordCounts.fill(0);
    if (ordered !== 0) {
      let current = 0;
      let length = (read(5) ?? -1) + 1;
      while (current < entries) {
        const count = read(ilog(entries - current));
        if (count === null || count > entries - current || length > 32) return null;
        codewordCounts[length - 1] = (codewordCounts[length - 1] ?? 0) + count;
        current += count;
        length += 1;
      }
    } else {
      const sparse = read(1);
      if (sparse === null) return null;
      for (let entry = 0; entry < entries; entry += 1) {
        if (sparse !== 0 && read(1) === 0) continue;
        const length = read(5);
        if (length === null) return null;
        codewordCounts[length] = (codewordCounts[length] ?? 0) + 1;
      }
    }
    let available = 1;
    let activeCodewords = 0;
    for (let length = 0; length < 32; length += 1) {
      const count = codewordCounts[length] ?? 0;
      activeCodewords += count;
      available = available * 2 - count;
      if (available < 0) return null;
    }
    if (available !== 0 && !(activeCodewords === 1 && (codewordCounts[0] ?? 0) === 1)) return null;

    const lookupType = read(4);
    if (lookupType === null || lookupType > 2) return null;
    lookupTypes[book] = lookupType;
    if (lookupType !== 0) {
      if (!skip(64)) return null;
      const valueBits = read(4);
      const sequence = read(1);
      if (valueBits === null || sequence === null) return null;
      const values = lookupType === 1
        ? BigInt(integerRoot(entries, dimensions))
        : BigInt(entries) * BigInt(dimensions);
      const lookupBits = values * BigInt(valueBits + 1);
      if (lookupBits > BigInt(bits.remaining) || !skip(Number(lookupBits))) return null;
    }
  }

  const timeCountField = read(6);
  if (timeCountField === null) return null;
  for (let i = 0; i <= timeCountField; i += 1) if (read(16) !== 0) return null;

  const floorCountField = read(6);
  if (floorCountField === null) return null;
  const floorCount = floorCountField + 1;
  const floorClasses = new Uint8Array(31);
  const classDimensions = new Uint8Array(16);
  const floorXs = new Uint16Array(65);
  for (let floor = 0; floor < floorCount; floor += 1) {
    const type = read(16);
    if (type === 0) {
      const order = read(8);
      const rate = read(16);
      const barkMapSize = read(16);
      if (order === null || order === 0 || rate === null || rate === 0 || barkMapSize === null || barkMapSize === 0) return null;
      if (!skip(6 + 8)) return null;
      const booksField = read(4);
      if (booksField === null) return null;
      for (let i = 0; i <= booksField; i += 1) {
        const book = read(8);
        if (book === null || book >= codebookCount || lookupTypes[book] === 0) return null;
      }
    } else if (type === 1) {
      const partitions = read(5);
      if (partitions === null) return null;
      let maxClass = -1;
      for (let i = 0; i < partitions; i += 1) {
        const classIndex = read(4);
        if (classIndex === null) return null;
        floorClasses[i] = classIndex;
        if (classIndex > maxClass) maxClass = classIndex;
      }
      for (let classIndex = 0; classIndex <= maxClass; classIndex += 1) {
        const dimensions = read(3);
        const subclasses = read(2);
        if (dimensions === null || subclasses === null) return null;
        classDimensions[classIndex] = dimensions + 1;
        if (subclasses > 0) {
          const masterbook = read(8);
          if (masterbook === null || masterbook >= codebookCount) return null;
        }
        for (let bookIndex = 0; bookIndex < (1 << subclasses); bookIndex += 1) {
          const rawBook = read(8);
          if (rawBook === null) return null;
          const book = rawBook - 1;
          if (book >= 0 && book >= codebookCount) return null;
        }
      }
      const multiplier = read(2);
      const rangeBits = read(4);
      if (multiplier === null || rangeBits === null) return null;
      const endpoint = 1 << rangeBits;
      floorXs[0] = 0;
      floorXs[1] = endpoint;
      let xCount = 2;
      for (let partition = 0; partition < partitions; partition += 1) {
        const dimensions = classDimensions[floorClasses[partition] ?? 0] ?? 0;
        for (let i = 0; i < dimensions; i += 1) {
          const x = read(rangeBits);
          if (x === null) return null;
          for (let previous = 0; previous < xCount; previous += 1) if (floorXs[previous] === x) return null;
          if (xCount >= floorXs.length) return null;
          floorXs[xCount] = x;
          xCount += 1;
        }
      }
    } else return null;
  }

  const residueCountField = read(6);
  if (residueCountField === null) return null;
  const residueCount = residueCountField + 1;
  const cascades = new Uint8Array(64);
  for (let residue = 0; residue < residueCount; residue += 1) {
    const type = read(16);
    const begin = read(24);
    const end = read(24);
    const partitionSize = read(24);
    const classificationsField = read(6);
    const classbook = read(8);
    if (type === null || type > 2 || begin === null || end === null || begin > end || partitionSize === null || classificationsField === null || classbook === null || classbook >= codebookCount) return null;
    const classifications = classificationsField + 1;
    if (!powerAtMost(classifications, codebookDimensions[classbook] ?? 0, codebookEntries[classbook] ?? 0)) return null;
    for (let i = 0; i < classifications; i += 1) {
      const low = read(3);
      const hasHigh = read(1);
      if (low === null || hasHigh === null) return null;
      const high = hasHigh !== 0 ? read(5) : 0;
      if (high === null) return null;
      cascades[i] = low | (high << 3);
    }
    for (let i = 0; i < classifications; i += 1) {
      const cascade = cascades[i] ?? 0;
      for (let stage = 0; stage < 8; stage += 1) {
        if (((cascade >> stage) & 1) !== 0) {
          const book = read(8);
          if (book === null || book >= codebookCount || lookupTypes[book] === 0) return null;
        }
      }
    }
  }

  const mappingCountField = read(6);
  if (mappingCountField === null) return null;
  const mappingCount = mappingCountField + 1;
  for (let mapping = 0; mapping < mappingCount; mapping += 1) {
    if (read(16) !== 0) return null;
    const submapsFlag = read(1);
    if (submapsFlag === null) return null;
    const submaps = submapsFlag !== 0 ? (read(4) ?? -1) + 1 : 1;
    if (submaps < 1) return null;
    const couplingFlag = read(1);
    if (couplingFlag === null) return null;
    if (couplingFlag !== 0) {
      const stepsField = read(8);
      if (stepsField === null) return null;
      const channelBits = ilog(channels - 1);
      for (let step = 0; step <= stepsField; step += 1) {
        const magnitude = read(channelBits);
        const angle = read(channelBits);
        if (magnitude === null || angle === null || magnitude >= channels || angle >= channels || magnitude === angle) return null;
      }
    }
    if (read(2) !== 0) return null;
    if (submaps > 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        const mux = read(4);
        if (mux === null || mux >= submaps) return null;
      }
    }
    for (let submap = 0; submap < submaps; submap += 1) {
      if (read(8) === null) return null;
      const floor = read(8);
      const residue = read(8);
      if (floor === null || floor >= floorCount || residue === null || residue >= residueCount) return null;
    }
  }

  const modeCountField = read(6);
  if (modeCountField === null) return null;
  const modes: boolean[] = [];
  for (let mode = 0; mode <= modeCountField; mode += 1) {
    const longBlock = read(1);
    const windowType = read(16);
    const transformType = read(16);
    const mapping = read(8);
    if (longBlock === null || windowType !== 0 || transformType !== 0 || mapping === null || mapping >= mappingCount) return null;
    modes.push(longBlock !== 0);
  }
  if (read(1) !== 1) return null;
  return modes;
}
