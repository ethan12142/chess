import { describe, expect, it } from "vitest";

import { audioBlobFromInlineData } from "./speech";

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const readBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

describe("audioBlobFromInlineData", () => {
  it("keeps audio that is already a WAV file as it is", async () => {
    const wav = new Uint8Array([
      ...[..."RIFF"].map((c) => c.charCodeAt(0)),
      0,
      0,
      0,
      0,
      ...[..."WAVE"].map((c) => c.charCodeAt(0)),
      1,
      2,
      3,
      4,
    ]);
    const blob = audioBlobFromInlineData({
      data: toBase64(wav),
      mimeType: "audio/wav",
    });
    expect(blob.type).toBe("audio/wav");
    expect(await readBytes(blob)).toEqual(wav);
  });

  it("wraps raw PCM in a WAV header at the stated sample rate", async () => {
    const pcm = new Uint8Array([10, 20, 30, 40]);
    const blob = audioBlobFromInlineData({
      data: toBase64(pcm),
      mimeType: "audio/L16;codec=pcm;rate=16000",
    });
    const bytes = await readBytes(blob);
    const view = new DataView(bytes.buffer);
    expect(bytes.length).toBe(44 + pcm.length);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(40, true)).toBe(pcm.length);
    expect(bytes.slice(44)).toEqual(pcm);
  });
});
