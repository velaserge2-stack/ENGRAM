/** Línea que el parser de mazos leería como marca (inicio de tarjeta, respuesta o título que corta el bloque). */
export const MARKER = /^(?:(?:QR|Q|T|LO|L|MC|MATCH|ORD|A|Explicación)::|(?:Cloze|IO):|#{1,6}\s)/;

/** Texto ajeno (Anki, CSV) → no puede crear tarjetas: las líneas que empiezan con una marca llevan un espacio delante (o `\#`). */
export const escapeMarkers = (text: string): string =>
  text.split('\n').map((l) => (MARKER.test(l) ? (l.startsWith('#') ? `\\${l}` : ` ${l}`) : l)).join('\n');
