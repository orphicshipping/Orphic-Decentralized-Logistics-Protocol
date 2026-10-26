# GOV-006 Production release

Production release is NO-GO.

The only release kind this profile can retain is `engineering-qualification`, and that record says `production: NO-GO`. Synthetic fixtures can exercise the path. They cannot close product acceptance. Genuine qualified inputs, production identity, remote custody, the private base image, and the unfinished adapters remain open.

The private base image and its cache are not in this delivery. `npm test` reproduces the engineering qualification from this source tree. It does not reproduce that image.
