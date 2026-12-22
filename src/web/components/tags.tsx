// UI §6 tags: phase, language, alert, category, and the amber "Replayed" chip (UI §8.8). Brand names keep their case.
import type { Lang } from "../../core/lang";
import { DISPLAY_LABEL, type Display } from "../../core/view";
import { Badge } from "./ui/badge";

const PHASE_TONE = { needs_person: "red", new: "sky", waiting: "butter", booked: "mint", returned: "purple", stopped: "sunken", closed: "sunken" } as const;
export const PhaseTag = ({ phase }: { phase: Display }) => <Badge tone={PHASE_TONE[phase]}>{DISPLAY_LABEL[phase]}</Badge>;

export const LangTag = ({ lang }: { lang: Lang }) => <Badge tone="sky">{lang}</Badge>;

export const AlertTag = ({ kind }: { kind: "late30" | "open2h" }) =>
  kind === "late30" ? (
    <Badge tone="red" case="keep" className="font-semibold">
      Not contacted in 30 min
    </Badge>
  ) : (
    <Badge tone="butter" case="keep" className="font-semibold">
      Unresolved 2 h
    </Badge>
  );

// Brands, sources and other names: whatever case they come in.
export const CategoryTag = ({ children }: { children: string }) => (
  <Badge tone="sunken" case="keep" className="font-semibold">
    {children}
  </Badge>
);

export const ReplayedChip = () => (
  <Badge tone="replayed" title="The TMS replayed the first result for the same key: one write, not two">
    Replayed
  </Badge>
);
