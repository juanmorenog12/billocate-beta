# Beta 1.25 RC6 development audit

Compared with RC5 (5bde701), using identical cached OCR layouts in a local Node replay of the parser, BLC and review logic. No retraining or persistent learning. No blind-set claims. Private inputs and predictions excluded.

RC6 checks column alignment and financial labels against printed arithmetic. Subtotal and tax prefills require matching line prices and total and remain subject to review. Product changes require approval. Paid total verification stays mandatory.

| Metric | Real development RC5 / RC6 (60) | Synthetic RC5 / RC6 (466) |
|---|---:|---:|
| Complete before user action | 51 / 51 | 263 / 263 |
| Ordered positive prices | 55 / 55 | 373 / 373 |
| Quantities | 53 / 53 | 371 / 371 |
| Normalized names | 54 / 54 | 309 / 309 |
| Subtotal | 59 / 59 | 362 / 366 |
| Tax | 58 / 58 | 403 / 406 |
| Total | 58 / 58 | 449 / 449 |
| Tip | 60 / 60 | 457 / 457 |
| Fees | 59 / 59 | 449 / 449 |
| Arithmetic mismatches | 8 / 8 | 138 / 134 |
| Receipts with additional checks | 28 / 28 | 329 / 329 |
| Complete with additional checks | 19 / 19 | 126 / 126 |
| Additional review cards | 82 / 82 | 1422 / 1425 |
| Incomplete without extra check or mismatch | 0 / 0 | 0 / 0 |

Complete requires all item and summary checks and no unresolved format choice. Additional checks exclude mandatory paid total. A check on a correct result may still be justified by uncertain evidence.

## Optional proposals

Real proposals stayed at six. Correct price sequences stayed at six, correct summaries rose from five to six, and fully matching proposals rose from one to two. Synthetic proposals rose from 57 to 73, with all ordered prices correct in both versions. Matching summaries rose from 48 to 67 and fully matching proposals from five to nine. No assumption of user acceptance. Quantity and name recovery remain limited. No reduction in overall extra review burden. Keep as draft.
