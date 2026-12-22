# Billocate

**Scan a receipt, split shared dishes and see what everyone owes.** Billocate is a free, bilingual bill splitter that works on your phone. Receipt photos stay on your device.

[Open Beta 1.24](https://juanmorenog12.github.io/billocate-beta/) · [Report a problem](https://github.com/juanmorenog12/billocate-beta/issues) · [Security and privacy](SECURITY.md)

## Meet BLC, the intelligence behind Smart Review

**BLC (Billocate Line Classifier)** is our on-device model for understanding what each line on a receipt means. The scanner reads the words and numbers. BLC looks at each line in context to distinguish what you ordered from taxes, tips, service fees, discounts, subtotals and payments.

**Why does that matter?** Imagine your receipt shows a $36.00 pasta dish followed by a $36.00 subtotal. Both amounts were read perfectly. If the subtotal lands in your item list, you could end up splitting the same $36.00 twice.

BLC gives Billocate a second opinion. When it’s confident that a line in your item list belongs somewhere else, Smart Review flags it. Open the receipt excerpt, compare it with the original and decide whether to keep or correct the entry. **BLC never removes an item or changes a price on its own.**

When printed subtotals and totals match to the cent and BLC sees no strong disagreement, Billocate can clear tilt warnings. It still flags uncertain digits or competing readings that assign prices differently. You confirm the paid total separately.

The model runs directly in your browser, even offline once the app is prepared. Your receipt stays on your device.

<img src="screenshots/import.png" width="270" alt="Billocate mobile receipt import with camera and gallery options"> <img src="screenshots/review.png" width="235" alt="Smart Review asking for a quantity check and paid total">

## From the receipt to each person's share

1. **Scan or type.** Photograph the receipt, crop or rotate it, or use overlapping photos for a long bill. You can also paste text or enter items manually.
2. **Review the reading.** Smart Review highlights uncertain amounts and quantities. Open a receipt excerpt to check the original.
3. **Assign the order.** Give each person their own items, share dishes with a group or split a line into individual units. Track what remains unassigned.
4. **Check the total.** Account for tax, tips, discounts and extra charges. Compare the result with the printed bill, then copy or share each person's breakdown.

For example, if a receipt lists tea at $6.00 followed by two units at $3.00 each, Billocate can offer to group those lines. You can then assign one tea to each of two people without counting the unit price twice.

## Made for the table

- Switch between English and Spanish or light and dark mode.
- Install the progressive web app from a supported browser. Prepare offline scanning while online before using it without a connection. Browsers can clear cached resources.
- Save a draft on this device if you want to finish later. Drafts include names, assignments and amounts. Photos and raw scan text are excluded. Avoid saving on shared devices.

## Technology and privacy

Billocate runs in the browser with HTML, CSS and JavaScript. It uses PP-OCRv6 Small with ONNX Runtime Web and WebAssembly, with Tesseract.js as a fallback. A service worker caches app resources.

No accounts, analytics or receipt uploads. GitHub Pages serves the app and [logs visitor IP addresses for security](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection). Open **Privacy, settings and help** in the app for storage controls, terms, licenses and feedback.

## Beta testing

Verify every split against the original receipt before sharing. A matching total can still hide an incorrect item. Billocate does not collect or transfer payments. Independent verification of the OCR bundle against the original PaddlePaddle archives remains pending.

To report a problem, include the browser, device, version and steps to reproduce it using fictional data. GitHub issues are public. Keep real receipts and personal details private.

To test locally, run `python -m http.server 8080` from the repository root and open [localhost](http://localhost:8080). With Node.js, Playwright and Chromium installed, run `node tests/beta121.cjs` for the offline review flow and `node tests/beta122.cjs` for receipt verification and ambiguity checks. Set `CHROMIUM_PATH` if using a separate Chromium executable.

[PP-OCR and ONNX licenses](vendor/ppocr/assets/licenses/) · [Tesseract licenses](vendor/ocr/)

## Beta 1.23 — receipt review

Improved receipt layout analysis and optional, explicitly confirmed alternative item lists and summary amounts. Low-resolution receipts may receive a second local OCR pass. Original imported amounts are not silently replaced by a proposal. Experimental development results are not a guarantee on unseen receipts.

## Beta 1.24 — review safeguards

Edits to suggested names and quantities survive a review redraw in the current session. Approval must be renewed after redraw. An explicitly proposed zero tax remains pending after acceptance.

## Beta 1.25 RC — unpublished candidate

Smart Review no longer treats a directly traced summary or fee on the next line as conflicting quantity evidence when the original item amount is unchanged and the receipt is reconciled and independently classified. Untraced, ambiguous and non-reconciled inputs retain the previous checks. The paid total remains independently pending; when it is the only remaining check, there is just one navigation action. No model weights or OCR algorithms changed.

Synthetic targeted comparison: 4/4 spurious quantity-conflict signals removed, 6/6 controls retained; this is a unit-level comparison, not a real-receipt accuracy claim. Run `node tests/beta125-quantity.cjs` in a full Git clone to compare with the pinned Beta 1.24 commit. Full browser and blind-set validation must be reported separately before release. Do not merge or deploy until approved.
