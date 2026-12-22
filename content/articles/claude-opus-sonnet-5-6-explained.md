---
title: "Claude Opus 5.6 and Sonnet 5.6 explained: features, pricing and free access"
scheduled: ""
excerpt: "Anthropic launched Claude Opus 5.6 and Sonnet 5.6 on December 21 at unchanged API prices, making Sonnet 5.6 the new free-plan default while adding stricter biology, cybersecurity and pretraining safeguards."
category: explainers
storyType: explainer
date: "2026-12-22T20:05:00.000Z"
updated: ""
updateNote: ""
corrections: []
author: Maira Maqsood
image: /uploads/claude-opus-sonnet-5-6-explained.jpg
imageAlt: "Anthropic CEO Dario Amodei speaking at TechCrunch Disrupt 2023. Photo: TechCrunch / Wikimedia Commons (CC BY 2.0)"
featured: false
breaking: false
tags:
  - Anthropic
  - Artificial Intelligence
  - AI Safety
  - Explainers
primarySources:
  - "https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6"
  - "https://www.aa.com.tr/en/world/anthropic-unveils-2-new-claude-ai-models-after-delay-over-bioweapon-risks/4166668"
  - "https://thenextweb.com/news/claude-opus-5-6-sonnet-5-6-anthropic-launch-safeguards"
  - "https://www.resultsense.com/news/2026-12-22-claude-opus-5-6-sonnet-5-6-launch/"
signal:
  whatHappened: "Anthropic released Claude Opus 5.6 and Claude Sonnet 5.6 on December 21 at the same per-token API prices as the 5.5 models, while making Sonnet 5.6 the new default for free Claude users."
  whyItMatters: "Anthropic delayed Opus 5.6 to tighten safeguards against biological and chemical weapons risks, introducing automated request filters and model redirects that have also sparked debate among developers."
  whatsNext: "Independent benchmarks and real-world developer feedback over the holiday period will test how the models hold up and how often the new safety filters interrupt routine technical work."
---
Claude Opus 5.6 and Sonnet 5.6 are Anthropic's new artificial intelligence models, [launched on December 21, 2026](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6). Free Claude users now receive Sonnet 5.6 by default, while flagship model Opus 5.6 requires a paid plan or API access.

## What has improved?

Anthropic says [Opus 5.6 is significantly stronger than Opus 5.5](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) at reading dense charts and documents, front-end web design, simulations and spatial or 3D modelling, while checking its own work more carefully.

[Sonnet 5.6 is built for everyday tasks](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6). Anthropic says it is more reliable on high-volume, repetitive workflows such as triaging inboxes and working through spreadsheets, and that early testers reported clearer answers.

## How good are they at coding?

On FrontierCode 2.0, an agentic coding benchmark, [Anthropic reports](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) scores of 57.6% for Opus 5.6 and 52.1% for Sonnet 5.6. In its launch comparison, the company listed Google's Gemini 4 Neon at 46.2% and OpenAI's GPT-6.3 Astra at 44.1%. These figures are Anthropic's own reported test results and have not yet been broadly replicated by independent evaluators.

## Why was Opus 5.6 delayed?

Anthropic held back the public release of Opus 5.6 to [strengthen its biology protections](https://www.aa.com.tr/en/world/anthropic-unveils-2-new-claude-ai-models-after-delay-over-bioweapon-risks/4166668). In pre-release safety testing, the company found that without safeguards, Opus 5.6 could supply scarce technical expertise useful for developing biological or chemical weapons.

## What do the safeguards block?

Both models restrict high-risk requests in biology, cybersecurity and cryptography. In most flagged cases, the request is redirected to an earlier model and the user is notified.

Opus 5.6 also redirects work involving large language model (LLM) pretraining, the early stage of building a frontier AI model from scratch. Sonnet 5.6 does not carry that pretraining filter. Anthropic says everyday software development and routine machine learning work should not be affected.

However, Anthropic acknowledges that the automated filters can occasionally block legitimate requests, and the pretraining restriction has [drawn criticism from developers](https://thenextweb.com/news/claude-opus-5-6-sonnet-5-6-anthropic-launch-safeguards).

## How much do they cost?

[Claude Opus 5.6 costs $4](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) per million input tokens and $20 per million output tokens. Sonnet 5.6 costs $2 per million input tokens and $10 per million output tokens. These developer API prices are unchanged from the 5.5 generation. Tokens are the short chunks of text an AI model reads and generates.

## Who can use them?

Both models are available across all paid Claude plans as well as Amazon Web Services, Google Cloud and Microsoft Foundry. Sonnet 5.6 is the new default model on the free Claude tier.

Anthropic is also offering [up to double the standard usage limits](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) on eligible paid plans from December 21 through January 3 (ending at 5:00 AM PKT on January 4). The holiday boost applies automatically to eligible accounts and organisations created before 11:00 PM PKT on December 21.

The release follows [Anthropic's surge past a $2 trillion valuation](/article/anthropic-tops-2-trillion-valuation) ahead of its Nasdaq-100 debut, as rival labs continue rolling out new products including [OpenAI's Skydive real-time voice agent for Mac](/article/openai-skydive-launches-real-time-voice-controlled-ai-agent-for-mac-computers).

## What we know and what we do not know

**What is confirmed**

* Anthropic launched Claude Opus 5.6 and Sonnet 5.6 on December 21 at unchanged per-token API prices ($4/$20 for Opus, $2/$10 for Sonnet).
* Sonnet 5.6 is now the free-plan default, and eligible paid plans receive up to 2x holiday usage limits through January 3.
* Both models carry heightened safeguards covering biology, cybersecurity and cryptography, with Opus 5.6 adding an LLM pretraining filter.

**What is not yet clear**

* How Anthropic's self-reported coding and analysis benchmarks will hold up in wider independent testing.
* How frequently the automated safety filters will block legitimate technical or research work in everyday production use.
* Whether or when Anthropic might loosen its launch-day classifier thresholds.
