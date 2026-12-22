# Beta 1.25 RC5 development audit

Paired replay against RC4 06a1479 on the same OCR boxes before user edits. Same normalized scoring as RC3. Development examples informed the rules. No blind validation, fresh OCR batch, adaptive memory or changes to BLC weights.

| Receipt-level metric | Real RC4 /60 | Real RC5 /60 | Synthetic RC4 /466 | Synthetic RC5 /466 |
|---|---:|---:|---:|---:|
| Ordered prices |54|55|373|373|
| Normalized names |54|54|309|309|
| Quantities |53|53|371|371|
| Subtotal |58|59|362|362|
| Tax |57|58|403|403|
| Tip |60|60|457|457|
| Charges and discounts |58|59|449|449|
| Total |58|58|449|449|
| All checks |48|51|263|263|
| Arithmetic mismatch |11|8|138|138|
| Incorrect without extra pending field or mismatch |0|0|9|0|
| Receipts with extra checks |30|28|320|329|
| Correct with extra checks |18|19|126|126|
| Extra cards across all receipts |82|82|1473|1422|
| Extra cards on receipts correct in both versions |37|33|317|260|

Every prior receipt-level pass was preserved on each scored metric. Actual false positives require manual adjudication. The last row compares the same 48 real and 263 synthetic receipts. A correct receipt can still warrant review. The grouping counts one card per item and excludes the paid total, before any final joint confirmation.

Three recovered real bills still require verification. One had department subtotals and state tax, one showed a noisy service fee sign with independent rate and tax evidence, and one printed tax-inclusive line values next to unit prices. Nonzero tips matched on 2/2 and fees on 8/8, both small samples.

The nine synthetic differences are now flagged, not corrected. Four involve ambiguous names and five compare a printed net subtotal with a gross reference. The printed value stays intact. The silence metric only tests whether an additional check or a mismatch exists. It cannot guarantee that a user will spot every error.

Name-only joins keep existing quantity evidence and a required layout check. Absent optional subtotals on reconciled scans and a tax amount with independent adjacent label evidence can avoid redundant prompts. Nine real and 203 synthetic receipts still fail at least one check. Draft only.
