export interface ExifData {
  lat: number | null;
  lng: number | null;
  observedAt: string | null;
}

function readAscii(view: DataView, offset: number, len: number): string {
  let out = "";
  for (let i = 0; i < len && offset + i < view.byteLength; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function parseExifDate(raw: string): string | null {
  // Format: "YYYY:MM:DD HH:MM:SS"
  const m = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const dt = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

function readRational(view: DataView, offset: number, little: boolean): number | null {
  if (offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, little);
  const den = view.getUint32(offset + 4, little);
  return den === 0 ? null : num / den;
}

function readGpsCoord(view: DataView, offset: number, little: boolean): number | null {
  const deg = readRational(view, offset, little);
  const min = readRational(view, offset + 8, little);
  const sec = readRational(view, offset + 16, little);
  if (deg === null || min === null || sec === null) return null;
  return deg + min / 60 + sec / 3600;
}

/**
 * Lightweight zero-dependency JPEG EXIF reader (APP1 Exif/TIFF).
 * Extracts GPS coordinates and original capture timestamp on-device before compression strips EXIF.
 */
export async function extractExif(file: File): Promise<ExifData> {
  const empty: ExifData = { lat: null, lng: null, observedAt: null };
  if (!file.type.includes("jpeg") && !file.type.includes("jpg") && !/\.jpe?g$/i.test(file.name)) {
    return empty;
  }

  try {
    // EXIF APP1 is always in the first ~256 KB of a JPEG.
    const buf = await file.slice(0, 262_144).arrayBuffer();
    const view = new DataView(buf);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) return empty;

    let pos = 2;
    while (pos + 4 < view.byteLength) {
      const marker = view.getUint16(pos, false);
      if (marker === 0xffda || marker === 0xffd9) break; // SOS / EOI
      const segLen = view.getUint16(pos + 2, false);
      if (segLen < 2 || pos + 2 + segLen > view.byteLength) break;

      if (marker === 0xffe1 && segLen >= 10 && readAscii(view, pos + 4, 6) === "Exif\0\0") {
        const tiff = pos + 10;
        const endian = readAscii(view, tiff, 2);
        const little = endian === "II";
        if (!little && endian !== "MM") return empty;
        if (view.getUint16(tiff + 2, little) !== 0x002a) return empty;
        const ifd0Offset = tiff + view.getUint32(tiff + 4, little);

        let exifIfdOffset = 0;
        let gpsIfdOffset = 0;
        let dateStr = "";

        const scanIfd = (ifdPos: number, cb: (tag: number, type: number, count: number, valOffset: number) => void) => {
          if (ifdPos + 2 > view.byteLength) return;
          const entries = view.getUint16(ifdPos, little);
          for (let i = 0; i < entries; i++) {
            const ent = ifdPos + 2 + i * 12;
            if (ent + 12 > view.byteLength) break;
            const tag = view.getUint16(ent, little);
            const type = view.getUint16(ent + 2, little);
            const count = view.getUint32(ent + 4, little);
            const valOffset = ent + 8;
            cb(tag, type, count, valOffset);
          }
        };

        scanIfd(ifd0Offset, (tag, _type, count, valOffset) => {
          if (tag === 0x8769) exifIfdOffset = tiff + view.getUint32(valOffset, little);
          if (tag === 0x8825) gpsIfdOffset = tiff + view.getUint32(valOffset, little);
          if (tag === 0x0132 && count >= 19) {
            const ptr = tiff + view.getUint32(valOffset, little);
            dateStr = dateStr || readAscii(view, ptr, 19);
          }
        });

        if (exifIfdOffset > tiff) {
          scanIfd(exifIfdOffset, (tag, _type, count, valOffset) => {
            if ((tag === 0x9003 || tag === 0x9004) && count >= 19) {
              const ptr = tiff + view.getUint32(valOffset, little);
              const candidate = readAscii(view, ptr, 19);
              if (candidate) dateStr = candidate;
            }
          });
        }

        let lat: number | null = null;
        let lng: number | null = null;
        if (gpsIfdOffset > tiff) {
          let latRef = "N";
          let lngRef = "E";
          scanIfd(gpsIfdOffset, (tag, _type, count, valOffset) => {
            if (tag === 0x0001) latRef = readAscii(view, valOffset, 1).toUpperCase();
            if (tag === 0x0003) lngRef = readAscii(view, valOffset, 1).toUpperCase();
            if (tag === 0x0002 && count === 3) {
              lat = readGpsCoord(view, tiff + view.getUint32(valOffset, little), little);
            }
            if (tag === 0x0004 && count === 3) {
              lng = readGpsCoord(view, tiff + view.getUint32(valOffset, little), little);
            }
          });
          if (lat !== null && latRef === "S") lat = -lat;
          if (lng !== null && lngRef === "W") lng = -lng;
          if (lat !== null && (lat < -90 || lat > 90 || Number.isNaN(lat))) lat = null;
          if (lng !== null && (lng < -180 || lng > 180 || Number.isNaN(lng))) lng = null;
        }

        return { lat, lng, observedAt: dateStr ? parseExifDate(dateStr) : null };
      }
      pos += 2 + segLen;
    }
  } catch {
    return empty;
  }
  return empty;
}
