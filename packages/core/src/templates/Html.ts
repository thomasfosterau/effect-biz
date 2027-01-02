/**
 * HTML that is safe to put together: {@link html} escapes whatever it is
 * given that is not HTML already.
 *
 * See {@link html} for an example.
 *
 * @module
 */

import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";

/** A piece of HTML. */
export class Html extends Data.Class<{
  /** Its markup. */
  readonly markup: string;
}> {}

/** One thing that {@link html} can be given: text, which it escapes, a number or HTML. */
export type Piece = string | number | Html;

/** What {@link html} can be given: a piece, one that may be missing, or any number of either. */
export type Content = Piece | Option.Option<Piece> | ReadonlyArray<Content>;

/** Text with the characters that mean something in HTML escaped, for an element or a quoted attribute. */
export const escape = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const isList = (content: Content): content is ReadonlyArray<Content> => Array.isArray(content);

const isPiece = (content: Content): content is Piece =>
  Predicate.isString(content) || Predicate.isNumber(content) || content instanceof Html;

const mapPieces = (content: Content, change: (piece: Piece) => Piece): Content => {
  if (isPiece(content)) return change(content);
  return isList(content)
    ? Array.map(content, (each) => mapPieces(each, change))
    : Option.map(content, change);
};

const isolatePiece = (piece: Piece): Piece =>
  Predicate.isString(piece) ? new Html({ markup: `<bdi>${escape(piece)}</bdi>` }) : piece;

/**
 * The same content with each text in a `bdi`, so that text of one direction
 * keeps its order in a page of the other: an English address in an Arabic one.
 */
export const isolate = (content: Content): Content => mapPieces(content, isolatePiece);

const markupOfPiece = (piece: Piece): string =>
  piece instanceof Html ? piece.markup : escape(`${piece}`);

const markupOf = (content: Content): string => {
  if (isPiece(content)) return markupOfPiece(content);
  return isList(content)
    ? Array.join(Array.map(content, markupOf), "")
    : Option.match(content, { onNone: () => String.empty, onSome: markupOfPiece });
};

/**
 * HTML from a template literal. Text that it is given is escaped, so put an
 * attribute's value in quotes, and never put any in a `script` or a `style`.
 * `None` is nothing.
 *
 * @example
 * ```ts
 * import { Option } from "effect";
 * import { html } from "@thomasfosterau/effect-biz/templates/Html";
 *
 * const name = "Mugs & <Sons>";
 * const note = Option.map(Option.some("Fragile"), (text) => html`<em>${text}</em>`);
 * console.log(html`<p>${name} ${note}</p>`.markup); // "<p>Mugs &amp; &lt;Sons&gt; <em>Fragile</em></p>"
 * ```
 */
export const html = (parts: TemplateStringsArray, ...contents: ReadonlyArray<Content>): Html =>
  new Html({
    markup: Array.join(
      Array.map(parts, (part, index) =>
        index < contents.length ? part + markupOf(contents[index] ?? "") : part,
      ),
      "",
    ),
  });
