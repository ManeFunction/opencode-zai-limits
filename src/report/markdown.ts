/**
 * The small Markdown subset the report uses, split into blocks.
 *
 * The report is built as Markdown (`format.ts`) because the
 * `opencode-zai-limits` tool returns it to agents. The terminal part and the
 * desktop part draw it instead, and both start here: headings, tables,
 * bullets, paragraphs and blank lines. One parser for both, so they cannot
 * read the same report differently.
 */

export interface TableColumn {
  title: string;
  /** True when the Markdown separator ends with a colon: a column of numbers. */
  right: boolean;
  /** One entry per body row, in the order of the rows. */
  cells: string[];
}

export type Block =
  | { type: 'blank' }
  | { type: 'heading'; level: number; text: string }
  | { type: 'bullet'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'table'; columns: TableColumn[] };

/**
 * Splits a report into blocks. Any input gives blocks: a line that is neither
 * a table row nor a heading nor a bullet is a paragraph.
 * @param markdown - The report, or null while it is still being read
 */
export function parseReport(markdown: string | null): Block[] {
  const lines = String(markdown ?? '').split('\n');
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(
          lines[i]
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim()),
        );
        i++;
      }
      i--;
      const [header = [], separator = [], ...body] = rows;
      const isSeparator = separator.every((cell) => /^:?-+:?$/.test(cell));
      const dataRows = isSeparator ? body : rows.slice(1);
      blocks.push({
        type: 'table',
        columns: header.map((title, c) => ({
          title,
          right: isSeparator && /-:$/.test(separator[c] ?? ''),
          cells: dataRows.map((row) => row[c] ?? ''),
        })),
      });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
    } else if (/^\s*-\s+/.test(line)) {
      blocks.push({ type: 'bullet', text: line.replace(/^\s*-\s+/, '') });
    } else if (line.trim() === '') {
      blocks.push({ type: 'blank' });
    } else {
      blocks.push({ type: 'paragraph', text: line });
    }
  }
  return blocks;
}
