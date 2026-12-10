import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderMarkdown } from '../src/ui/markdown';

describe('markdown renderer', () => {
  it('renders the subset used by the guide and escapes HTML', () => {
    const html = renderMarkdown(
      [
        '# Title',
        '',
        'Text with `code <b>` and **bold** and a [link](https://example.com).',
        '',
        '1. First',
        '   - nested',
        '2. Second',
        '',
        '| a | b |',
        '|---|---|',
        '| 1 | 2 |',
        '',
        '```',
        '{"t":"hr"}',
        '```',
        '<script>alert(1)</script>',
      ].join('\n'),
    );
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<code>code &lt;b&gt;</code>');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">link</a>');
    expect(html).toMatch(/<ol><li>First<ul><li>nested<\/li><\/ul><\/li><li>Second<\/li><\/ol>/);
    expect(html).toContain('<td>1</td><td>2</td>');
    expect(html).toContain('<pre><code>{&quot;t&quot;:&quot;hr&quot;}</code></pre>');
    expect(html).not.toContain('<script>');
  });

  it('puts an indented paragraph after a blank line into the parent item, not the nested list', () => {
    const html = renderMarkdown(['1. Step', '   - a', '   - b', '', '   Then this.', '2. Next'].join('\n'));
    expect(html).toBe('<ol><li>Step<ul><li>a</li><li>b</li></ul><p>Then this.</p></li><li>Next</li></ol>');
  });

  it('renders the real guide without leftover Markdown syntax', () => {
    const html = renderMarkdown(readFileSync('SHORTCUT_SETUP.md', 'utf8'));
    expect(html).toContain('<h2>Part 1: the &quot;Vagus&quot; Shortcut</h2>');
    expect(html.replace(/<pre>[\s\S]*?<\/pre>/g, '')).not.toMatch(/\*\*|^#|\n#/);
    expect((html.match(/<table>/g) ?? []).length).toBe(2);
    expect(html).toContain("<pre><code>#type hr\n#s\n");
  });
});
