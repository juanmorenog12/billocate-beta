# Beta 1.25 RC3 development audit

Compared to RC2 (25bdfed) using paired local replay of stored OCR boxes, before manual edits or alternative selections. The development inputs informed these rules. This is neither a blind evaluation nor a fresh camera or OCR run. BLC weights unchanged.

| Receipt-level check | Real RC2 /60 | Real RC3 /60 | Synthetic RC2 /466 | Synthetic RC3 /466 |
|---|---:|---:|---:|---:|
| Ordered positive prices |54|54|373|373|
| Normalized names |52|54|241|309|
| Quantities |51|53|371|371|
| Subtotal |58|58|362|362|
| Tax |57|57|403|403|
| Fixed charges and discounts |58|58|449|449|
| Tip |59|60|457|457|
| Total |58|58|449|449|
| All checks and no format choice |45|48|200|263|
| Arithmetic mismatch |12|11|138|138|
| Incorrect without extra pending field or mismatch |0|0|14|9|
| Receipts with additional checks |30|30|315|320|
| Correct with additional checks |15|18|63|126|
| Extra cards, grouping quantity and price per item |78|82|1378|1473|

Names use normalized letters and fees compare sorted amounts. Real nonzero tips improved from 1/2 to 2/2. Real receipts with charges or discounts stayed at 7/8. No receipt-level pass became a failure on any scored dimension, and no prior pending key disappeared. This does not rule out errors on individual lines.

The inference rules require user review. Extra cards increased, so reducing review burden remains open. Ambiguous discounts and modifiers remain unresolved. Synthetic silent errors remain a release risk. Keep in draft.
