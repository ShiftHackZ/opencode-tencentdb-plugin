/** Keep imported provenance and metadata outside the editable rule body. */
export function ruleDocument(raw: string, sourcePath: string) {
  const marker = "<!-- ELLMSHA_V2_SOURCE_START -->";
  const endMarker = "<!-- ELLMSHA_V2_SOURCE_END -->";
  let metadataEnd = 0,
    metadataCount = 0;
  for (;;) {
    const metadata = raw
      .slice(metadataEnd)
      .match(
        /^\s*-----META-START-----\r?\n[\s\S]*?\r?\n-----META-END-----(?:\r?\n|$)/,
      );
    if (!metadata) break;
    metadataEnd += metadata[0].length;
    metadataCount++;
  }
  let start = raw.includes(marker)
    ? raw.indexOf(marker) + marker.length
    : metadataEnd;
  const end = raw.includes(endMarker) ? raw.lastIndexOf(endMarker) : raw.length;
  for (;;) {
    const metadata = raw
      .slice(start, end)
      .match(
        /^\s*(?:-----META-START-----\r?\n[\s\S]*?\r?\n-----META-END-----|---\r?\n[\s\S]*?\r?\n---)(?:\r?\n|$)/,
      );
    if (!metadata) break;
    start += metadata[0].length;
  }
  const inner = raw.slice(start, end).trim();
  const heading = inner.match(/^# ([^\r\n]+)(?:\r?\n|$)/);
  return {
    // Tencent regenerates its leading META block, retaining the original creation time.
    prefix: raw.slice(metadataEnd, start),
    suffix: raw.slice(end),
    hasNestedMetadata: metadataCount > 1,
    title:
      heading?.[1] ??
      raw.match(/^summary: (.+)$/m)?.[1] ??
      sourcePath.split("/").at(-1)?.replace(/\.md$/, "") ??
      "Standing rule",
    body: heading ? inner.slice(heading[0].length).trim() : inner,
  };
}
