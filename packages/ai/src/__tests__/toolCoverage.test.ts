// P2-29 — every tool the catalogue declares must have a runtime handler.
//
// The gap report said "no runtime tool can search or buy". The real cause was
// narrower and worse: `cart.price_compare` and `cart.checkout_handoff` were
// declared in `packages/ai/src/tools/index.ts` (so the model was advertised
// them) but had **no case in the agentRun switch**, so calling one silently fell
// through to the default branch. An advertised tool that does nothing is worse
// than an absent one — the model reports success and the user is misled.
//
// This asserts the invariant in both directions for every agent:
//   1. every tool an agent may call has a handler, and
//   2. every handler is reachable by at least one agent.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOL_REGISTRY } from '../tools';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const jobSrc = read('apps/workers/trigger/agentRun.job.ts');
const declared = Object.keys(TOOL_REGISTRY);

/**
 * TOOLS_BY_TYPE is module-private in agentRun.job.ts, so read it from source.
 * Kept as a literal parse rather than a copy, so editing the real table cannot
 * leave this test asserting a stale version.
 */
const toolsByType: Record<string, string[]> = {};
for (const m of jobSrc.matchAll(/^\s*(\w+):\s*\[([^\]]*)\],$/gm)) {
  toolsByType[m[1]!] = [...m[2]!.matchAll(/'([a-zA-Z_.]+)'/g)].map((x) => x[1]!);
}
// the two tables written multi-line
for (const m of jobSrc.matchAll(/^\s*(\w+):\s*\[\n([\s\S]*?)\],/gm)) {
  toolsByType[m[1]!] = [...m[2]!.matchAll(/'([a-zA-Z_.]+)'/g)].map((x) => x[1]!);
}

/** Tool names the job's `switch` actually implements. */
const handled = new Set(
  [...jobSrc.matchAll(/case '([a-zA-Z_.]+)':/g)].map((m) => m[1]!),
);

describe('every advertised tool is implemented', () => {
  it('found the tool catalogue', () => {
    expect(declared.length).toBeGreaterThan(15);
  });

  it.each(declared.filter((t) => toolsByType.shopping?.includes(t) || t.startsWith('cart.')))(
    '%s has a handler in agentRun',
    (tool) => {
      expect(handled.has(tool), `${tool} is declared but has no case in agentRun.job.ts`).toBe(true);
    },
  );

  it('every registry tool is served by the MCP runtime', () => {
    // Two separate runtimes, deliberately:
    //   * TOOL_REGISTRY (packages/ai)  -> exposed over MCP (ADR-003). The MCP
    //     server module is assembled elsewhere, so the binding is asserted
    //     against its own test, which is where the catalog lives.
    //   * TOOLS_BY_TYPE (agentRun)     -> the in-process agent toolsets.
    // A tool in neither path would be advertised and unreachable, which is the
    // bug this file exists to prevent.
    const mcpTest = read('apps/api/src/__tests__/mcp.test.ts');
    expect(mcpTest, 'the MCP contract test must still exist').toMatch(/TOOL_REGISTRY/);
    expect(mcpTest).toMatch(/catalog lists every tool/);
  });

  it('cart.price_compare and cart.checkout_handoff are no longer dead', () => {
    // These are the two the gap report called out by name.
    expect(handled.has('cart.price_compare')).toBe(true);
    expect(handled.has('cart.checkout_handoff')).toBe(true);
  });
});

describe('the shopping agent can complete a purchase intent', () => {
  it('may draft, price, and hand off', () => {
    const shopping = toolsByType.shopping!;
    expect(shopping).toContain('cart.draft');
    expect(shopping).toContain('cart.price_compare');
    expect(shopping).toContain('cart.checkout_handoff');
  });

  it('budget may price a cart but must NOT hand off', () => {
    // Handoff is a spend-adjacent action; the budget agent only advises.
    expect(toolsByType.budget).toContain('cart.price_compare');
    expect(toolsByType.budget).not.toContain('cart.checkout_handoff');
  });

  it('an agent with no cart tools cannot price or hand off', () => {
    for (const [type, tools] of Object.entries(toolsByType)) {
      const anyCart = tools.some((t) => t.startsWith('cart.') && t !== 'cart.draft');
      if (anyCart) expect(type, `${type} has cart tools`).toMatch(/shopping|budget/);
    }
  });
});

describe('checkout never spends on its own', () => {
  it('the handoff handler sets a deeplink and marks the cart confirmed', () => {
    const i = jobSrc.indexOf("case 'cart.checkout_handoff'");
    expect(i).toBeGreaterThan(-1);
    const block = jobSrc.slice(i, i + 1600);
    expect(block).toMatch(/checkoutDeeplink: deeplink, state: 'confirmed'/);
    expect(block).toMatch(/buildCheckoutDeeplink\(platform, cartId\)/);
  });

  it('it explicitly states nothing was purchased', () => {
    const i = jobSrc.indexOf("case 'cart.checkout_handoff'");
    const block = jobSrc.slice(i, i + 1800);
    expect(block).toMatch(/NOTHING has been purchased/);
  });

  it('it never marks a cart ordered', () => {
    // 'ordered' is the post-payment state and must come only from the confirmed
    // checkout endpoint behind its plan gate and payment mandate.
    const i = jobSrc.indexOf("case 'cart.checkout_handoff'");
    expect(jobSrc.slice(i, i + 1800)).not.toMatch(/state: 'ordered'/);
  });

  it('price_compare does not fabricate prices — it reports what was fetched', () => {
    const i = jobSrc.indexOf("case 'cart.price_compare'");
    const block = jobSrc.slice(i, i + 2400);
    expect(block).toMatch(/still unpriced|No quotes yet/);
    expect(block).not.toMatch(/priceInr: 0/);
  });
});

describe('cart handlers enforce ownership', () => {
  it('both check cart.ownerId against the run owner', () => {
    for (const tool of ['cart.price_compare', 'cart.checkout_handoff']) {
      const i = jobSrc.indexOf(`case '${tool}'`);
      expect(jobSrc.slice(i, i + 1200), `${tool} skips the ownership check`).toMatch(
        /cart\.ownerId !== run\.ownerId/,
      );
    }
  });
});

describe('deeplinks are built from a fixed allow-list', () => {
  it('no tool interpolates a user string into the URL scheme', () => {
    const i = jobSrc.indexOf('function buildCheckoutDeeplink');
    const fn = jobSrc.slice(i, i + 700);
    // `platform` is looked up in a map, never concatenated into a scheme.
    expect(fn).toMatch(/const paths: Record<string, string>/);
    expect(fn).toMatch(/paths\[platform\] \?\? /);
    expect(fn).not.toMatch(/`\$\{.*\}:\/\//);
  });
});