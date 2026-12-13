/**
 * DISPLAY-ONLY trim of the routing prefix: `deepseek/deepseek-v4-pro` reads
 * as `deepseek-v4-pro` (owner QA round 3 follow-up). Only the FIRST segment
 * is cut - an id with no `/` passes through, and a variant suffix (`:free`)
 * survives. The FULL id stays the source of truth everywhere else: the
 * accessible name, the tooltip, the settings screen, and every request path.
 */
export function modelDisplayName(modelId: string): string {
  const slash = modelId.indexOf("/");
  return slash > 0 && slash < modelId.length - 1
    ? modelId.slice(slash + 1)
    : modelId;
}

/**
 * DISPLAY-ONLY short name for the Lighter desk's narrow model chip (owner
 * decision, 2026-12-13): the catalogue's display name without its "Maker: "
 * lead, which the maker's mark beside it already says, so "DeepSeek:
 * DeepSeek V4.1 Flash" reads "DeepSeek V4.1 Flash". Only a lead of at most
 * three words before ": " is cut, and only when words follow it; then the
 * routing prefix goes as `modelDisplayName` cuts it, so an id-like name
 * ("openai/gpt-5.2") reads "gpt-5.2". The full id stays the source of truth
 * everywhere else: the key's accessible name, its tooltip and every request.
 */
export function modelShortName(name: string): string {
  const lead = /^([^:/]{1,40}):\s+(\S.*)$/.exec(name);
  const maker = lead?.[1]?.trim() ?? "";
  const rest = lead?.[2] ?? "";
  const cut = maker.length > 0 && rest.length > 0 && maker.split(/\s+/).length <= 3 ? rest : name;
  return modelDisplayName(cut);
}
