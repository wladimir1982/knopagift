// The first bytes of each accepted media type; not complete files, nothing here decodes them.
import type { MediaContentType } from "@knopagift/contracts";

/** The first box of an ISO base media file with these brands. */
export function ftyp(major: string, ...compatible: string[]): Buffer {
  const box = Buffer.from(`\0\0\0\0ftyp${major}\0\0\0\0${compatible.join("")}`, "latin1");
  box.writeUInt32BE(box.length, 0);
  return box;
}

export const SAMPLES: Record<MediaContentType, Buffer> = {
  "image/jpeg": Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]),
  "image/png": Buffer.from("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1"),
  "image/webp": Buffer.from("RIFF\x10\0\0\0WEBPVP8 ", "latin1"),
  "image/avif": ftyp("avif", "mif1", "miaf"),
  "video/mp4": ftyp("mp42", "isom", "mp42"),
  "video/quicktime": ftyp("qt  ", "qt  "),
  "video/webm": Buffer.from("\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm", "latin1"),
};
