/**
 * The brand mark of an own-key provider (Settings > Models): the vendor's own
 * one-ink mark where the package has one that reads on both papers, the
 * shared server glyph for a Custom address. Decorative: the row's text names
 * the provider. A direct adapter added later (Anthropic, Google Gemini) adds
 * one entry here.
 */

import type { JSX, SVGProps } from "react";
import { Deepseek, Groq, LmStudio, Mistral, Ollama, Openai, Openrouter, Xai } from "@thesvg/react";
import type { OwnKeyProviderId } from "@shared/schemas/own-model-keys.js";
import { ProviderMark } from "../../components/common/ProviderMark.js";

type MarkProps = SVGProps<SVGSVGElement> & { readonly "data-vex-brand-mark"?: string };

const MARKS: Readonly<Record<Exclude<OwnKeyProviderId, "custom">, (props: MarkProps) => JSX.Element>> = {
  openrouter: (props) => <Openrouter variant="mono" {...props} />,
  openai: (props) => <Openai variant="light" {...props} />,
  deepseek: (props) => <Deepseek {...props} />,
  groq: (props) => <Groq {...props} />,
  mistral: (props) => <Mistral {...props} />,
  xai: (props) => <Xai {...props} />,
  ollama: (props) => <Ollama variant="mono" {...props} />,
  lmstudio: (props) => <LmStudio {...props} />,
};

export function OwnKeyMark({
  provider,
  size = 16,
}: {
  readonly provider: OwnKeyProviderId;
  readonly size?: number;
}): JSX.Element {
  if (provider === "custom") return <ProviderMark provider="openai-compatible" size={size} />;
  const Mark = MARKS[provider];
  return (
    <span className="vex-mdl-mark" data-vex-own-key-mark={provider}>
      <Mark width={size} height={size} aria-hidden focusable={false} data-vex-brand-mark={provider} />
    </span>
  );
}
