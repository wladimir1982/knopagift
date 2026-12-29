import { describe, expect, it } from "vitest";
import { SAMPLES, ftyp } from "../../test/support/media-samples";
import { detectMediaType } from "./media-type";

describe("detectMediaType", () => {
  it.each(Object.entries(SAMPLES))("recognises %s", (type, start) => {
    expect(detectMediaType(start)).toBe(type);
  });

  it.each(["heic", "heix", "mif1"])("tells an iPhone photo by its brand %s", (brand) => {
    expect(detectMediaType(ftyp(brand, "mif1", "heic"))).toBe("heic");
  });

  it("takes an AVIF with the generic HEIF brand for an AVIF", () => {
    expect(detectMediaType(ftyp("mif1", "miaf", "avif"))).toBe("image/avif");
  });

  it.each([
    ["nothing", Buffer.alloc(0)],
    ["a few bytes", Buffer.from("ftyp")],
    ["text", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
    ["Matroska", Buffer.from("\x1a\x45\xdf\xa3\x8b\x42\x82\x88matroska", "latin1")],
    ["another WAV-like file", Buffer.from("RIFF\0\0\0\0WAVEfmt ")],
    ["an unknown brand", ftyp("abcd")],
  ])("refuses %s", (_name, start) => {
    expect(detectMediaType(start)).toBeUndefined();
  });
});
