import { createReadStream } from 'node:fs';

export interface ChunkResult {
  lines: string[];
  newOffset: number;
  lineBuffer: string;
}

/**
 * Reads new bytes from a file starting at `offset`, splits on newlines,
 * carries partial lines in `lineBuffer`. Returns complete lines, new offset,
 * and updated lineBuffer.
 */
export async function readChunk(
  filePath: string,
  offset: number,
  lineBuffer: string,
): Promise<ChunkResult> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = createReadStream(filePath, { start: offset });
    stream.on('data', (chunk) => chunks.push(chunk as Buffer));
    stream.on('error', reject);
    stream.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const newOffset = offset + Buffer.byteLength(text, 'utf8');
      const combined = lineBuffer + text;
      const parts = combined.split('\n');
      const newLineBuffer = parts.pop() ?? '';
      resolve({ lines: parts, newOffset, lineBuffer: newLineBuffer });
    });
  });
}
