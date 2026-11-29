/**
 * Lightweight zero-dependency JPEG EXIF (APP1) extractor & injector.
 * Allows preserving original EXIF/GPS metadata when the user unchecks "Remove EXIF metadata".
 */

/**
 * Extracts all APP1 (0xFFE1) EXIF segments from a JPEG ArrayBuffer.
 * Returns null if the file is not a JPEG or has no EXIF segment.
 */
export function extractJpegExifSegments(buffer: ArrayBuffer): Uint8Array[] | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null; // Not a JPEG
  }

  const exifSegments: Uint8Array[] = [];
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];

    // Start of Scan (SOS) or End of Image (EOI) — stop parsing headers
    if (marker === 0xda || marker === 0xd9) break;

    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const segLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segLength < 2 || offset + 2 + segLength > bytes.length) break;

    // APP1 (0xE1) starting with "Exif\0\0"
    if (
      marker === 0xe1 &&
      segLength >= 8 &&
      bytes[offset + 4] === 0x45 && // E
      bytes[offset + 5] === 0x78 && // x
      bytes[offset + 6] === 0x69 && // i
      bytes[offset + 7] === 0x66 && // f
      bytes[offset + 8] === 0x00 &&
      bytes[offset + 9] === 0x00
    ) {
      exifSegments.push(bytes.slice(offset, offset + 2 + segLength));
    }

    offset += 2 + segLength;
  }

  return exifSegments.length > 0 ? exifSegments : null;
}

/**
 * Injects extracted APP1 EXIF segments right after the SOI (0xFFD8) marker of an exported JPEG Blob.
 */
export async function injectJpegExif(
  exportedJpeg: Blob,
  exifSegments: Uint8Array[]
): Promise<Blob> {
  const buf = await exportedJpeg.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || exifSegments.length === 0) {
    return exportedJpeg;
  }

  const parts: BlobPart[] = [
    bytes.slice(0, 2),
    ...exifSegments.map((seg) => seg.slice()),
    bytes.slice(2),
  ];
  return new Blob(parts, { type: 'image/jpeg' });
}
