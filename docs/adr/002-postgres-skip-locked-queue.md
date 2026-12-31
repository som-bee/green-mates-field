# ADR-002: PostgreSQL `SKIP LOCKED` Queue vs External Message Broker

- **Status:** Accepted
- **Date:** 2027-01-01

## Context
Sighting uploads trigger asynchronous work (`process_media` for EXIF stripping/thumbnails and `ai_identify` for vision triage via `ai.sombee.dev`). On a 4 GB Raspberry Pi 4, running Kafka or RabbitMQ solely for a community field app wastes hundreds of MB of RAM and adds operational overhead.

## Decision
Implement a lightweight, durable job queue directly in **PostgreSQL** using `SELECT ... FOR UPDATE SKIP LOCKED`, visibility leases (`locked_until`), exponential backoff retries (`attempts < max_attempts`), and terminal `failed` status. Enqueue jobs inside the **same database transaction** as sighting creation (transactional outbox semantics — zero lost jobs on crashes!).

## Tradeoffs
- **Pros:** Atomic enqueue with domain data, zero extra infrastructure, handles multiple worker replicas safely via `SKIP LOCKED`.
- **Cons:** Polling latency (`~3s` default) and lower peak throughput than Kafka/SQS — completely appropriate for thousands of sightings/day.
