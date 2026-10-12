# Auto-buy is confirm-always with a scoped standing authorization; never charge more than quoted

Shopping Agent purchases extend the system's explicit-action rule to money: the agent does the legwork (search, compare, substitute, cart) up to a mandatory one-tap confirmation, which is the money-side analog of accepting a diff, not a carve-out. The linked-account grant is standing but scoped — per-purchase ceiling and per-period cap, user-set and plan-bounded.

- Confirm the delta, not the total: the confirmation shows swaps/additions vs the requested need, unit prices, and the final total.
- Quotes expire: the confirmation is a time-boxed snapshot; a material total change aborts the purchase and re-quotes — never silently charge more than was shown.
- Workspace purchases may require a different confirmer (budget-holder / kitchen manager) — an approval chain, not only self-confirm.
- Duplicate suppression: consult Memory before drafting so stock-up runs don't re-buy recent purchases.
- Threshold auto-buy (auto-purchase of staples under a small cap with standing auth) is deliberately not decided — v1 freezes confirm-always and records it as an explicit future decision.
