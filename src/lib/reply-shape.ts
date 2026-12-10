/**
 * Every reply in one shape (10 Dec: "what the fuck is this bunch of messy text"): a short line, then a list if
 * there is one, then what changed, then ONE question, in bold, last, with its likely answers as buttons.
 *
 * The model writes the parts; this puts them in order. The question is its last line "? Question [answer]
 * [answer]" (the answers become buttons), or, failing that, the last sentence that asks something, wherever the
 * model left it (04:50: "…Do you want the 3 stories as the third, or something else?" sat mid-paragraph, above
 * three receipt lines). Pure: tested without Telegram.
 */
export type Shaped = {
  /** The reply as it is sent: its body, then the question in bold. */
  markdown: string;
  /** The body alone, without the question. */
  body: string;
  question?: { text: string; options: string[] };
};

const LIST_OR_TABLE = /^\s*([-*+]\s|\d+[.)]\s|\||#{1,6}\s|>)/;
/** A receipt Tony adds under the words ("✓ …", "💾 Saved …"): never the question, even when a title ends in "?". */
const RECEIPT = /^\s*(✓|☑|✅|💾|📝|🗑|🗓|🏁|⚠️|🔗|↪️|📥|🌙|⏰|📅|🖼|🎯|⭐)/u;
/** "[answer]" groups at the end of the question line; a markdown link "[title](url)" is not one. */
const OPTION = /\[([^[\]\n]{1,48})\](?!\()/g;
const PROTOCOL = /^\s*(?:\*\*|_)?\?\s+(.+?)(?:\*\*|_)?\s*$/;

const clean = (text: string) => text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim();

/** The question line he is asked, and its answers, from "? Question [a] [b]". */
function fromProtocol(line: string): { text: string; options: string[] } | undefined {
  const match = PROTOCOL.exec(line);
  if (!match) return undefined;
  const options = [...match[1].matchAll(OPTION)].map((found) => clean(found[1])).filter(Boolean);
  const text = clean(match[1].replace(OPTION, " "));
  if (!text) return undefined;
  return { text, options: [...new Set(options)].slice(0, 4) };
}

export function shapeReply(markdown: string): Shaped {
  const lines = markdown.replace(/\r/g, "").split("\n");
  let question: { text: string; options: string[] } | undefined;

  // 1. The model's own question line.
  for (let index = lines.length - 1; index >= 0; index--) {
    const asked = fromProtocol(lines[index]);
    if (!asked) continue;
    question = asked;
    lines.splice(index, 1);
    break;
  }

  // 2. Otherwise: the last sentence that asks something and ends its line, outside lists and tables.
  if (!question) {
    let fenced = false;
    const candidates: number[] = [];
    lines.forEach((line, index) => {
      if (/^\s*```/.test(line)) fenced = !fenced;
      if (!fenced && !LIST_OR_TABLE.test(line) && !RECEIPT.test(line) && /\?\**\s*$/.test(line)) candidates.push(index);
    });
    const index = candidates.pop();
    if (index !== undefined) {
      const line = lines[index].trim();
      const sentences = line.match(/[^.!?]+(?:[.!?]+|$)\s*/g) ?? [line];
      const last = sentences[sentences.length - 1].trim();
      const before = sentences.slice(0, -1).join("").trim();
      question = { text: clean(last), options: [] };
      lines.splice(index, 1, ...(before ? [before] : []));
    }
  }

  const body = lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const ask = question ? `**${question.text}**` : "";
  return { markdown: [body, ask].filter(Boolean).join("\n\n"), body, ...(question ? { question } : {}) };
}
