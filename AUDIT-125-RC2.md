# Beta 1.25 RC2 — matched development audit

Compared with 646dfac (first RC). Both builds used the same stored OCR boxes and retry evidence, the same worker, BLC weights and parser. Node replay uses DOM stand-ins and checks initial import before accepting any proposals. Counts include every input. No blind or validation receipts were used. This is a development comparison, not an independent measurement of OCR or deployment quality.

| Exact per-receipt check | Real before / 60 | Real after / 60 | Synthetic before / 466 | Synthetic after / 466 |
|---|---:|---:|---:|---:|
| Ordered positive line prices |54|54|373|373|
| Ordered names, lowercase ASCII letters only |52|52|227|241|
| Ordered quantities |49|51|371|371|
| Subtotal including expected absence |58|58|362|362|
| Tax |56|57|403|403|
| Tip including zeros |59|59|457|457|
| Sorted fixed fee and discount amounts including empty |57|58|449|449|
| Printed total |58|58|449|449|
| All above and no pending format choice |41|45|189|200|
| Arithmetic mismatch |14|12|138|138|
| Any pending field beyond paid total |29|30|313|315|
| Review cards excluding paid total and mismatch |74|78|1356|1378|
| Incorrect with neither additional pending field nor mismatch |0|0|16|14|

No previously passing receipt or individual section failed after the change. No previously pending field disappeared. Cards group price and quantity per item. Pending checks can be intentional safeguards. Among 8 real receipts with charges or discounts, 6 → 7 had exact amounts. Nonzero tips remained 1/2. Literal item names improved from 47 to 49 real receipts.

All inferred changes still require review. Four more correct real receipts also had extra checks (11 → 15). The 14 synthetic misses require investigation. This audit does not measure final export or whether a user would approve an incorrect result. Keep the draft unpublished pending review.
