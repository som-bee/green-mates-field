# ADR-001: Cloudflare R2 Object Storage via Presigned URLs

- **Status:** Accepted
- **Date:** 2027-01-01

## Context
Field sighting photos should not live on a Raspberry Pi SD card or USB drive: local storage causes wear, complicates backups, hits upload bottlenecks through Cloudflare Tunnel's 100 MB request cap, and creates a single point of failure.

## Decision
Use **Cloudflare R2** (S3-compatible, zero egress fees, 10 GB free tier) behind a pluggable `MediaStorage` interface (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`). Mobile clients compress photos locally (`~1600px`, ~250–400 KB) and upload **directly to R2** using short-lived presigned `PUT` URLs (`5 min` TTL, locked content type and random UUID key). The async worker downloads raw uploads, strips EXIF/GPS metadata, creates thumbnails and AI-sized (`1024px` WebP) variants, writes sanitized objects back to R2, and deletes the raw unstripped upload.

## Tradeoffs
- **Pros:** Zero Pi disk wear, zero API bandwidth bottleneck for uploads, edge delivery, easy lifecycle cleanup.
- **Cons:** Requires R2 API credentials and CORS configured on the bucket for browser `PUT`s from `https://field.greenmates.org`. Local disk driver kept strictly for offline dev/CI tests.
