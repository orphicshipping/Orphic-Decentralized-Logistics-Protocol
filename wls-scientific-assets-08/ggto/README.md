# Archived GGTO integration asset

The .rnx.gz is the unchanged public BKG-hosted IGS daily merged broadcast navigation file for 2024-03-24; the .rnx is its decompression. Header extraction and JSON are derived locally. No parameters are synthetic. See provenance.json for source, hashes, generation date and fields.

This closes the availability of a real, nonzero archived RINEX GAGP input for an offline parser/conversion regression test. It does NOT establish a current correction, satellite-specific raw capture, accuracy bound, or operational interval. The file-day and reference epoch are not validity bounds. The header does not give a transmitting satellite, capture timestamp, GGTO health/accuracy indicator, or explicit validity interval. Do not infer them or replace them with zeros.

## Interpretation

IGS RINEX 3.05 Table A5 pages 65–66 documents GAGP as GAL minus GPS, with a0 in seconds and a1 in seconds/second; delta=a0+a1*(t-tref). Reference weeks for GAL are GPS-aligned continuous weeks from 1980-01-06, NOT raw GST weeks. Here week=2307, TOW=0, a0=4.8312358558e-9 s, a1=-2.664535259e-15 s/s. At the reference epoch the GAL-minus-GPS offset is positive 4.8312358558 ns. For time-system conversion, keep the polynomial argument convention consistent with the originating navigation model; an inverse affine transform is not generally identical to just negating coefficients at a different time argument.

Normative format: https://files.igs.org/pub/data/format/rinex305.pdf

The line uses adjacent signed scientific fields; do not whitespace-split a0 and a1. Zero-based slices: type[0:4], a0[5:22], a1[22:38], T[38:45], W[45:50], label[60:80]. Preserve the original full file. Exponents may be E or D in general RINEX inputs.

## Attribution / reuse

Data provider: International GNSS Service (IGS), downloaded from the BKG GNSS Data Center. IGS says its data/products are openly available without restriction, with provider/sponsor attribution and acknowledgement required under its terms. No SPDX licence is asserted for this file.

- https://www.igs.org/why-join-the-igs
- https://igs.org/about-2/
- https://igs.org/wp-content/uploads/2020/09/IGS-Data-and-Product-Disclaimer-and-Terms-of-Use-200805.pdf

Recommended IGS citation: Johnston, G., Riddell, A., Hausler, G. (2017), The International GNSS Service, in Springer Handbook of Global Navigation Satellite Systems, pp. 967–982, DOI 10.1007/978-3-319-42928-1.
