import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { draftOutline, postReferenceId } from "@/lib/creator-desk";
import { DraftOutline } from "./draft-outline";

describe("creator workspace", () => {
  it("uses the second occurrence when selecting a repeated thread part", () => {
    const source = "    this part\n\nthis part";
    const field = createRef<HTMLTextAreaElement>();
    render(<><textarea aria-label="Draft" defaultValue={source} ref={field}/>
      <DraftOutline source={source} mode="thread" parts={["this part","this part"]} field={field}/></>);
    fireEvent.click(screen.getByText(/Draft outline/));
    fireEvent.click(screen.getAllByRole("button")[1]!);
    expect(field.current).toHaveFocus();
    expect(field.current?.selectionStart).toBe(source.lastIndexOf("this part"));
    expect(field.current?.selectionEnd).toBe(source.length);
  });
  it("links article headings and falls back to actual paragraphs", () => {
    const article = "Intro\n# North\nbody\n## South";
    expect(draftOutline(article, [], "article").map(x => [x.title, article.slice(x.start,x.end)])).toEqual([["North","# North"],["South","## South"]]);
    expect(draftOutline("first\ncontinued\n\n  second", [], "article").map(x => x.title)).toEqual(["first","second"]);
  });
  it("accepts pasting a first-party post link or ID without accepting foreign origins", () => {
    const parse = (s:string) => postReferenceId(s, "https://selfhost.test");
    expect(parse("post_12")).toBe("post_12");
    expect(parse("/posts/post_12?view=detail")).toBe("post_12");
    expect(parse("https://www.incommon.rocks/posts/abc")).toBe("abc");
    expect(parse("https://selfhost.test/posts/abc")).toBe("abc");
    expect(parse("https://incommon.rocks.wrong.test/posts/abc")).toBeNull();
    expect(parse("https://u@incommon.rocks/posts/abc")).toBeNull();
    expect(parse("/posts/abc/more")).toBeNull();
  });
});
