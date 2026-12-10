/**
 * 10 Dec: every reply in one shape: a short line, a list if there is one, what changed, and one question, bold,
 * last, with its likely answers as buttons.
 */
import { describe, expect, it } from "vitest";
import { shapeReply } from "../src/lib/reply-shape";

describe("the reply's shape", () => {
  it("04:50: the question hidden mid-paragraph, above three receipts, goes last, in bold", () => {
    const reply = [
      "Nice, sir. I ticked the reel, so only the 3 stories are left on that task. Do you want the 3 stories as the third outcome, or something else?",
      "",
      "☑ **Upload reel to Instagram and 3 stories**: 1/2 parts done",
      "✓ Outcome added: **IELTS line graph study + 1 essay**",
    ].join("\n");
    const shaped = shapeReply(reply);
    expect(shaped.question).toEqual({ text: "Do you want the 3 stories as the third outcome, or something else?", options: [] });
    expect(shaped.markdown).toBe(
      [
        "Nice, sir. I ticked the reel, so only the 3 stories are left on that task.",
        "",
        "☑ **Upload reel to Instagram and 3 stories**: 1/2 parts done",
        "✓ Outcome added: **IELTS line graph study + 1 essay**",
        "",
        "**Do you want the 3 stories as the third outcome, or something else?**",
      ].join("\n"),
    );
  });

  it("the model's own question line: its answers become buttons, the line itself goes", () => {
    const shaped = shapeReply("Two outcomes set, sir.\n\n? Which is the third? [3 stories] [Speaking club research]");
    expect(shaped.question).toEqual({ text: "Which is the third?", options: ["3 stories", "Speaking club research"] });
    expect(shaped.markdown).toBe("Two outcomes set, sir.\n\n**Which is the third?**");
    expect(shaped.body).toBe("Two outcomes set, sir.");
  });

  it("at most four answers, each once; a link in the line is not an answer", () => {
    const shaped = shapeReply("? Read [the post](https://example.com/p) first? [Yes] [No] [Yes] [Later] [Skip] [Never]");
    expect(shaped.question?.options).toEqual(["Yes", "No", "Later", "Skip"]);
    expect(shaped.question?.text).toContain("[the post](https://example.com/p)");
  });

  it("a reply with no question is left as it is", () => {
    const reply = "Done, sir.\n\n- [ ] Call the bank\n- [ ] Post stories";
    expect(shapeReply(reply)).toEqual({ markdown: reply, body: reply });
  });

  it("a task in a list that ends with a question mark is not taken for the question", () => {
    const reply = "Your tasks:\n\n- [ ] Ask mum about Sunday?\n- [ ] Call the bank";
    expect(shapeReply(reply).question).toBeUndefined();
  });

  it("a receipt whose title ends in a question mark is not the question", () => {
    const reply = "Saved, sir.\n\n💾 Saved to your library: **How do I learn faster?**";
    expect(shapeReply(reply).question).toBeUndefined();
  });

  it("a line that is only the question moves last, in bold", () => {
    const shaped = shapeReply("Should I move it to Friday?\n\n✓ **Call the bank** → today, 15:00");
    expect(shaped.markdown).toBe("✓ **Call the bank** → today, 15:00\n\n**Should I move it to Friday?**");
  });
});
