/** OOXML presentations, including slide shows and templates. */
export function isOoxmlPresentation(path: string): boolean {
  return /\.(?:ppt[xm]|pps[xm]|pot[xm])$/i.test(path);
}
