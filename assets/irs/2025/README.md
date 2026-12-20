# Official 2025 IRS templates

Downloaded from `https://www.irs.gov/pub/irs-prior/` on 2026-12-13. These are IRS-published templates, not OpenTax-authored forms. OpenTax adds a draft watermark and incomplete-identity notice to generated copies.

| Local file | Source | SHA-256 |
| --- | --- | --- |
| `f1040.pdf` | [f1040--2025.pdf](https://www.irs.gov/pub/irs-prior/f1040--2025.pdf) | `3d31c226df0d189ced80e039d01cf0f8820c1019681a0f0ca6264de277b7e982` |
| `f1040sd.pdf` | [f1040sd--2025.pdf](https://www.irs.gov/pub/irs-prior/f1040sd--2025.pdf) | `90564c8b7e49280363612639b804d113ebedb516c2e87c70649f29c844da1d2e` |
| `f8949.pdf` | [f8949--2025.pdf](https://www.irs.gov/pub/irs-prior/f8949--2025.pdf) | `274513891e4e281d11e14286f14b9df724c24b6030fca0f0681da64fb2e7f525` |
| `f8959.pdf` | [f8959--2025.pdf](https://www.irs.gov/pub/irs-prior/f8959--2025.pdf) | `13e64004948331d2b708c80b1b664bf69675028edd0b84f2de6e3ca9afaa996d` |
| `f8960.pdf` | [f8960--2025.pdf](https://www.irs.gov/pub/irs-prior/f8960--2025.pdf) | `9b323b7166b5845a776f781b8c82eef94ccd998354e88fc33a1051c3b3789731` |
| `f1040s2.pdf` | [f1040s2--2025.pdf](https://www.irs.gov/pub/irs-prior/f1040s2--2025.pdf) | `64d867b683334cfc533993e37ccb0d143449ec29428a78206be2e4de333941e8` |
| `f1040s3.pdf` | [f1040s3--2025.pdf](https://www.irs.gov/pub/irs-prior/f1040s3--2025.pdf) | `008cfd3fe3ebd0860452069b90fd0a3d53dda6dd8a5d870278370aa899a63f82` |

The backend and browser worker verify the actual template bytes against `shared/templates.ts` at startup. That combined fingerprint is included in every return approval hash. The browser embeds the templates in its worker and never downloads them at runtime. `shared/pdf.ts` maps AcroForm fields, removes XFA, fills and flattens supported lines, and watermarks all pages. Readable companion lines originate in `shared/tax.ts`.

## Pinned calculation reference

`i1040gi.pdf` is the official [2025 Form 1040 instructions](https://www.irs.gov/pub/irs-prior/i1040gi--2025.pdf), downloaded on 2026-12-20. Its SHA-256 is recorded in `shared/audit/irs-tax-table-2025.json` and exposed in each audit report. `npm run verify:irs` re-extracts the 2,062 tax-table rows from pp. 68–79 and verifies the committed data against this exact PDF. Page 38 supplies the capital-gain worksheet; page 80 supplies the high-income tax computation worksheet. The full instructions PDF is a source/reference artifact, not an extra runtime browser download.
