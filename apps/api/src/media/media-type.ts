// What a file really is, told by its first bytes and not by its name or declared type (ADR-0011).
import type { MediaContentType } from "@knopagift/contracts";

/** Enough for every signature below. */
export const MEDIA_SIGNATURE_BYTES = 4096;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
/** The EBML element that names the document type; WebM and Matroska differ only in it. */
const EBML_DOC_TYPE = Buffer.from([0x42, 0x82]);

const AVIF_BRANDS = new Set(["avif", "avis"]);
/** `mif1` and `msf1` are generic HEIF: an AVIF may have them too, so AVIF is checked first. */
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);
const QUICKTIME_BRAND = "qt  ";
const MP4_BRAND = /^(?:iso[m2-9]|mp4[12]|avc1|M4V |M4VH|M4VP|MSNV|dash)$/;

/** Undefined for anything the shop does not know; `heic` is known and refused with advice. */
export function detectMediaType(start: Buffer): MediaContentType | "heic" | undefined {
  if (startsWith(start, JPEG)) return "image/jpeg";
  if (startsWith(start, PNG)) return "image/png";
  if (ascii(start, 0, 4) === "RIFF" && ascii(start, 8, 12) === "WEBP") return "image/webp";
  if (startsWith(start, EBML)) return isWebm(start) ? "video/webm" : undefined;
  if (ascii(start, 4, 8) === "ftyp") return typeOfBrands(brandsOf(start));
  return undefined;
}

/** The major brand and the compatible ones of an ISO base media file (MP4, MOV, AVIF, HEIC). */
function brandsOf(start: Buffer): string[] {
  const end = Math.min(start.readUInt32BE(0), start.length);
  const brands = [ascii(start, 8, 12)];
  // Bytes 12 to 16 are the minor version.
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    brands.push(ascii(start, offset, offset + 4));
  }
  return brands;
}

function typeOfBrands(brands: string[]): MediaContentType | "heic" | undefined {
  if (brands.some((brand) => AVIF_BRANDS.has(brand))) return "image/avif";
  if (brands.some((brand) => HEIC_BRANDS.has(brand))) return "heic";
  if (brands[0] === QUICKTIME_BRAND) return "video/quicktime";
  if (brands.some((brand) => MP4_BRAND.test(brand))) return "video/mp4";
  return undefined;
}

function isWebm(start: Buffer): boolean {
  const element = start.indexOf(EBML_DOC_TYPE);
  // The id, one byte of length, then the text.
  return element !== -1 && ascii(start, element + 3, element + 7) === "webm";
}

function startsWith(start: Buffer, signature: Buffer): boolean {
  return start.subarray(0, signature.length).equals(signature);
}

function ascii(start: Buffer, from: number, to: number): string {
  return start.toString("latin1", from, to);
}
