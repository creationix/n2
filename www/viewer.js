import { Reader } from "./reader.js";

const el = (id) => document.getElementById(id);
const digits = (n) => n.toLocaleString("en-US");
const hex = (n) => n.toString(16).padStart(2, "0");
const descriptions = {
  sky: "Choose pixels to inspect the simulated photograph, or target to find the star. Notice how little of the file the viewer reads to open the map.",
  game: "Open inventory, then choose an item. Each record points to a shared list of field names.",
  weather: "Open readings to browse a day of simulated weather, sampled every 15 minutes.",
};
const hints = {
  Integer: "Small integers fit in the low five bits. Larger integers extend to the left.",
  Decimal:
    "The extension stores a power of ten. Multiply the base integer by ten raised to this power.",
  Binary: "This payload contains raw bytes. Use the controls to move through the block.",
  String: "The bytes before the header contain UTF-8 text.",
  "String chain": "N₂ joins smaller strings, some of which may appear elsewhere in the file.",
  List: "Read entries from right to left, starting just before the header.",
  Map: "Step back from the header to read a key, then its value. Select a row to inspect its value.",
  "Schema map": "A separate list supplies the field names. Several records can share it.",
  Constant: "The reference index identifies null, true or false.",
};
const span = (text) => {
  const s = document.createElement("span");
  s.textContent = text;
  return s;
};
function summary(reader, node) {
  const n = reader.resolve(node);
  let value;
  if (n.type === 2) value = JSON.stringify(n.value) + (n.truncated ? " …" : "");
  else if (n.type >= 3 && n.type <= 5) value = n.label + " · " + digits(n.header - n.start) + " B";
  else value = String(n.value);
  return (node.target ? "↗ " : "") + value;
}

let current,
  generation = 0;
const windowSize = 64;
function showError(error) {
  el("error").textContent = "Couldn’t open this data. " + error.message;
  el("error").hidden = false;
}

async function display(state, resetFocus = true) {
  const id = ++generation;
  const { reader, node, previous, crumbs, pages } = state;
  const { start, end, header } = node;
  const hexEnd = state.hexEnd ?? end;
  const hexStart = Math.max(start, hexEnd - windowSize);
  reader.begin();
  try {
    const data = await reader.bytes(hexStart, hexEnd);
    const page =
      node.type === 4 || node.type === 5 ? await reader.entries(node, pages.at(-1)) : null;
    if (id !== generation) return;
    current = state;
    el("error").hidden = true;
    el("path").textContent = crumbs.join(" / ");
    el("read").textContent =
      digits(reader.read) + " B read · " + digits(reader.blob.size) + " B file";
    el("back").disabled = !previous;
    el("back").onclick = () => display(previous);
    el("value").textContent = node.target
      ? "Pointer → byte " + (node.target.end - 1)
      : node.type >= 3 && node.type <= 5
        ? node.label
        : summary(reader, node);
    el("entries").replaceChildren();
    function row(label, child) {
      const button = document.createElement("button");
      const name = label.length > 80 ? label.slice(0, 80) + "…" : label;
      button.append(span(name), span(summary(reader, child)), span("›"));
      button.onclick = () =>
        display({ reader, node: child, previous: state, crumbs: [...crumbs, name], pages: [] });
      el("entries").append(button);
    }
    if (node.target) row("Follow", node.target);
    if (node.schema) row("Keys", node.schema);
    if (page) {
      for (const { key, index, child } of page.items) {
        const k = key && reader.resolve(key);
        row(!k ? "[" + index + "]" : k.type === 2 ? k.value || '""' : summary(reader, k), child);
      }
      el("range").textContent = page.items[0]?.index + 1 + "–" + (page.items.at(-1)?.index + 1);
      el("prev").disabled = !pages.length;
      el("next").disabled = !page.next;
      el("prev").onclick = () => display({ ...state, pages: pages.slice(0, -1) });
      el("next").onclick = () => display({ ...state, pages: [...pages, page.next] });
    }
    el("paging").hidden = !pages.length && !page?.next;
    el("size").textContent = digits(end - start) + " B";
    el("hex").replaceChildren();
    for (let i = 0; i < data.length; i += 8) {
      const line = document.createElement("div");
      const label = document.createElement("small");
      label.textContent = (hexStart + i).toString(16).padStart(6, "0");
      line.append(label);
      data.subarray(i, i + 8).forEach((byte, j) => {
        const offset = hexStart + i + j;
        const item = document.createElement(offset >= header ? "mark" : "span");
        if (state.highlight === offset) item.className = "found";
        item.textContent = hex(byte);
        item.title = "Byte " + offset + " · " + byte.toString(2).padStart(8, "0");
        line.append(item);
      });
      el("hex").append(line);
    }
    el("jump").hidden = el("seek").hidden = end - start <= windowSize;
    const offset = el("offset");
    offset.value = hex(hexStart);
    offset.setCustomValidity("");
    offset.oninput = () => offset.setCustomValidity("");
    el("jump").onsubmit = (event) => {
      event.preventDefault();
      const pos = parseInt(offset.value, 16);
      if (pos < start || pos >= end) {
        offset.setCustomValidity(
          "Choose an offset from " + hex(start) + " to " + hex(end - 1) + ".",
        );
        offset.reportValidity();
        return;
      }
      display({ ...state, hexEnd: Math.min(end, pos + windowSize), highlight: pos }, false);
    };
    el("earlier").disabled = hexStart <= start;
    el("later").disabled = el("end").disabled = hexEnd === end;
    el("earlier").onclick = () => display({ ...state, hexEnd: hexStart }, false);
    el("later").onclick = () =>
      display({ ...state, hexEnd: Math.min(end, hexEnd + windowSize) }, false);
    el("end").onclick = () => display({ ...state, hexEnd: end }, false);
    el("explain").textContent =
      node.label +
      " · " +
      (hints[node.label] || "Follow the pointer to inspect the earlier value.") +
      " Offsets at left are hexadecimal.";
    if (resetFocus && (previous || document.activeElement === el("back"))) {
      el("value").focus({ preventScroll: true });
      if (el("value").getBoundingClientRect().top < 0)
        el("back").scrollIntoView({ block: "start" });
    }
  } catch (error) {
    if (id === generation) showError(error);
  }
}

async function load(file) {
  const id = ++generation;
  current = null;
  const sample = file ? "local" : el("sample").value;
  el("sample").value = sample;
  el("guide").textContent = descriptions[sample] || "Local file. Your data stays on this device.";
  el("download").hidden = !!file;
  el("error").hidden = true;
  document.querySelector(".panel").hidden = true;
  try {
    const path = "samples/" + sample + ".n2";
    if (!file) {
      el("download").href = path;
      const response = await fetch(path);
      if (!response.ok) throw new Error("Sample unavailable.");
      file = await response.blob();
    }
    if (!file.size) throw new Error("The file is empty.");
    const reader = new Reader(file);
    const node = await reader.node(file.size);
    if (id !== generation) return;
    await display({ reader, node, crumbs: [file.name || sample + ".n2"], pages: [] }, false);
    if (current?.reader === reader) document.querySelector(".panel").hidden = false;
  } catch (error) {
    if (id === generation) showError(error);
  }
}

el("sample").onchange = () => load();
el("open").onclick = () => el("file").click();
el("file").onchange = (event) => {
  const file = event.target.files[0];
  if (file) load(file);
  event.target.value = "";
};
el("viewer").ondragover = (event) => {
  event.preventDefault();
  el("viewer").classList.add("dragging");
};
el("viewer").ondragleave = () => el("viewer").classList.remove("dragging");
el("viewer").ondrop = (event) => {
  event.preventDefault();
  el("viewer").classList.remove("dragging");
  const file = event.dataTransfer.files[0];
  if (file) load(file);
};
load();
