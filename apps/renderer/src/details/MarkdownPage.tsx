import { LazyMarkdown } from '../chat/LazyMarkdown';
import { MarkdownBaseContext } from '../chat/markdownBase';

/**
 * ticket 917: a markdown file shown as a calm page: headings, lists, tables, code, links, and pictures found beside the file. The text goes
 * through the same renderer as chat answers, which never builds HTML from the file's own tags (a <script> shows as text), drops
 * javascript:/data: links, and sends web links to the default browser. The page follows the app theme (tokens only), is at least
 * the reading size, and holds a readable line length. The Raw tab of the file view shows the source.
 */
export function MarkdownPage({ text, path }: { text: string; path: string }) {
  const dir = path.slice(0, path.lastIndexOf('/')) || '/';
  return (
    <MarkdownBaseContext.Provider value={dir}>
      <article data-testid="markdown-preview" className="prose-page min-w-0">
        <LazyMarkdown text={text} />
      </article>
    </MarkdownBaseContext.Provider>
  );
}
