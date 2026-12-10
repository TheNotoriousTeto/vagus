/**
 * Tiny Markdown → HTML renderer for the bundled Shortcut guide. Supports the
 * subset that guide uses: headings, paragraphs, nested lists, fenced code,
 * inline code, bold, italics, links, blockquotes and pipe tables. All text is
 * HTML-escaped first; only links with http(s)/# URLs are produced.
 */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function inline(s: string): string {
  const parts = s.split(/(`[^`]+`)/g);
  return parts
    .map((p) => {
      if (p.startsWith('`') && p.endsWith('`') && p.length > 1) return `<code>${esc(p.slice(1, -1))}</code>`;
      let t = esc(p);
      t = t.replace(/\[([^\]]+)\]\(((?:https?:\/\/|#)[^)\s]+)\)/g, (_m, txt, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`);
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      t = t.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
      return t;
    })
    .join('');
}

export function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  let prevBlank = false;
  const listStack: { type: 'ul' | 'ol'; indent: number }[] = [];
  const closeLists = (toIndent = -1) => {
    while (listStack.length && listStack[listStack.length - 1].indent > toIndent) out.push(`</li></${listStack.pop()!.type}>`);
  };

  while (i < lines.length) {
    const line = lines[i];
    const blankBefore = prevBlank;
    prevBlank = !line.trim();
    const fence = line.match(/^(\s*)```/);
    if (fence) {
      const indent = fence[1].length;
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++].slice(indent));
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const li = line.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      const indent = li[1].length;
      const type = /\d/.test(li[2]) ? 'ol' : 'ul';
      const top = listStack[listStack.length - 1];
      if (!top || indent > top.indent) {
        out.push(`<${type}><li>`);
        listStack.push({ type, indent });
      } else {
        closeLists(indent);
        out.push('</li><li>');
      }
      out.push(inline(li[3]));
      i++;
      continue;
    }
    if (listStack.length && /^\s+\S/.test(line)) {
      if (!blankBefore) {
        // Lazy continuation of the current list item's text.
        out.push(' ' + inline(line.trim()));
        i++;
        continue;
      }
      // An indented paragraph after a blank line belongs to the item whose text
      // starts at this column: close any deeper (nested) lists, then add a <p>.
      const indent = line.length - line.trimStart().length;
      closeLists(indent - 1);
      const para: string[] = [];
      while (i < lines.length && /^\s+\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s|^\s*```/.test(lines[i])) para.push(lines[i++].trim());
      prevBlank = false;
      out.push(`<p>${inline(para.join(' '))}</p>`);
      continue;
    }
    closeLists();
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) {
        rows.push(lines[i].replace(/^\||\|\s*$/g, '').split('|').map((c) => c.trim()));
        i++;
      }
      const body = rows.filter((_r, k) => k !== 1 || !rows[1].every((c) => /^:?-+:?$/.test(c)));
      const [head, ...rest] = body;
      out.push(
        `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rest
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table>`,
      );
      continue;
    }
    if (line.startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${inline(q.join(' '))}</blockquote>`);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#|\||>|\s*([-*]|\d+\.)\s|\s*```)/.test(lines[i])) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  closeLists();
  return out.join('');
}
