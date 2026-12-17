// A bounded, lazy inspector for the wire types implemented in ts/n2.ts.
// Offsets point just past a value, so the last byte is always at end - 1.
const labels = ["Integer", "Extension", "String", "Binary", "List", "Map", "Pointer", "Constant"];
const block = 256;
export const pageSize = 12;
const decoder = new TextDecoder("utf-8", { fatal: true });

function check(condition, message = "Invalid N₂ offset or length.") {
  if (!condition) throw new Error(message);
}

export class Reader {
  constructor(blob) {
    this.blob = blob;
    this.cache = new Map();
    this.read = 0;
    this.begin();
  }

  begin() {
    this.steps = 0;
    this.loads = 0;
  }

  async bytes(start, end) {
    check(Number.isSafeInteger(start) && start >= 0 && start <= end && end <= this.blob.size);
    check(end - start <= 4096);
    const out = new Uint8Array(end - start);
    for (let i = start; i < end;) {
      const base = Math.floor(i / block) * block;
      let chunk = this.cache.get(base);
      if (!chunk) {
        check(++this.loads <= 512, "Too many scattered reads in one step.");
        chunk = new Uint8Array(await this.blob.slice(base, base + block).arrayBuffer());
        this.read += chunk.length;
        if (this.cache.size >= 512) this.cache.delete(this.cache.keys().next().value);
        this.cache.set(base, chunk);
      }
      const part = chunk.subarray(i - base, end - base);
      check(part.length);
      out.set(part, i - start);
      i += part.length;
    }
    return out;
  }

  async tag(end) {
    check(++this.steps <= 4096, "Too many encoded parts in one step.");
    const byte = (await this.bytes(end - 1, end))[0];
    const type = byte >> 5;
    const low = byte & 31;
    const size = low < 28 ? 0 : 1 << (low - 28);
    const start = end - 1 - size;
    const view = new DataView((await this.bytes(start, end - 1)).buffer);
    function number(signed) {
      if (!size) return signed ? (low >> 1) ^ -(low & 1) : low;
      const bits = size * 8;
      return view[(size === 8 ? "getBig" : "get") + (signed ? "Int" : "Uint") + bits](0, true);
    }
    return { type, start, number };
  }

  async node(end, depth = 0) {
    check(depth < 32, "Too many nested references.");
    let tag = await this.tag(end);
    const ext = tag.type === 1 ? tag : null;
    if (ext) tag = await this.tag(ext.start);
    const { type, start: header } = tag;
    check(!ext || [0, 2, 5].includes(type), "Unsupported N₂ extension.");
    const n = { type, label: labels[type], end, header, start: header };
    if (type === 0) {
      n.value = tag.number(true);
      if (ext) {
        n.label = "Decimal";
        n.value = Number(n.value + "e" + ext.number(true));
      }
      return n;
    }
    const count = Number(tag.number(false));
    if (type === 7) {
      check(count < 3, "Unknown constant.");
      n.value = [null, true, false][count];
    } else if (type === 6) {
      n.target = await this.node(header - count, depth + 1);
    } else {
      n.start = header - count;
      check(n.start >= 0);
      if (type === 2) {
        if (ext) {
          check(!ext.number(false), "Unsupported string prefix.");
          n.label = "String chain";
          n.value = "";
          let i = header;
          while (i > n.start) {
            const part = await this.node(i, depth + 1);
            const text = this.resolve(part);
            check(part.start >= n.start && text.type === 2, "Invalid string chain.");
            n.value += text.value;
            i = part.start;
            if (n.value.length > 1024 || text.truncated) {
              n.truncated = true;
              break;
            }
          }
        } else {
          n.truncated = count > 1024;
          const bytes = await this.bytes(n.start, Math.min(header, n.start + 1024));
          n.value = n.truncated
            ? new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true })
            : decoder.decode(bytes);
        }
      }
      if (type === 5 && ext) {
        n.label = "Schema map";
        n.schema = await this.node(ext.start - Number(ext.number(false)), depth + 1);
        check(n.schema.type === 4 && n.schema.end <= header, "Invalid map schema.");
      }
    }
    return n;
  }

  resolve(n) {
    while (n.target) n = n.target;
    return n;
  }

  async entries(n, cursor) {
    const items = [];
    let { pos, keyPos, index } = cursor || {
      pos: n.schema?.end === n.header ? n.schema.start : n.header,
      keyPos: n.schema?.header,
      index: 0,
    };
    while (pos > n.start && items.length < pageSize) {
      let key;
      if (n.schema) {
        key = await this.node(keyPos);
        keyPos = key.start;
        check(keyPos >= n.schema.start, "Missing schema key.");
      } else if (n.type === 5) {
        key = await this.node(pos);
        pos = key.start;
      }
      const child = await this.node(pos);
      pos = child.start;
      check(pos >= n.start, "Entry crosses a container boundary.");
      items.push({ key, child, index: index++ });
    }
    if (pos === n.start && n.schema) check(keyPos === n.schema.start, "Mismatched schema.");
    return { items, next: pos > n.start ? { pos, keyPos, index } : null };
  }
}
