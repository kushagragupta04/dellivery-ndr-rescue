# What the live TMS does

Measured against the sandbox on 26 Dec 2026 with fresh test shipments. Repeat it with
`node --env-file=.env scripts/probe-tms.mjs` (about 70 seconds, inside the rate limit).

| Question | Answer | What the code does |
| --- | --- | --- |
| Same write, same `Idempotency-Key` | 200 with the first response; one timeline entry | A resend always reuses the stored key |
| Same key, different date | 200, but the new date is silently ignored | A changed decision gets a new version and a new key |
| New key, second re-attempt | Replaces the date and adds a second `REATTEMPT_SCHEDULED` entry | This is the double booking to avoid, so a retry never makes a new key |
| Address update | Status stays `NDR`; the event stays open | Our own conversation state decides who is done, not the open list |
| Switch to prepaid | `payment_mode` becomes `PREPAID_PENDING` with a payment link; status stays `NDR` | Read-back accepts `PREPAID_PENDING` |
| Sunday | 422 `SUNDAY` | Checked before asking for a yes |
| Four days ahead | 422 `BAD_DATE` | Same |
| A slot already past today | **Accepted** | Must be blocked in our code |
| Unserved pincode | 422 `NOT_SERVICEABLE`; `/v1/pincodes` says `serviceable: false` | Looked up before the read-back |
| Five-digit pincode | `/v1/pincodes` says `valid: false` | Rejected without a call |
| Re-attempt after RTO | **Accepted**, and it undoes the RTO | Must be blocked in our code |
| Re-attempt after opt-out | 409 `OPTED_OUT` | Final, no retry |

## Also worth knowing
- `/v1/pincodes` does not return a city, so a pincode cannot be checked against one through the TMS.
- Fresh shipments from `/v1/sandbox/ndr` reuse seeded phone numbers. Three in a row had the same phone.
- Creating a sandbox key failed 12 times over about 20 minutes, with 500s and then 504s, before it worked.

## Not observed
No write failed during the probe, so it is still unknown whether a live 500 can hide a write that succeeded.
The code assumes it can.
