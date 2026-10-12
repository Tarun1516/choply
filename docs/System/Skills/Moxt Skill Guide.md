# Moxt Skill Guide

## Getting More Skills

There are three ways to extend your AI's capabilities:

**1. Tell momo what you need — let it create one for you**
Just describe the workflow you want, and momo will generate a custom Skill:

```
momo, create a Skill for me: every time I paste a competitor description,
automatically output a competitor analysis card in a fixed format
```

**2. Find an open-source Skill and have momo install it**
Find a Skill you like on [Clawhub](https://clawhub.ai/) or GitHub, then send the link to momo:

```
momo, install this Skill for me: https://github.com/xxx/yyy
```

**3. Write one yourself**
Create a new folder under `personal/System/Skills/` or `team/System/Skills/`, add a `SKILL.md` file, and describe the execution logic in plain language.

***

## Pre-installed Skills

These 7 Skills are hand-picked from the [Clawhub](https://clawhub.ai/) open-source community — high-quality examples covering research, writing, marketing, finance, and content extraction. Type `/skill-name` in the chat to invoke them.

| Skill                       | One-line description                                                       | How to invoke                  |
| --------------------------- | -------------------------------------------------------------------------- | ------------------------------ |
| deep-research-pro           | Multi-source deep web research with cited reports                          | `/deep-research-pro`           |
| humanizer                   | Removes AI writing patterns to make text sound more human                  | `/humanizer`                   |
| marketing-mode              | Complete strategy knowledge base across 23 marketing domains               | `/marketing-mode`              |
| news-summary                | Fetches and summarizes top stories from BBC, Reuters, Al Jazeera, and more | `/news-summary`                |
| openclaw-youtube-transcript | Extract subtitles / transcripts from YouTube videos                        | `/openclaw-youtube-transcript` |
| summarize                   | One-click summaries of web pages, PDFs, audio, or YouTube links            | `/summarize`                   |
| yahoo-finance               | Query stock prices, financials, and analyst ratings — no API key needed    | `/yahoo-finance`               |

***

## Pre-installed Skills — Detailed Guide

### 🔬 deep-research-pro — Deep Research

**Best for:** Researching a topic when you need multiple sources, citations, and credible conclusions.

**How it works:**

1. Breaks the research topic into 3–5 sub-questions
2. Searches each sub-question with different keywords, targeting 15–30 independent sources
3. Reads key pages in full
4. Synthesizes a structured report with citations

**Example prompt:**

```
/deep-research-pro Do a deep research on "the state of AI Agent adoption in enterprise software"
with the goal of informing an investment decision
```

**Note:** It will ask 1–2 clarifying questions upfront (research goal, desired depth). You can say "just go with the defaults" to skip.

***

### ✍️ humanizer — Remove AI Writing Patterns

**Best for:** Polishing AI-generated text to sound more natural, or checking if your own writing has an AI feel.

**24 AI writing patterns it detects and fixes (selected examples):**

| Issue type             | Typical AI phrasing                     | Fixed version                          |
| ---------------------- | --------------------------------------- | -------------------------------------- |
| Significance inflation | "This marks a pivotal turning point"    | Deleted or replaced with a fact        |
| AI vocabulary stacking | delve / pivotal / landscape / testament | Replaced with everyday language        |
| Em dash overuse        | Lots of — in a sentence                 | Replaced with commas or restructured   |
| Negative parallelism   | "It's not just X — it's Y"              | Lead with the conclusion directly      |
| Rule of three          | "Efficient, intelligent, modern"        | Pick the single most important one     |
| Servile sign-off       | "I hope this was helpful!"              | Deleted                                |
| Opinionless writing    | Neutral listing with no judgment        | Add a real stance and specific details |

**Example prompt:**

```
/humanizer Polish this text so it doesn't sound AI-generated:
[paste text]
```

***

### 📈 marketing-mode — Marketing Strategy Mode

**Best for:** Developing marketing plans, writing copy, doing SEO, improving conversion, or planning paid ads.

**Once activated, AI takes on the role of a marketing strategist and draws on:**

* **140+ marketing tactics**: SEO, content, social, email, paid ads, affiliate, product-led growth…

* **70+ psychology models**: anchoring, loss aversion, social proof, scarcity, IKEA effect…

* **5-stage product launch framework**: Closed Beta → Alpha → Beta → Early Access → General Availability

* **Pricing strategy**: competitive analysis, value pricing, tiered plans, paid conversion optimization

* **CRO**: landing pages, sign-up flows, email sequences, A/B testing

**Example prompt:**

```
/marketing-mode I have a B2B SaaS product, $49/month, currently growing mostly through word of mouth.
I want to build a systematic growth engine on a limited budget — give me a 90-day marketing plan
```

***

### 📰 news-summary — News Digest

**Best for:** Getting a fast overview of today's most important global news, with text summaries.

**Sources:**

* BBC (World, Business, Technology)

* Reuters

* NPR (US perspective)

* Al Jazeera (Global South perspective)

**Output format:**

```
📰 Today's News [date]

🌍 World
- [headline 1]
- [headline 2]

💼 Business
- [headline 1]

💻 Technology
- [headline 1]
```

**Example prompt:**

```
/news-summary Give me today's news digest — focus on tech and business
```

***

### 🎬 openclaw-youtube-transcript — YouTube Transcript Extractor

**Best for:** Skipping the full video and going straight to the transcript; summarizing, analyzing, or quoting video content.

**Supports:** Manual captions + YouTube auto-generated captions, with optional language selection.

**Example prompt:**

```
/openclaw-youtube-transcript https://www.youtube.com/watch?v=xxxxx
Extract the transcript for this video, then summarize the key points
```

**Specifying a language:**

```
Extract the English captions from this video: https://...
```

***

### 🧾 summarize — Content Summarizer

**Best for:** Quickly digesting a web page, PDF, audio file, or YouTube link without reading every word.

**Supported input types:**

* Web URL

* Local PDF file

* Audio file

* YouTube link

**Example prompts:**

```
/summarize https://example.com/long-article — give me a 300-word summary
```

```
/summarize What are the core conclusions of this PDF report? @market-research-report.pdf
```

**Length control:** Specify `short` / `medium` / `long`, or give a word count directly.

***

### 💹 yahoo-finance — Stock & Financial Data

**Best for:** Checking stock prices, financial metrics, comparing multiple stocks, or getting analyst views — no API key required.

**Supported query types:**

| Query type             | Description                                | Example                                |
| ---------------------- | ------------------------------------------ | -------------------------------------- |
| Stock price            | Real-time quote                            | `What's the current price of AAPL?`    |
| Detailed quote         | Gain/loss, volume, etc.                    | `How's MSFT doing today?`              |
| Fundamentals           | P/E, EPS, profit margin, ROE               | `Show me NVDA's valuation metrics`     |
| Earnings               | Next earnings date, historical EPS         | `When is TSLA's next earnings?`        |
| Dividends              | Yield, ex-dividend date                    | `KO dividend info`                     |
| Analyst ratings        | Buy/hold/sell distribution, recent changes | `What do analysts think about AAPL?`   |
| Options chain          | Calls/puts, strike prices                  | `SPY options data`                     |
| Historical trend       | 1 day – 10 years                           | `GOOGL price trend over the past year` |
| Multi-stock comparison | Side-by-side key metrics                   | `Compare AAPL, MSFT, and GOOGL`        |

**Supported markets:** US equities, India NSE/BSE, crypto (BTC-USD), forex, ETFs

**Example prompts:**

```
/yahoo-finance Compare the fundamentals of NVIDIA, AMD, and Qualcomm
```

```
/yahoo-finance Show me BTC-USD's trend over the past 30 days
```

***

## Tips for Getting the Most Out of Skills

* **Not sure which Skill to use?** Just describe what you need — AI will automatically decide whether a Skill is needed.

* **Combining Skills works well:** For example, use `openclaw-youtube-transcript` to extract video captions, then pass the output to `humanizer` to polish it into a readable article.

* **Custom Skills:** If none of the above Skills fit your needs, create your own under `team/System/Skills/` — see the platform documentation for details.

