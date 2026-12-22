# Beta 1.25 RC4 Smart Review audit

RC3 f15e212 vs RC4 on paired development replays. Stored OCR boxes, unchanged parser, BLC weights and field gates. No blind data or new OCR batch.

| Measure | Real (60) | Synthetic (466) |
|---|---:|---:|
| Fully correct in each version |48|263|
| Incorrect without additional alert or mismatch, both |0|9|
| Receipts with additional checks, both |30|320|
| Correct with additional checks, both |18|126|
| Extra cards by RC3 field grouping, both |82|1473|
| Changed financial snapshots or initial pending keys |0|0|
| Immediately eligible for joint confirmation |2|18|
| Eligible after simulated field confirmations, including immediate |12|126|
| Eligible and fully correct |12|99|

A simulation marks individual pending fields confirmed without editing, leaving the receipt review and paid total until last. Each eligible receipt saves one button press. Actual savings depend on corrections and order of review. This does not measure human completion time or establish a reduction in false alerts. A matching total can coexist with incorrect items, including 27 eligible synthetic examples. The combined action displays the review reason, item and charge summary and total, and requires explicit confirmation. No automatic approval. Other paths keep independent controls.

Draft only. Further work remains on silent errors and avoidable alerts.
