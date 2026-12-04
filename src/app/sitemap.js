import { SHAKA_ERRORS } from "@/lib/errors/shakaErrors.js";
import { SITE_URL } from "@/lib/site.js";

export default function sitemap() {
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/learn`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${SITE_URL}/errors`, changeFrequency: "monthly", priority: 0.8 },
    ...SHAKA_ERRORS.map((e) => ({ url: `${SITE_URL}/errors/${e.code}`, changeFrequency: "monthly", priority: 0.6 })),
  ];
}
