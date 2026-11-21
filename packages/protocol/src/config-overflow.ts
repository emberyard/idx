/**
 * Fixture text for the reply overflow guard. The owner cell keeps the en dash (U+2013),
 * the non-breaking hyphen (U+2011), the arrows (U+2192), and a bold sentence followed by plain text.
 */

/** Bold part of the owner cell: the quoted sentence. */
export const OWNER_CELL_BOLD = '15\u201318 Nov follow\u2011up: "I\'d rather be direct"';

/** Plain part of the owner cell, including the leading space and the proof line. */
export const OWNER_CELL_REST = ' + one proof line (doc accuracy 60%\u219295\u2013100%, months\u2192days)';

/** The full first cell, bold and plain together. */
export const OWNER_CELL = OWNER_CELL_BOLD + OWNER_CELL_REST;

/** Two-column reply table. The long cell is the one that painted across "Result". */
export const OWNER_TABLE = [
  '| What we sent | Result |',
  '| --- | --- |',
  `| **${OWNER_CELL_BOLD}**${OWNER_CELL_REST} | Sent |`,
  '| Short row | Ok |',
].join('\n');

const UNBROKEN_URL = 'https://example.com/docs/overflow/this-address-has-no-spaces-and-must-stay-inside-its-own-cell-or-its-own-scroller/index.html';
const UNBROKEN_PATH = '/Users/you/Library/Application Support/Example/sessions/overflow/this-file-name-has-no-break-and-must-not-cover-the-next-column.ts';

/** Every other kind of reply text the guard renders beside the owner table. */
export const OVERFLOW_REPLY = [
  '## Headings stay inside the column',
  '',
  '### A third-level heading with a long unbroken token ' + 'H'.repeat(48),
  '',
  'A paragraph with `inline-code-that-is-one-long-token-without-spaces-so-it-must-wrap-or-scroll-inside-the-reply` and a normal sentence after it.',
  '',
  `A bare address ${UNBROKEN_URL} sits in the sentence and must not widen the page.`,
  '',
  `> A quote that carries a path ${UNBROKEN_PATH} and keeps going so the quote stays in the column.`,
  '',
  '- A list item with a long line that should wrap at the column edge rather than run under the next block',
  `- A list item that is only ${UNBROKEN_URL}`,
  '  - A nested item, still inside the column',
  '',
  'The sum reads \u2211i = n(n+1)/2, and this formula line stays with the paragraph: 60%\u219295\u2013100% over months\u2192days.',
  '',
  '| Kind | Sample |',
  '| --- | --- |',
  `| Unbroken URL | ${UNBROKEN_URL} |`,
  `| File path | \`${UNBROKEN_PATH}\` |`,
  `| Code in a cell | \`constVeryLongIdentifierThatMustWrapInsideTheCellAndNotTheNextOne = true\` |`,
  '| Emoji | \uD83C\uDF89\uD83D\uDE80\u2728 a celebration line that still has to wrap before the next column |',
  '| Hindi | \u0928\u092E\u0938\u094D\u0924\u0947 \u0926\u0941\u0928\u093F\u092F\u093E \u092E\u0947\u0902 \u090F\u0915 \u0932\u092E\u094D\u092C\u0940 \u092A\u0902\u0915\u094D\u0924\u093F \u091C\u094B \u0905\u0917\u0932\u0947 \u0915\u0949\u0932\u092E \u092A\u0930 \u0928\u0939\u0940\u0902 \u091A\u0922\u093C\u0928\u0940 \u091A\u093E\u0939\u093F\u090F |',
  '| CJK | \u8FD9\u662F\u4E00\u6BB5\u5F88\u957F\u7684\u4E2D\u6587\uFF0C\u4E0D\u5E94\u8BE5\u753B\u5230\u4E0B\u4E00\u5217\u7684\u5B57\u4E0A\u9762\u53BB\uFF0C\u8868\u683C\u5FC5\u987B\u5728\u81EA\u5DF1\u7684\u683C\u5B50\u91CC\u6362\u884C\u3002 |',
  '| Arabic | \u0647\u0630\u0647 \u062C\u0645\u0644\u0629 \u0639\u0631\u0628\u064A\u0629 \u0637\u0648\u064A\u0644\u0629 \u064A\u062C\u0628 \u0623\u0646 \u062A\u0628\u0642\u0649 \u062F\u0627\u062E\u0644 \u0627\u0644\u062E\u0644\u064A\u0629 \u0648\u0644\u0627 \u062A\u063A\u0637\u064A \u0627\u0644\u0639\u0645\u0648\u062F \u0627\u0644\u062A\u0627\u0644\u064A. |',
  `| List in a cell | \u2022 first point about the follow-up \u2022 ${UNBROKEN_URL} |`,
  '',
  '| C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 | C9 | C10 | C11 | C12 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  `| ${UNBROKEN_URL} | two | three | four | five | six | seven | eight | nine | ten | eleven | twelve |`,
  '',
  '```',
  UNBROKEN_PATH,
  '```',
].join('\n');

/** Words that follow an inline link chip. Icons after the chip must not paint on these. */
export const LINK_CHIP_AFTER = 'and the words that follow the chip must stay readable even when the hover icons are showing.';

/** A wide picture, used when a reply image has no column cap. */
export const WIDE_IMAGE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="48"><rect width="1800" height="48" fill="#44403c"/><text x="16" y="30" fill="#e7e5e4" font-size="16">wide reply image</text></svg>',
);
