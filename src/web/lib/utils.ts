import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// tailwind-merge must know our theme's names, or it reads `text-body-sm` as a colour and drops it beside `text-muted`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["display-xl", "display-lg", "headline-md", "headline-sm", "number-xl", "number-lg", "number-md", "body-lg", "body-md", "body-sm", "table", "label-caps", "button", "mono-sm", "hand-lg", "hand-md", "hand-sm", "hindi-md", "tamil-md"],
      font: ["display", "headline", "number", "body", "table", "label", "button", "mono", "hand", "hindi", "tamil"],
      shadow: ["hard", "hard-lg", "paper"],
      radius: ["phone"],
      animate: ["live", "flash"],
    },
  },
});

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
