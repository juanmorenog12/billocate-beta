# Billocate

**Scan a receipt, split shared dishes and see what everyone owes.** Billocate is a free, bilingual bill splitter that works on your phone. Receipt photos stay on your device.

[Open Beta 1.21](https://juanmorenog12.github.io/billocate-beta/) · [Report a problem](https://github.com/juanmorenog12/billocate-beta/issues) · [Security and privacy](SECURITY.md)

<img src="screenshots/import.png" width="270" alt="Billocate mobile receipt import with camera and gallery options"> <img src="screenshots/review.png" width="235" alt="Smart Review asking for a quantity check and paid total">

## From the receipt to each person's share

1. **Scan or type.** Photograph the receipt, crop or rotate it, or use overlapping photos for a long bill. You can also paste text or enter items manually.
2. **Review the reading.** Smart Review highlights uncertain amounts and quantities. Open a receipt excerpt to check the original. BLC, our own Billocate Line Classifier, flags lines that may have been mistaken for products. It never changes a price.
3. **Assign the order.** Give each person their own items, share dishes with a group or split a line into individual units. Track what remains unassigned.
4. **Check the total.** Account for tax, tips, discounts and extra charges. Compare the result with the printed bill, then copy or share each person's breakdown.

For example, if a receipt lists tea at $6.00 followed by two units at $3.00 each, Billocate can offer to group those lines. You can then assign one tea to each of two people without counting the unit price twice.

## Made for the table

- Switch between English and Spanish or light and dark mode.
- Install the progressive web app from a supported browser. Prepare offline scanning while online before using it without a connection. Browsers can clear cached resources.
- Save a draft on this device if you want to finish later. Drafts include names, assignments and amounts. Photos and raw scan text are excluded. Avoid saving on shared devices.

## Technology and privacy

Billocate runs in the browser with HTML, CSS and JavaScript. It uses PP-OCRv6 Small with ONNX Runtime Web and WebAssembly, with Tesseract.js as a fallback. A service worker caches app resources. BLC runs locally alongside receipt recognition.

No accounts, analytics or receipt uploads. GitHub Pages serves the app and [logs visitor IP addresses for security](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection). Open **Privacy, settings and help** in the app for storage controls, terms, licenses and feedback.

## Beta testing

Verify every split against the original receipt before sharing. A matching total can still hide an incorrect item. Billocate does not collect or transfer payments. Independent verification of the OCR bundle against the original PaddlePaddle archives remains pending.

To report a problem, include the browser, device, version and steps to reproduce it using fictional data. GitHub issues are public. Keep real receipts and personal details private.

To test locally, run `python -m http.server 8080` from the repository root and open [localhost](http://localhost:8080). With Node.js, Playwright and Chromium installed, run `node tests/beta121.cjs` for the offline review flow. Set `CHROMIUM_PATH` if using a separate Chromium executable.

[PP-OCR and ONNX licenses](vendor/ppocr/assets/licenses/) · [Tesseract licenses](vendor/ocr/)
