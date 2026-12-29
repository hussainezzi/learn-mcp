// Splits a policy document into passages: one numbered rule per passage, with the line it is on,
// so a search result is one rule an answer can cite ("Discount rules, line 7").

export interface Passage {
  line: number;    // the line number in the document, counting the title and blank lines
  content: string; // the rule's text, without its number
}

export interface PolicyDocument {
  title: string;       // from the first "# " heading
  passages: Passage[];
}

// A rule line: "3. New customers may get at most 10% off." -> the text after "3. ".
const RULE = /^\s*\d+[.)]\s+(.+?)\s*$/;
const TITLE = /^#\s+(.+?)\s*$/;

/** Reads the title and every numbered rule. Fails clearly if there is no title or no rule. */
export function splitPolicy(text: string): PolicyDocument {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const title = lines.map((l) => TITLE.exec(l)?.[1]).find(Boolean);
  if (!title) throw new Error('The document needs a title line starting with "# ".');
  const passages: Passage[] = [];
  lines.forEach((l, i) => {
    const match = RULE.exec(l);
    if (match) passages.push({ line: i + 1, content: match[1] }); // line numbers start at 1
  });
  if (passages.length === 0) throw new Error('The document has no numbered rules (lines like "1. ...").');
  return { title, passages };
}
