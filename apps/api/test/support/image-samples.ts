// Real pictures for the image pipeline, drawn here: no photo is kept in the repository.
import sharp, { type Sharp } from "sharp";

export const RED = "#c81e1e";
export const BLUE = "#1e3cc8";

/** The upper half red, the lower half blue, so a test sees which way is up. */
export function redOverBlue(width: number, height: number): Sharp {
  const top = Math.floor(height / 2);
  return sharp({ create: { width, height, channels: 3, background: BLUE } }).composite([
    { input: { create: { width, height: top, channels: 3, background: RED } }, top: 0, left: 0 },
  ]);
}

/** Fine detail, the same every time, so an encoder has something to work on. */
export async function texturedPng(side: number): Promise<Buffer> {
  const pixels = Buffer.alloc(side * side * 3);
  let state = 1;
  for (let index = 0; index < pixels.length; index++) {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    pixels[index] = state >>> 24;
  }
  return sharp(pixels, { raw: { width: side, height: side, channels: 3 } })
    .blur(3)
    .png()
    .toBuffer();
}

/** A red square in the middle of a transparent picture, like a photo cut out in Photoroom. */
export async function cutOutPng(side: number): Promise<Buffer> {
  const square = Math.floor(side / 2);
  return sharp({
    create: { width: side, height: side, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      { input: { create: { width: square, height: square, channels: 4, background: RED } } },
    ])
    .png()
    .toBuffer();
}

const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" dc:source="secret-xmp"/></rdf:RDF></x:xmpmeta>`;

/** A JPEG with GPS coordinates in EXIF, and with XMP, IPTC and a colour profile. */
export async function jpegWithMetadata(width: number, height: number): Promise<Buffer> {
  const jpeg = await redOverBlue(width, height)
    .jpeg()
    .withExif({
      IFD0: { Make: "secret-camera" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "1/1 2/1 3/1" },
    })
    .withXmp(XMP)
    .withIccProfile("p3")
    .toBuffer();
  return withIptc(jpeg);
}

/** Adds an APP13 segment with one IPTC record: sharp cannot write one. */
function withIptc(jpeg: Buffer): Buffer {
  const text = Buffer.from("secret-iptc");
  const record = Buffer.concat([Buffer.from([0x1c, 2, 120, 0, text.length]), text]);
  const block = Buffer.concat([
    Buffer.from("Photoshop 3.0\0" + "8BIM\x04\x04\0\0", "latin1"),
    Buffer.from([0, 0, 0, record.length]),
    record,
  ]);
  const header = Buffer.from([0xff, 0xed, 0, 0]);
  header.writeUInt16BE(block.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), header, block, jpeg.subarray(2)]);
}
