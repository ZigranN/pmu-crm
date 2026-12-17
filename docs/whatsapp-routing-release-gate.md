# WhatsApp routing release gate

Inbound WhatsApp is disabled: this repository has no authoritative, active provider phone-number-ID to studio connection. Signed events are acknowledged but dropped; no message is persisted. This also means provider retries cannot recover dropped events. Do not deploy this interim mitigation where inbound delivery is required.

Before enabling inbound delivery, implement and provision a trusted, active, unambiguous asset mapping, resolve only the signed payload's asset ID, and test inactive, missing and conflicting mappings. Client creation, conversation creation and message persistence must be atomic and tenant-scoped, including concurrent retries. Verify real PostgreSQL behavior and the full webhook flow before release.

The webhook requires an app secret and verifies the HMAC before parsing. Permanent unmapped events are acknowledged; unexpected processing failures return 503 without logging message contents. Existing inbound deduplication is not exercised while routing is disabled.

Unattributed messages emit a constant diagnostic without asset IDs or message content. The existing resolver always rejects inbound events; this diagnostic does not provide a queue or allow recovery after acknowledgement. No WhatsApp OAuth or verified asset-provisioning flow exists. The existing inbound path creates a client before recording the conversation message, so it must not be enabled without an atomic tenant-scoped transaction and concurrency controls. The global outbound WhatsApp credentials also require a separate tenant-isolation review.

Automatic WhatsApp AI dispatch is disabled server-side regardless of settings or caller options; manual staff sending is separate. This does not establish safety of other outbound automation, provider-account selection for manual sending, human takeover, or the emergency kill switch. Review those paths and run the full integration suite before release.