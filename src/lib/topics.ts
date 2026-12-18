import type { Article } from './types';
import { getAllArticles } from './articles';

export type TopicConfig = {
  slug: string;
  title: string;
  shortLabel: string;
  eyebrow: string;
  description: string;
  briefing: {
    whatHappened: string;
    whyItMatters: string;
    whatsNext: string;
    keyFacts: { label: string; value: string }[];
  };
  matches: (article: Article) => boolean;
};

const IRAN_HORMUZ_RE =
  /\b(iran|iranian|irans|hormuz|tehran|houthi|houthis|riyadh|opec|khor mor|qeshm|natanz|pickaxe|iron gate|pacific archer|raf fairford|ali al-salem|ali al salem|basra|al basrah)\b/i;

export const TOPICS: TopicConfig[] = [
  {
    slug: 'iran-war',
    title: 'Iran War & Hormuz Crisis',
    shortLabel: 'Iran War & Hormuz Crisis',
    eyebrow: 'Developing Focus · Live Timeline',
    description:
      'Complete chronological coverage of the US–Iran conflict, the Strait of Hormuz maritime blockade, Houthi strikes on Saudi Arabia, and the global shock to oil, shipping, and food prices.',
    briefing: {
      whatHappened:
        'What began as military strikes and a naval confrontation in the Persian Gulf has widened into a US maritime and land blockade of Iran ("Task Force Iron Gate"), sea-mine and drone attacks on tankers in the Strait of Hormuz, and Houthi missile and drone strikes on Riyadh and Saudi oil facilities.',
      whyItMatters:
        'Before the war, roughly a fifth of the world’s oil and liquefied natural gas passed through the Strait of Hormuz. Shipping disruptions, tanker cyberattacks, and OPEC+ quota disputes have kept crude prices volatile and pushed the World Bank to warn of a 10% rise in global food prices.',
      whatsNext:
        'Watch whether Qatari-mediated talks bridge the gap over Iran’s nuclear programme, whether Israel launches unilateral strikes during coalition talks, and how OPEC+ manages supply ahead of its March and June 2027 capacity deadlines.',
      keyFacts: [
        { label: 'Chokepoint at risk', value: 'Strait of Hormuz (~20% of global oil)' },
        { label: 'US operations', value: '3 carrier groups & Task Force Iron Gate' },
        { label: 'Regional fronts', value: 'Persian Gulf, Gulf of Oman, Riyadh, Iraq' },
        { label: 'Economic fallout', value: 'OPEC+ 2027 delay & +10% food price forecast' },
      ],
    },
    matches: (a: Article) => {
      if (a.category === 'sports') return false;
      const tagsText = (a.tags ?? []).join(' ');
      if (/\b(IranWar|StraitOfHormuz|Straitofhormuz|IronGate|OPECPlus|KhorMor)\b/i.test(tagsText)) {
        return true;
      }
      const hay = `${a.slug.replace(/-/g, ' ')} ${a.title} ${a.excerpt}`;
      // Exclude unrelated stories that only mention Iran in passing
      if (a.slug.includes('india-pakistan')) return false;
      return IRAN_HORMUZ_RE.test(hay);
    },
  },
];

export function getTopicBySlug(slug: string): TopicConfig | undefined {
  return TOPICS.find((t) => t.slug === slug);
}

export async function getArticlesByTopic(slug: string): Promise<Article[]> {
  const topic = getTopicBySlug(slug);
  if (!topic) return [];
  const all = await getAllArticles();
  return all.filter((a) => topic.matches(a));
}
