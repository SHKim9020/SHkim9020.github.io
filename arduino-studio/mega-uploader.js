(() => {
  "use strict";

  const PAGE_SIZE = 256;
  const APPLICATION_LIMIT = 253952;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  function parseHex(hex) {
    const pages = new Map();
    let base = 0;
    let ended = false;
    for (const row of hex.trim().split(/\s+/)) {
      if (ended || !/^:(?:[0-9a-f]{2}){5,}$/i.test(row)) throw new Error("잘못된 Intel HEX 레코드입니다.");
      const bytes = Uint8Array.from(row.slice(1).match(/../g), value => parseInt(value, 16));
      const [length, high, low, type] = bytes;
      if (bytes.length !== length + 5 || (bytes.reduce((a, b) => a + b, 0) & 255)) {
        throw new Error("Intel HEX 체크섬 또는 길이가 올바르지 않습니다.");
      }
      const offset = (high << 8) | low;
      if (type === 0) {
        for (let i = 0; i < length; i++) {
          const address = base + offset + i;
          if (address >= APPLICATION_LIMIT) throw new Error("Mega 애플리케이션 플래시 한도를 넘었습니다.");
          const page = address - address % PAGE_SIZE;
          if (!pages.has(page)) pages.set(page, new Uint8Array(PAGE_SIZE).fill(255));
          pages.get(page)[address % PAGE_SIZE] = bytes[4 + i];
        }
      } else if (type === 1 && length === 0) {
        ended = true;
      } else if ((type === 2 || type === 4) && length === 2) {
        base = ((bytes[4] << 8) | bytes[5]) * (type === 4 ? 65536 : 16);
      } else if ((type !== 3 && type !== 5) || length !== 4) {
        throw new Error("Mega에서 지원하지 않는 Intel HEX 레코드입니다.");
      }
    }
    if (!ended || !pages.has(0)) throw new Error("실행 시작점 또는 Intel HEX 종료 레코드가 없습니다.");
    // The Mega bootloader erases sequentially from page zero, regardless of
    // LOAD_ADDRESS. Flash skipped pages as blank so sparse HEX files also work.
    const lastPage = Math.max(...pages.keys());
    return Array.from({ length: lastPage / PAGE_SIZE + 1 }, (_, i) => {
      const address = i * PAGE_SIZE;
      return [address, pages.get(address) ?? new Uint8Array(PAGE_SIZE).fill(255)];
    });
  }

  function frame(sequence, body) {
    const bytes = Uint8Array.from([0x1b, sequence, body.length >> 8, body.length & 255, 0x0e, ...body, 0]);
    bytes[bytes.length - 1] = bytes.reduce((a, b) => a ^ b, 0);
    return bytes;
  }

  function createTransport(reader, writer) {
    let pending = [];
    let sequence = 0;
    let pendingRead = null;
    async function request(body, timeout = 600) {
      const current = ++sequence & 255;
      await writer.write(frame(current, body));
      let timer;
      const expired = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Mega 부트로더 응답 시간이 초과되었습니다.")), timeout);
      });
      try {
        while (true) {
          const start = pending.indexOf(0x1b);
          pending = start < 0 ? [] : pending.slice(start);
          while (pending.length >= 5) {
            const length = (pending[2] << 8) | pending[3];
            if (pending[4] !== 0x0e || length < 2 || length > 512) {
              pending.shift();
              break;
            }
            if (pending.length < length + 6) break;
            const response = pending.splice(0, length + 6);
            if (response[1] !== current || response.reduce((a, b) => a ^ b, 0)) break;
            const data = response.slice(5, -1);
            if (data[0] !== body[0] || data[1] !== 0) throw new Error("Mega 부트로더가 업로드 명령을 거부했습니다.");
            return data;
          }
          if (pending.length >= 5 && (pending[0] !== 0x1b || (pending[4] !== 0x0e))) continue;
          pendingRead ||= reader.read().then(result => { pendingRead = null; return result; });
          const read = await Promise.race([pendingRead, expired]);
          if (read.done) throw new Error("Mega USB 연결이 끊어졌습니다.");
          pending.push(...read.value);
        }
      } finally {
        clearTimeout(timer);
      }
    }
    return request;
  }

  async function upload(port, hex, onProgress = () => {}) {
    const pages = parseHex(hex);
    await port.open({ baudRate: 115200, bufferSize: 1024 });
    const reader = port.readable.getReader();
    const writer = port.writable.getWriter();
    try {
      const request = createTransport(reader, writer);
      // Drop DTR and assert it again to enter the bootloader.
      await port.setSignals({ dataTerminalReady: false, requestToSend: false });
      await delay(60);
      await port.setSignals({ dataTerminalReady: true, requestToSend: true });
      await delay(110);
      for (let retry = 0; ; retry++) {
        try {
          await request([0x01], 380); // SIGN_ON
          break;
        } catch (error) {
          if (retry === 5) throw error;
        }
      }
      await request([0x10, 200, 100, 25, 32, 0, 0x53, 3, 0xac, 0x53, 0, 0]);
      for (const [i, expected] of [0x1e, 0x98, 0x01].entries()) {
        const reply = await request([0x1b, 4, 0x30, 0, i, 0]);
        if (reply[2] !== expected) throw new Error("연결한 보드가 ATmega2560이 아닙니다.");
      }
      const address = page => {
        const word = page >>> 1;
        return [0x06, 0x80, (word >> 16) & 255, (word >> 8) & 255, word & 255];
      };
      for (const [i, [page, bytes]] of pages.entries()) {
        await request(address(page));
        await request([0x13, 1, 0, 0xc1, 10, 0x40, 0x4c, 0x20, 0xff, 0xff, ...bytes], 1500);
        await request(address(page));
        const read = await request([0x14, 1, 0, 0x20]);
        if (read.length !== PAGE_SIZE + 3 || read.at(-1) !== 0 ||
            bytes.some((value, pos) => value !== read[pos + 2])) throw new Error("Mega 플래시 검증에 실패했습니다.");
        onProgress(Math.round(100 * (i + 1) / pages.length));
      }
      await request([0x11, 1, 1]);
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
      writer.releaseLock();
      await port.close().catch(() => {});
    }
  }

  window.OneMakerMegaUploader = { upload };
})();
