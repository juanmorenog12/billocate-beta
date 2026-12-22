# Beta 1.25 RC7 review audit

Compared against b1ca93a with the same 60 development and 466 synthetic cached OCR layouts. Local Node replay checks parser, unchanged BLC, field states and grouping eligibility. No reserved images used. No changes to weights, OCR, or persistent learning.

| Initial review metric | Real RC6 / RC7 | Synthetic RC6 / RC7 |
|---|---:|---:|
| Complete before user action | 51 / 51 | 263 / 263 |
| Arithmetic mismatches | 8 / 8 | 134 / 134 |
| Bills with extra checks | 28 / 28 | 329 / 329 |
| Complete bills with extra checks | 19 / 19 | 126 / 126 |
| Extra review cards by grouping rules | 82 / 82 | 1425 / 1334 |
| Incomplete without extra checks or mismatch | 0 / 0 | 0 / 0 |

Financial snapshots and pending field keys were identical for all 526 pairs. Each pending product counts once. Exclude paid total. RC7 groups the pending positive printed subtotal and tax in 91 synthetic cases. Editing separates them. This is a 6.4% reduction in initial synthetic cards. No measured change in receipt accuracy or false alert rate. No timing or actual user click claims.

A separate constructed example with Extra Charge at 1.25 produced a BLC fee score near 0.67. RC6 had only the paid total pending. RC7 also asks about the item and leaves allocation intact. Coffee and Free Charge Latte remain clear. These are targeted regression cases. The warning does not automatically convert a product to a fee. Keep the draft open for independent validation.
