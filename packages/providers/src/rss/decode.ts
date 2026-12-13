// Roadmap 077: turn feed bytes into text with the right character set.
// Order of evidence: byte-order mark, HTTP Content-Type charset, XML declaration, UTF-8.

const BOMS: [number[], string][] = [
  [[0xef, 0xbb, 0xbf], 'utf-8'],
  [[0xfe, 0xff], 'utf-16be'],
  [[0xff, 0xfe], 'utf-16le'],
];

function startsWith(bytes: Uint8Array, prefix: number[]) {
  return prefix.every((b, i) => bytes[i] === b);
}

function decoderFor(label: string | undefined) {
  if (!label) return null;
  try {
    return new TextDecoder(
      label
        .trim()
        .replace(/^["']|["']$/g, '')
        .toLowerCase(),
    );
  } catch {
    return null;
  }
}

export function charsetFromContentType(contentType: string | null | undefined) {
  return /;\s*charset\s*=\s*("?)([^";\s]+)\1/i.exec(contentType ?? '')?.[2];
}

export type DecodedFeed = {
  text: string;
  charset: string;
  source: 'bom' | 'header' | 'xml' | 'default';
};

export function decodeFeedBytes(bytes: Uint8Array, contentType?: string | null): DecodedFeed {
  for (const [bom, charset] of BOMS) {
    if (startsWith(bytes, bom)) {
      return {
        text: new TextDecoder(charset).decode(bytes.subarray(bom.length)),
        charset,
        source: 'bom',
      };
    }
  }
  const header = decoderFor(charsetFromContentType(contentType));
  if (header) return { text: header.decode(bytes), charset: header.encoding, source: 'header' };
  // The XML declaration is ASCII-compatible in every encoding we accept here.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const declared = /^\s*<\?xml[^>]*\bencoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(head)?.[1];
  const xml = decoderFor(declared);
  if (xml) return { text: xml.decode(bytes), charset: xml.encoding, source: 'xml' };
  return { text: new TextDecoder('utf-8').decode(bytes), charset: 'utf-8', source: 'default' };
}
