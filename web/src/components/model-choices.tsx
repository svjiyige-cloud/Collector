import { fmtModelMult, LEARN_MODEL_DEFAULT, type LEARN_MODELS } from "@/lib/learn-models";
import { BrandLogo } from "./brand-logo";

export function ModelChoices({ models, value, onChange }: {
  models: typeof LEARN_MODELS;
  value: string;
  onChange: (id: string) => void;
}) {
  const selected = models.some(([id]) => id === value) ? value : LEARN_MODEL_DEFAULT;
  return (
    <div className="model-choices">
      {models.map(([id, label, input, output]) => {
        const rate = fmtModelMult(input, output);
        return (
          <button key={id} type="button" aria-pressed={id === selected} onClick={() => onChange(id)}>
            <BrandLogo id={id} className="provider-mark" />
            <span>{label}</span>
            {rate && <small>{rate}</small>}
          </button>
        );
      })}
    </div>
  );
}
