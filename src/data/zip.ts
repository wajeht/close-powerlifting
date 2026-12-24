// Bun has no zip API. This reads one file from an archive without loading it into memory.

const END_OF_DIRECTORY_SIGNATURE = 0x06054b50;
const DIRECTORY_ENTRY_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const END_OF_DIRECTORY_SIZE = 22;
const LOCAL_FILE_HEADER_SIZE = 30;
const DIRECTORY_ENTRY_SIZE = 46;
const MAX_COMMENT_SIZE = 0xffff;
const ZIP64_MARKER = 0xffffffff;
const STORED = 0;
const DEFLATED = 8;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  headerOffset: number;
}

export async function openZipFile(
  archive: Blob,
  isMatch: (name: string) => boolean,
): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null> {
  const entry = (await readEntries(archive)).find(({ name }) => isMatch(name));
  if (entry == null) return null;
  if (entry.compressedSize === ZIP64_MARKER || entry.headerOffset === ZIP64_MARKER)
    throw new Error("ZIP64 archives are not supported");

  const header = await readView(archive, entry.headerOffset, LOCAL_FILE_HEADER_SIZE);
  if (header.getUint32(0, true) !== LOCAL_FILE_SIGNATURE)
    throw new Error("Invalid zip file header");
  const start =
    entry.headerOffset +
    LOCAL_FILE_HEADER_SIZE +
    header.getUint16(26, true) +
    header.getUint16(28, true);
  const content = archive.slice(start, start + entry.compressedSize).stream();
  if (entry.method === STORED) return content;
  if (entry.method === DEFLATED) return content.pipeThrough(new DecompressionStream("deflate-raw"));
  throw new Error(`Unsupported zip compression method ${entry.method}`);
}

async function readEntries(archive: Blob): Promise<ZipEntry[]> {
  const tailSize = Math.min(archive.size, END_OF_DIRECTORY_SIZE + MAX_COMMENT_SIZE);
  const tail = await readView(archive, archive.size - tailSize, tailSize);
  let end = tailSize - END_OF_DIRECTORY_SIZE;
  while (end >= 0 && tail.getUint32(end, true) !== END_OF_DIRECTORY_SIGNATURE) end--;
  if (end < 0) throw new Error("Invalid zip archive");

  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const directory = await readView(archive, tail.getUint32(end + 16, true), size);
  const entries: ZipEntry[] = [];
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (directory.getUint32(offset, true) !== DIRECTORY_ENTRY_SIGNATURE)
      throw new Error("Invalid zip directory");
    const nameLength = directory.getUint16(offset + 28, true);
    const name = new Uint8Array(directory.buffer, offset + DIRECTORY_ENTRY_SIZE, nameLength);
    entries.push({
      name: new TextDecoder().decode(name),
      method: directory.getUint16(offset + 10, true),
      compressedSize: directory.getUint32(offset + 20, true),
      headerOffset: directory.getUint32(offset + 42, true),
    });
    offset +=
      DIRECTORY_ENTRY_SIZE +
      nameLength +
      directory.getUint16(offset + 30, true) +
      directory.getUint16(offset + 32, true);
  }
  return entries;
}

async function readView(
  archive: Blob,
  start: number,
  size: number,
): Promise<DataView<ArrayBuffer>> {
  return new DataView(await archive.slice(start, start + size).arrayBuffer());
}
