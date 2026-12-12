const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");

const source = readFileSync(require("node:path").join(__dirname, "../mega-uploader.js"), "utf8");
const context = { window: {}, setTimeout, clearTimeout, Uint8Array };
runInNewContext(source, context);
const { upload } = context.window.OneMakerMegaUploader;
function record(type, address, body = []) {
  const bytes = [body.length, address >> 8, address & 255, type, ...body];
  bytes.push((-bytes.reduce((a, b) => a + b, 0)) & 255);
  return ":" + bytes.map(item => item.toString(16).padStart(2, "0")).join("");
}
const hex = [record(0, 0, [0x0c, 0x94, 1, 2]), record(4, 0, [0, 2]),
  record(0, 256, [3, 4]), record(1, 0)].join("\n");

function bootloader({ badSignature = false, corrupt = false } = {}) {
  const memory = new Map();
  const queue = [];
  let address;
  let closed = false;
  let writes = 0;
  const reader = {
    read: async () => ({ value: queue.shift(), done: false }),
    cancel: async () => {},
    releaseLock() {},
  };
  const writer = {
    async write(packet) {
      assert.equal(packet.reduce((a, b) => a ^ b, 0), 0);
      const body = packet.slice(5, -1);
      const code = body[0];
      let response = [code, 0];
      if (code === 0x01) response.push(8, ...Buffer.from("AVRISP_2"));
      if (code === 0x1b) response.push([badSignature ? 0 : 0x1e, 0x98, 0x01][body[4]], 0);
      if (code === 0x06) address = (((body[1] & 0x7f) << 24) | (body[2] << 16) | (body[3] << 8) | body[4]) * 2;
      if (code === 0x13) { memory.set(address, body.slice(10)); writes++; }
      if (code === 0x14) {
        const bytes = Uint8Array.from(memory.get(address));
        if (corrupt) bytes[0] ^= 1;
        response.push(...bytes, 0);
      }
      const frame = [0x1b, packet[1], response.length >> 8, response.length & 255, 0x0e, ...response];
      frame.push(frame.reduce((a, b) => a ^ b, 0));
      queue.push(frame.slice(0, 3), frame.slice(3));
    },
    releaseLock() {},
  };
  const port = { open: async () => {}, setSignals: async () => {}, readable: { getReader: () => reader },
    writable: { getWriter: () => writer }, close: async () => { closed = true; } };
  return { port, memory, writes: () => writes, closed: () => closed };
}
test("writes and verifies Mega pages, including flash above 128 KB", async () => {
  const device = bootloader();
  const progress = [];
  await upload(device.port, hex, percent => progress.push(percent));
  assert.deepEqual([...device.memory.keys()], [0, 0x20100]);
  assert.equal(device.memory.get(0x20100)[1], 4);
  assert.equal(device.memory.get(0x20100)[2], 255);
  assert.deepEqual(progress, [50, 100]);
  assert.ok(device.closed());
});
test("checks the MCU signature before writing", async () => {
  const device = bootloader({ badSignature: true });
  await assert.rejects(upload(device.port, hex), /ATmega2560/);
  assert.equal(device.writes(), 0);
  assert.ok(device.closed());
});
test("rejects a verification mismatch and a bad HEX checksum", async () => {
  const device = bootloader({ corrupt: true });
  await assert.rejects(upload(device.port, hex), /플래시 검증/);
  await assert.rejects(upload(device.port, hex.replace(/.$/, "0")), /체크섬/);
  assert.ok(device.closed());
});
