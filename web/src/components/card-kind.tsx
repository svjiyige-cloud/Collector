import { Bot, CodeXml, Image, Link2, ListChecks, Mic, Feather, Paperclip } from "lucide-react";
import { useT } from "@/i18n";

const kinds = {
  agent: Bot, code: CodeXml, image: Image, link: Link2, tasks: ListChecks,
  voice: Mic, file: Paperclip, note: Feather,
};

export function CardKind({ kind, title }: { kind: keyof typeof kinds; title?: string }) {
  const { t } = useT();
  const Icon = kinds[kind];
  return (
    <div className="card-kind" data-kind={kind} title={title}>
      <Icon size={17} strokeWidth={1.65} aria-hidden />
      {t(`workspace.${kind}`)}
    </div>
  );
}
