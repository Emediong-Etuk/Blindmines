/** Run `fn` on the next macrotask (outside the effect body); returns a cleanup that cancels it. */
export function defer(fn: () => void): () => void {
  const t = setTimeout(fn, 0);
  return () => clearTimeout(t);
}
