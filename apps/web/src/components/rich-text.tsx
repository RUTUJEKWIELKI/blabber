import { Link } from "@tanstack/react-router";

import { tokenizePostText } from "@/lib/post-text";

const linkClass =
  "font-medium break-words text-primary underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function RichText({ content }: { content: string }) {
  return (
    <>
      {tokenizePostText(content).map((token, index) => {
        if (token.kind === "url") {
          return (
            <a key={index} href={token.href} target="_blank" rel="noreferrer noopener" className={`${linkClass} break-all`}>
              {token.value}
            </a>
          );
        }
        if (token.kind === "hashtag") {
          return (
            <Link key={index} to="/search" search={{ q: `#${token.tag}` }} className={linkClass}>
              {token.value}
            </Link>
          );
        }
        if (token.kind === "mention") {
          return (
            <Link
              key={index}
              to="/users/by-username/$username"
              params={{ username: token.username }}
              className={linkClass}
            >
              {token.value}
            </Link>
          );
        }
        return <span key={index}>{token.value}</span>;
      })}
    </>
  );
}
