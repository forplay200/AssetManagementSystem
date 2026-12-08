# PSD source artwork

Upload a standard RGB PSD with 8 bits per channel under **Images**. The original download stays a PSD; history and recycle-bin previews retain the matching file version. PSB, CMYK, Lab, grayscale, and 16-/32-bit documents are outside the supported range. PSD cannot be added as an OBJ/FBX texture.

The details view shows the saved composite when available, with a checkerboard for transparency and a fit/100% preview switch. **Layers** is collapsed by default. Opening it loads names, types, nesting, and each layer’s own saved visibility, independently of its parent’s visibility. No layer content is exported or recomposited. If the file only contains an embedded thumbnail, that preview is labelled as such. If neither is available, the original and the layer list can still be managed.

Uploads are capped at 50 MiB, 16,777,216 pixels, 16,384 px per side, 1,000 nodes and 32 group levels. The Linux backend runs pinned `psd-tools==1.26.1` with a 60-second wall deadline, a 1 GiB process address-space limit, a 192 MiB library allocation ceiling and at most two concurrent inspections. Preview PNGs are at most 2048 px on their longest side. An embedded ICC profile is converted to sRGB; without a profile, sRGB is assumed.

The backend saves private PNG and layer derivatives during upload, independently of the AI quota. The current asset, historical version, and authorised recycle entry use the existing preview routes and the corresponding `psd-layers` route. An optional `contentVersionId` rejects stale previews. Snapshots share the immutable original and derivatives; cleanup protects references from other assets and removes these files with the source. No new database migration or model is required.

CLIP sees only the normalized, visible saved composite. A missing, failed, thumbnail-only or transparent preview does not queue an AI request. The queue snapshots the image vocabulary and binds results to the source filename, content version, processor version and request ID. Candidates require review to become repository tags. Layer names are not AI input and are not indexed for search.

Rebuild the backend and frontend. Rebuild or refresh both AI app images with the new worker source; the AI service itself needs no new dependency. Keep the existing PostgreSQL and MinIO volumes.

The isolated Docker check used psd-tools to create a 384 × 256 layered RGB file and a second file marked as having no saved composite. It verified original bytes, a real CLIP candidate, tag approval, collaborator and cross-workspace restrictions, historical preview/layers, old-job rejection, recycle restoration and purge of both originals and derivatives. Additional parser tests exercised an embedded sRGB profile, a broken profile, thumbnail-only fallback, and rejected headers and unsupported variants. The desktop browser and a phone-width viewport both displayed the historical preview; the layer list loaded only after expansion.
