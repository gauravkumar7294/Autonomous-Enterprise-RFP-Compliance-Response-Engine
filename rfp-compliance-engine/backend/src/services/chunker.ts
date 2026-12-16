/**
 * Markdown-aware chunker. Splits on headings first (keeps section titles as
 * metadata for citations), then packs paragraphs up to a size budget with
 * overlap. Markdown tables are never split mid-table.
 */

export interface PageText {
  page: number | null;
  markdown: string;
}

export interface Chunk {
  content: string;
  sectionTitle: string | null;
  pageNumber: number | null;
}

const MAX_CHARS = 1800;
const OVERLAP_CHARS = 200;

function splitBlocks(md: string): string[] {
  const lines = md.split(/\r?\n/);
  const blocks: string[] = [];
  let buf: string[] = [];
  let inTable = false;
  const flush = () => {
    const b = buf.join("\n").trim();
    if (b) blocks.push(b);
    buf = [];
  };
  for (const line of lines) {
    const isTableLine = /^\s*\|.*\|\s*$/.test(line);
    if (isTableLine !== inTable) {
      flush();
      inTable = isTableLine;
    }
    if (!inTable && line.trim() === "") flush();
    else buf.push(line);
  }
  flush();
  return blocks;
}

export function chunkPages(pages: PageText[]): Chunk[] {
  const chunks: Chunk[] = [];
  let section: string | null = null;

  for (const { page, markdown } of pages) {
    let current = "";
    let fresh = false; // does `current` hold content beyond the carried-over overlap?
    const append = (text: string) => {
      current += (current ? "\n\n" : "") + text;
      fresh = true;
    };
    const push = (carryOverlap: boolean) => {
      const c = current.trim();
      if (fresh && c.length > 40) chunks.push({ content: c, sectionTitle: section, pageNumber: page });
      current = carryOverlap && c.length > OVERLAP_CHARS ? c.slice(-OVERLAP_CHARS) : "";
      fresh = false;
    };

    for (const block of splitBlocks(markdown)) {
      const heading = /^(#{1,6})\s+(.+)$/.exec(block.split("\n")[0] ?? "");
      if (heading?.[2]) {
        push(false); // never carry overlap across sections
        section = heading[2].trim();
        const rest = block.split("\n").slice(1).join("\n").trim();
        if (rest) append(rest);
        continue;
      }
      if (fresh && current.length + block.length + 2 > MAX_CHARS) push(true);
      if (block.length > MAX_CHARS) {
        // Oversized paragraph: hard-split on whitespace boundaries.
        for (const piece of block.match(new RegExp(`[\\s\\S]{1,${MAX_CHARS}}(?=\\s|$)`, "g")) ?? [block]) {
          append(piece);
          push(true);
        }
      } else {
        append(block);
      }
    }
    push(false);
  }
  return chunks;
}
